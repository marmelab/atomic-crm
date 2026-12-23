import {
  GoogleApiError,
  type CellValue,
  type DrivePermission,
  type DriveUser,
  type Row,
  type RowUpdate,
  type SheetsClient,
} from "@/components/atomic-crm/providers/googleSheets/sheetsClient";

/**
 * In-memory fake of the Google Sheets and Drive APIs used by the Google Sheets
 * edition, for tests. It mimics what the code relies on: trailing empty cells
 * and rows are omitted on read, null cells are left as they are on write,
 * append inserts rows after the last block of
 * rows with a value in column A (as Sheets does for the range A:A), the Drive
 * version increases on every change, and every call is logged in `calls`.
 * The signed-in user is `me`, the owner of the spreadsheet unless `permissions`
 * says otherwise.
 */
export const FAKE_ME: DriveUser = {
  permissionId: "me",
  emailAddress: "jane@example.com",
  displayName: "Jane Doe",
};

export const createFakeSheetsClient = ({
  me = FAKE_ME,
  permissions: initialPermissions = [
    {
      id: me.permissionId,
      type: "user",
      role: "owner",
      emailAddress: me.emailAddress,
      displayName: me.displayName,
    },
  ],
}: {
  me?: DriveUser;
  permissions?: DrivePermission[];
} = {}) => {
  let permissions = initialPermissions;
  // Drive gives a user the same permission id on every file, and again after
  // they lost their access
  const permissionIds = new Map<string, string>();
  const rememberIds = (list: DrivePermission[]) =>
    list.forEach(({ id, emailAddress }) => {
      if (emailAddress) permissionIds.set(emailAddress, id);
    });
  rememberIds(initialPermissions);
  const tabs = new Map<
    string,
    { sheetId: number; rows: CellValue[][]; editors?: string[] }
  >();
  const files = new Map<
    string,
    { name: string; content?: Blob; parents?: string[] }
  >();
  const calls: string[] = [];
  const invitations: {
    fileId: string;
    emailAddress: string;
    emailMessage: string;
  }[] = [];
  const revocations: { fileId: string; permissionId: string }[] = [];
  const failures: GoogleApiError[] = [];
  const lostResponses: string[] = [];
  let nextId = 1;
  let version = 1;
  let lastModifiedByMe = true;

  const log = (method: string) => {
    calls.push(method);
    const failure = failures.shift();
    if (failure) throw failure;
  };
  const changed = () => {
    version++;
    lastModifiedByMe = true;
  };
  /** Returns the result of an applied call, unless its response is lost */
  const respond = <T>(method: string, result: T): T => {
    const index = lostResponses.indexOf(method);
    if (index === -1) return result;
    lostResponses.splice(index, 1);
    throw new GoogleApiError("Network error", 0);
  };
  const getTab = (title: string) => {
    const tab = tabs.get(title);
    if (!tab) {
      throw new GoogleApiError(`Unable to parse range: ${title}`, 400);
    }
    return tab;
  };
  const trimmed = (rows: CellValue[][]) => {
    const result = rows.map((row) => {
      const copy = [...row];
      while (copy.length && (copy.at(-1) === "" || copy.at(-1) === undefined))
        copy.pop();
      return copy.map((cell) => cell ?? "");
    });
    while (result.length && result.at(-1)!.length === 0) result.pop();
    return result;
  };
  /** A whole tab, one row ('tags'!1:1) or one column ('tags'!C:C) */
  const readRange = (range: string): Row[] => {
    const match = /^'?(.+?)'?(?:!(?:(\d+):\d+|([A-Z]+):[A-Z]+))?$/.exec(range);
    if (!match)
      throw new GoogleApiError(`Unable to parse range: ${range}`, 400);
    const [, title, row, column] = match;
    const rows = trimmed(getTab(title).rows) as Row[];
    if (row) return rows.slice(Number(row) - 1, Number(row));
    if (column) {
      return trimmed(rows.map((cells) => [cells[columnIndex(column)] ?? ""]));
    }
    return rows;
  };
  const writeCells = (
    title: string,
    startRow: number,
    startColumn: number,
    values: RowUpdate[],
  ) => {
    const { rows } = getTab(title);
    values.forEach((row, rowOffset) => {
      const target = (rows[startRow + rowOffset] ??= []);
      row.forEach((cell, columnOffset) => {
        if (cell !== null) target[startColumn + columnOffset] = cell;
      });
    });
    for (let index = 0; index < rows.length; index++) rows[index] ??= [];
  };

  const client: SheetsClient = {
    getSheets: async () => {
      log("getSheets");
      return [...tabs].map(([title, { sheetId }]) => ({ sheetId, title }));
    },
    batchGet: async (_id, ranges) => {
      log("batchGet");
      return ranges.map((range) => ({ range, values: readRange(range) }));
    },
    batchUpdateValues: async (_id, data) => {
      log("batchUpdateValues");
      data.forEach(({ range, values = [] }) => {
        const { title, row, column } = parseRange(range);
        writeCells(title, row, column, values);
      });
      changed();
      return respond("batchUpdateValues", {});
    },
    append: async (_id, title, values) => {
      log("append");
      const { rows } = getTab(title);
      let start = 0;
      let touchesColumnA = false;
      rows.forEach((row, index) => {
        if (row.every(isBlank)) {
          touchesColumnA = false;
          return;
        }
        touchesColumnA ||= !isBlank(row[0]);
        if (touchesColumnA) start = index + 1;
      });
      // INSERT_ROWS: the rows below move down
      rows.splice(
        start,
        0,
        ...values.map((row) => row.map((cell) => cell ?? "")),
      );
      changed();
      const width = Math.max(1, ...values.map((row) => row.length));
      return respond(
        "append",
        `${title}!A${start + 1}:${columnName(width)}${start + values.length}`,
      );
    },
    batchUpdate: async (_id, requests) => {
      log("batchUpdate");
      for (const request of requests as SheetRequest[]) {
        if (request.addSheet) {
          tabs.set(request.addSheet.properties.title, {
            sheetId: nextId++,
            rows: [],
          });
        } else if (request.deleteDimension) {
          const { sheetId, startIndex, endIndex } =
            request.deleteDimension.range;
          const tab = [...tabs.values()].find(
            (candidate) => candidate.sheetId === sheetId,
          );
          if (!tab) throw new GoogleApiError("No grid with id", 400);
          tab.rows.splice(startIndex, endIndex - startIndex);
        } else if (request.addProtectedRange) {
          const { range, editors } = request.addProtectedRange.protectedRange;
          const tab = [...tabs.values()].find(
            (candidate) => candidate.sheetId === range.sheetId,
          );
          if (!tab) throw new GoogleApiError("No grid with id", 400);
          tab.editors = editors.users;
        }
      }
      changed();
      return respond("batchUpdate", {});
    },
    createSpreadsheet: async (body) => {
      log("createSpreadsheet");
      const { sheets = [] } = body as CreateBody;
      sheets.forEach(({ properties, data = [] }) => {
        tabs.set(properties.title, {
          sheetId: nextId++,
          rows: (data[0]?.rowData ?? []).map(({ values = [] }) =>
            values.map(
              ({ userEnteredValue: value }) =>
                value.stringValue ?? value.numberValue ?? value.boolValue ?? "",
            ),
          ),
        });
      });
      changed();
      return {
        spreadsheetId: "spreadsheet-1",
        sheets: [...tabs].map(([title, { sheetId }]) => ({
          properties: { title, sheetId },
        })),
      };
    },
    getFile: async (fileId) => {
      log("getFile");
      return {
        id: fileId,
        version: String(version),
        capabilities: { canEdit: true },
        lastModifyingUser: { me: lastModifiedByMe },
        parents: files.get(fileId)?.parents ?? ["root"],
      };
    },
    createFolder: async (name, parent) => {
      log("createFolder");
      const id = `folder-${nextId++}`;
      files.set(id, { name, parents: parent ? [parent] : undefined });
      return {
        id,
        webViewLink: `https://drive.google.com/drive/folders/${id}`,
      };
    },
    moveFile: async (fileId, addParent) => {
      log("moveFile");
      files.set(fileId, {
        name: fileId,
        ...files.get(fileId),
        parents: [addParent],
      });
      return {};
    },
    uploadFile: async (metadata, content) => {
      log("uploadFile");
      const id = `file-${nextId++}`;
      files.set(id, {
        name: metadata.name,
        content,
        parents: metadata.parents,
      });
      return { id, webViewLink: `https://drive.google.com/file/d/${id}/view` };
    },
    listPermissions: async () => {
      log("listPermissions");
      return structuredClone(permissions);
    },
    createPermission: async (fileId, emailAddress, emailMessage) => {
      log("createPermission");
      invitations.push({ fileId, emailAddress, emailMessage });
      let permission = permissions.find(
        (candidate) => candidate.emailAddress === emailAddress,
      );
      if (!permission) {
        permission = {
          id: permissionIds.get(emailAddress) ?? `permission-${nextId++}`,
          type: "user",
          role: "writer",
          emailAddress,
        };
        permissions = [...permissions, permission];
        rememberIds([permission]);
      }
      return structuredClone(permission);
    },
    deletePermission: async (fileId, permissionId) => {
      log("deletePermission");
      if (!permissions.some(({ id }) => id === permissionId)) {
        throw new GoogleApiError("Permission not found", 404);
      }
      revocations.push({ fileId, permissionId });
      permissions = permissions.filter(({ id }) => id !== permissionId);
    },
    getAbout: async () => {
      log("getAbout");
      return me;
    },
  };

  return {
    client,
    calls,
    /** The rows of a tab, as the Sheets API would return them */
    read: (title: string) => trimmed(getTab(title).rows),
    /** Who can edit a protected tab, undefined for a tab any editor can edit */
    editorsOf: (title: string) => getTab(title).editors,
    /** The content of an uploaded file */
    readFile: (fileId: string) => files.get(fileId)?.content,
    /** Simulates an edit by a teammate, or directly in the spreadsheet */
    editByTeammate: (title: string, rows: CellValue[][]) => {
      getTab(title).rows = rows.map((row) => [...row]);
      version++;
      lastModifiedByMe = false;
    },
    /** Simulates a teammate deleting a tab of the spreadsheet */
    deleteTabByTeammate: (title: string) => {
      tabs.delete(title);
      version++;
      lastModifiedByMe = false;
    },
    /** The files shared from the app, with the email Google sent */
    invitations,
    /** The files the app stopped sharing */
    revocations,
    /** Simulates a change of the sharing of the spreadsheet */
    setPermissions: (next: DrivePermission[]) => {
      permissions = next;
      rememberIds(next);
    },
    /** The next calls fail with these errors, in order */
    failNext: (...errors: GoogleApiError[]) => failures.push(...errors),
    /** The next call to this method is applied, then fails with a network error */
    loseNextResponse: (
      method: "append" | "batchUpdate" | "batchUpdateValues",
    ) => lostResponses.push(method),
    countCalls: (method: string) =>
      calls.filter((call) => call === method).length,
  };
};

