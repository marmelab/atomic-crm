// Per Google client and per Google account, for computers shared by several users
const storageKey = (clientId: string, userId: string) =>
  `atomic-crm-sheets.last-spreadsheet.${clientId}.${userId}`;

/**
 * The CRM spreadsheet the user opened last, reopened at the next sign-in.
 * ponytail: per device, a new device asks to pick the CRM once. Store it in the
 * Drive app data folder (drive.appdata scope) if it must follow the user.
 */
export const getLastSpreadsheetId = (clientId: string, userId: string) =>
  localStorage.getItem(storageKey(clientId, userId));

export const setLastSpreadsheetId = (
  clientId: string,
  userId: string,
  spreadsheetId: string,
) => localStorage.setItem(storageKey(clientId, userId), spreadsheetId);

/** Forgets the last CRM, so that the next sign-in lets the user choose one */
export const forgetLastSpreadsheetId = (clientId: string, userId: string) =>
  localStorage.removeItem(storageKey(clientId, userId));
