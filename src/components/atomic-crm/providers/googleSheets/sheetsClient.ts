/**
 * Thin wrapper over the Google Sheets v4 and Drive v3 REST APIs, with plain fetch.
 * Every call is made from the browser with the user's access token: customer data
 * never goes through our servers.
 */

import { i18nProvider } from "../commons/i18nProvider";

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
const DRIVE = "https://www.googleapis.com/drive/v3/files";
const DRIVE_ABOUT = "https://www.googleapis.com/drive/v3/about";
const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";

// ponytail: the limit of multipart uploads. Switch uploadFile to
// uploadType=resumable when attachments must be larger.
export const MAX_UPLOAD_SIZE = 5 * 1024 * 1024;

export const SPREADSHEET_MIME_TYPE = "application/vnd.google-apps.spreadsheet";
export const FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";

/** status is 0 for a network error */
export class GoogleApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason?: string,
  ) {
    super(message);
    this.name = "GoogleApiError";
  }
}

const RATE_LIMIT_REASONS = ["rateLimitExceeded", "userRateLimitExceeded"];

/**
 * Errors worth retrying with a backoff: quota, server and network errors, and
 * conflicts (the spreadsheet changed while saving)
 */
export const isRetryable = (error: unknown): boolean =>
  error instanceof GoogleApiError &&
  (error.status === 0 ||
    error.status === 409 ||
    error.status === 429 ||
    error.status >= 500 ||
    // Drive reports its rate limits as 403
    (error.status === 403 && RATE_LIMIT_REASONS.includes(error.reason ?? "")));

/** The access token expired or was revoked: the user must sign in again */
export const isAuthError = (error: unknown): boolean =>
  error instanceof GoogleApiError && error.status === 401;

/** The user lost access to the file (or never had it through this app) */
export const isPermissionError = (error: unknown): boolean =>
  error instanceof GoogleApiError &&
  (error.status === 403 || error.status === 404) &&
  !isRetryable(error);

export type CellValue = string | number | boolean;
export type Row = CellValue[];
/** A row to write: the API leaves the null cells as they are */
export type RowUpdate = (CellValue | null)[];

export interface ValueRange<R = Row> {
  range: string;
  values?: R[];
}

export interface DriveFileMetadata {
  id: string;
  name?: string;
  mimeType?: string;
  version?: string;
  webViewLink?: string;
  parents?: string[];
  capabilities?: { canEdit?: boolean };
  lastModifyingUser?: { me?: boolean };
}

export interface SheetProperties {
  sheetId: number;
  title: string;
}

/** Who a file is shared with, and how */
export interface DrivePermission {
  /** For a user, the same on every file: their permissionId */
  id: string;
  type: "user" | "group" | "domain" | "anyone";
  role:
    "owner" | "organizer" | "fileOrganizer" | "writer" | "commenter" | "reader";
  emailAddress?: string;
  displayName?: string;
  photoLink?: string;
  /** The Google account was deleted */
  deleted?: boolean;
}

/** The Google account of the signed-in user, as Drive sees it */
export interface DriveUser {
  permissionId: string;
  emailAddress: string;
  displayName: string;
  photoLink?: string;
}

const PERMISSION_PROPERTIES =
  "id,type,role,emailAddress,displayName,photoLink,deleted";

