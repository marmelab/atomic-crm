import type { SheetsClient } from "./sheetsClient";

const SETTINGS_FILE = "settings.json";

// Per Google client and per Google account, for computers shared by several users
const storageKey = (clientId: string, userId: string) =>
  `atomic-crm-sheets.last-spreadsheet.${clientId}.${userId}`;

/**
 * The CRM spreadsheet the user opened last. Read from localStorage on the same
 * device, otherwise from the app data folder of the user's Drive, a hidden
 * folder that follows them to any device (for the same Google client).
 */
export const getLastSpreadsheetId = async (
  client: SheetsClient,
  clientId: string,
  userId: string,
): Promise<string | undefined> => {
  const local = localStorage.getItem(storageKey(clientId, userId));
  if (local) return local;
  const fileId = await client.findAppDataFile(SETTINGS_FILE);
  if (!fileId) return undefined;
  try {
    const settings = JSON.parse(
      await (await client.downloadFile(fileId)).text(),
    );
    if (typeof settings?.lastSpreadsheetId !== "string") return undefined;
    localStorage.setItem(
      storageKey(clientId, userId),
      settings.lastSpreadsheetId,
    );
    return settings.lastSpreadsheetId;
  } catch {
    // A corrupted settings file: the user picks their CRM again
    return undefined;
  }
};

export const setLastSpreadsheetId = async (
  client: SheetsClient,
  clientId: string,
  userId: string,
  spreadsheetId: string,
): Promise<void> => {
  const key = storageKey(clientId, userId);
  if (localStorage.getItem(key) === spreadsheetId) return;
  localStorage.setItem(key, spreadsheetId);
  const content = new Blob(
    [JSON.stringify({ lastSpreadsheetId: spreadsheetId })],
    {
      type: "application/json",
    },
  );
  const fileId = await client.findAppDataFile(SETTINGS_FILE);
  if (fileId) {
    await client.updateFileContent(fileId, content);
  } else {
    await client.uploadFile(
      {
        name: SETTINGS_FILE,
        parents: ["appDataFolder"],
        mimeType: "application/json",
      },
      content,
    );
  }
};

/** Forgets the last CRM on this device, e.g. to switch to another CRM */
export const forgetLastSpreadsheetId = (clientId: string, userId: string) =>
  localStorage.removeItem(storageKey(clientId, userId));