export type FakeSheetsClient = ReturnType<typeof createFakeSheetsClient>;

const isBlank = (cell: CellValue | undefined) =>
  cell === undefined || cell === "";

const columnIndex = (letters: string) =>
  [...letters].reduce(
    (index, letter) => index * 26 + letter.charCodeAt(0) - 64,
    0,
  ) - 1;

const columnName = (column: number): string => {
  let letters = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
};

/** 'contacts'!B3:F3 → { title: "contacts", row: 2, column: 1 } (0-based) */
const parseRange = (range: string) => {
  const match = /^'?(.+?)'?(?:!([A-Z]+)(\d+)(?::[A-Z]+\d+)?)?$/.exec(range);
  if (!match) throw new GoogleApiError(`Unable to parse range: ${range}`, 400);
  const [, title, letters = "A", row = "1"] = match;
  return { title, row: Number(row) - 1, column: columnIndex(letters) };
};

interface SheetRequest {
  addSheet?: { properties: { title: string } };
  deleteDimension?: {
    range: { sheetId: number; startIndex: number; endIndex: number };
  };
  addProtectedRange?: {
    protectedRange: {
      range: { sheetId: number };
      editors: { users: string[] };
    };
  };
}

interface CreateBody {
  sheets?: {
    properties: { title: string };
    data?: {
      rowData?: {
        values?: {
          userEnteredValue: {
            stringValue?: string;
            numberValue?: number;
            boolValue?: boolean;
          };
        }[];
      }[];
    }[];
  }[];
}