export const createSheetsClient = (getToken: () => string | undefined) => {
  const request = async (url: string, init: RequestInit = {}) => {
    const token = getToken();
    if (!token) {
      throw new GoogleApiError(
        i18nProvider.translate("crm.google_sheets.errors.not_signed_in"),
        401,
      );
    }
    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, ...init.headers },
      });
    } catch (error) {
      throw new GoogleApiError(
        error instanceof Error ? error.message : "Network error",
        0,
      );
    }
    if (!response.ok) {
      const body = await response.json().catch(() => undefined);
      throw new GoogleApiError(
        body?.error?.message ?? response.statusText,
        response.status,
        body?.error?.errors?.[0]?.reason ?? body?.error?.status,
      );
    }
    return response;
  };

  const json = async <T>(url: string, init?: RequestInit): Promise<T> =>
    (await request(url, init)).json();

  const post = <T>(url: string, body: unknown, method = "POST") =>
    json<T>(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  const multipart = (metadata: object, content: Blob) => {
    const body = new FormData();
    body.append(
      "metadata",
      new Blob([JSON.stringify(metadata)], { type: "application/json" }),
    );
    body.append("file", content);
    return body;
  };

  return {
    // --- Sheets ---

    getSheets: async (spreadsheetId: string): Promise<SheetProperties[]> => {
      const { sheets = [] } = await json<{
        sheets?: { properties: SheetProperties }[];
      }>(`${SHEETS}/${spreadsheetId}?fields=sheets.properties(sheetId,title)`);
      return sheets.map((sheet) => sheet.properties);
    },

    /** Reads whole tabs (or ranges) in a single request */
    batchGet: async (
      spreadsheetId: string,
      ranges: string[],
    ): Promise<ValueRange[]> => {
      const params = new URLSearchParams({
        valueRenderOption: "UNFORMATTED_VALUE",
        dateTimeRenderOption: "FORMATTED_STRING",
      });
      ranges.forEach((range) => params.append("ranges", range));
      const { valueRanges = [] } = await json<{ valueRanges?: ValueRange[] }>(
        `${SHEETS}/${spreadsheetId}/values:batchGet?${params}`,
      );
      return valueRanges;
    },

    /**
     * Writes cells as they are: RAW, so a value like "=IMPORTXML(...)" stays a
     * string and is never evaluated as a formula.
     */
    batchUpdateValues: (spreadsheetId: string, data: ValueRange<RowUpdate>[]) =>
      post(`${SHEETS}/${spreadsheetId}/values:batchUpdate`, {
        valueInputOption: "RAW",
        data,
      }),

    /**
     * Inserts rows after the last block of data touching column A, returns the
     * range written. With A1 instead, Sheets would insert them right after the
     * first block, e.g. above a row a user cleared.
     */
    append: async (
      spreadsheetId: string,
      tab: string,
      values: RowUpdate[],
    ): Promise<string> => {
      const range = encodeURIComponent(`'${tab}'!A:A`);
      const { updates } = await post<{ updates: { updatedRange: string } }>(
        `${SHEETS}/${spreadsheetId}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
        { values },
      );
      return updates.updatedRange;
    },

    batchUpdate: (spreadsheetId: string, requests: object[]) =>
      post(`${SHEETS}/${spreadsheetId}:batchUpdate`, { requests }),

    createSpreadsheet: (body: object) =>
      post<{
        spreadsheetId: string;
        sheets: { properties: SheetProperties }[];
      }>(SHEETS, body),

    // --- Drive ---

    getFile: (fileId: string, fields: string): Promise<DriveFileMetadata> =>
      json(
        `${DRIVE}/${fileId}?fields=${encodeURIComponent(fields)}&supportsAllDrives=true`,
      ),

    createFolder: (name: string, parent?: string) =>
      post<DriveFileMetadata>(`${DRIVE}?fields=id,webViewLink`, {
        name,
        mimeType: FOLDER_MIME_TYPE,
        ...(parent ? { parents: [parent] } : {}),
      }),

    moveFile: (fileId: string, addParent: string, removeParents: string[]) =>
      json(
        `${DRIVE}/${fileId}?addParents=${addParent}&removeParents=${removeParents.join(",")}&fields=id`,
        { method: "PATCH" },
      ),

    uploadFile: (
      metadata: { name: string; mimeType?: string; parents?: string[] },
      content: Blob,
    ) =>
      json<DriveFileMetadata>(
        `${DRIVE_UPLOAD}?uploadType=multipart&fields=id,webViewLink`,
        { method: "POST", body: multipart(metadata, content) },
      ),

    /** Every permission of the file, including the ones of its folders */
    listPermissions: async (fileId: string): Promise<DrivePermission[]> => {
      const permissions: DrivePermission[] = [];
      let pageToken: string | undefined;
      do {
        const params = new URLSearchParams({
          supportsAllDrives: "true",
          // A shared drive returns at most 100 per page
          pageSize: "100",
          fields: `nextPageToken,permissions(${PERMISSION_PROPERTIES})`,
          ...(pageToken ? { pageToken } : {}),
        });
        const page = await json<{
          permissions?: DrivePermission[];
          nextPageToken?: string;
        }>(`${DRIVE}/${fileId}/permissions?${params}`);
        permissions.push(...(page.permissions ?? []));
        pageToken = page.nextPageToken;
      } while (pageToken);
      return permissions;
    },

    /** Shares a file with a user as an editor: Google emails them the message */
    createPermission: (
      fileId: string,
      emailAddress: string,
      emailMessage: string,
    ): Promise<DrivePermission> => {
      const params = new URLSearchParams({
        supportsAllDrives: "true",
        sendNotificationEmail: "true",
        emailMessage,
        fields: PERMISSION_PROPERTIES,
      });
      return post(`${DRIVE}/${fileId}/permissions?${params}`, {
        type: "user",
        role: "writer",
        emailAddress,
      });
    },

    /** Stops sharing a file with a user (their permission id) */
    deletePermission: async (
      fileId: string,
      permissionId: string,
    ): Promise<void> => {
      await request(
        `${DRIVE}/${fileId}/permissions/${permissionId}?supportsAllDrives=true`,
        { method: "DELETE" },
      );
    },

    getAbout: async (): Promise<DriveUser> =>
      (
        await json<{ user: DriveUser }>(
          `${DRIVE_ABOUT}?fields=${encodeURIComponent("user(permissionId,emailAddress,displayName,photoLink)")}`,
        )
      ).user,
  };
};

export type SheetsClient = ReturnType<typeof createSheetsClient>;
