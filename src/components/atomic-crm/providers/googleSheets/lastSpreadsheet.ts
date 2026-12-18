// Per Google client and per Google account, for computers shared by several users
const storageKey = (clientId: string, userId: string) =>
  `atomic-crm-sheets.last-spreadsheet.${clientId}.${userId}`;

export interface LastSpreadsheet {
  id: string;
  name: string;
  /** The user signed out of it: they choose their CRM at the next sign-in */
  signedOut?: boolean;
}

/**
 * The CRM spreadsheet the user opened last: reopened at the next sign-in, or
 * offered first in the CRM chooser after a sign-out.
 * ponytail: per device, a new device asks to pick the CRM once. Store it in the
 * Drive app data folder (drive.appdata scope) if it must follow the user.
 */
export const getLastSpreadsheet = (
  clientId: string,
  userId: string,
): LastSpreadsheet | undefined => {
  try {
    const last = JSON.parse(
      localStorage.getItem(storageKey(clientId, userId)) ?? "null",
    );
    return typeof last?.id === "string" ? last : undefined;
  } catch {
    // Unreadable, e.g. saved by an older version
    return undefined;
  }
};

export const setLastSpreadsheet = (
  clientId: string,
  userId: string,
  last: LastSpreadsheet,
) => localStorage.setItem(storageKey(clientId, userId), JSON.stringify(last));

/** Forgets the last CRM, e.g. when it is gone */
export const forgetLastSpreadsheet = (clientId: string, userId: string) =>
  localStorage.removeItem(storageKey(clientId, userId));
