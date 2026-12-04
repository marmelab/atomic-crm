import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  forgetLastSpreadsheetId,
  getLastSpreadsheetId,
  setLastSpreadsheetId,
} from "./lastSpreadsheet";
import type { SheetsClient } from "./sheetsClient";

// A Drive app data folder holding at most one settings file
const createFakeDrive = (settings?: object) => {
  let content = settings ? JSON.stringify(settings) : undefined;
  const client = {
    findAppDataFile: vi.fn(async () => (content ? "settings-id" : undefined)),
    downloadFile: vi.fn(async () => new Blob([content ?? ""])),
    uploadFile: vi.fn(async (_metadata: object, blob: Blob) => {
      content = await blob.text();
      return { id: "settings-id" };
    }),
    updateFileContent: vi.fn(async (_id: string, blob: Blob) => {
      content = await blob.text();
      return { id: "settings-id" };
    }),
  };
  return {
    client: client as unknown as SheetsClient,
    calls: client,
    read: () => (content ? JSON.parse(content) : undefined),
  };
};

describe("lastSpreadsheet", () => {
  beforeEach(() => localStorage.clear());

  it("reopens the last CRM of this device without calling Drive", async () => {
    const drive = createFakeDrive();
    await setLastSpreadsheetId(drive.client, "client", "ann", "sheet-1");
    drive.calls.findAppDataFile.mockClear();

    expect(await getLastSpreadsheetId(drive.client, "client", "ann")).toBe(
      "sheet-1",
    );
    expect(drive.calls.findAppDataFile).not.toHaveBeenCalled();
  });

  it("finds the last CRM on a new device through the Drive app data folder", async () => {
    const drive = createFakeDrive({ lastSpreadsheetId: "sheet-1" });

    expect(await getLastSpreadsheetId(drive.client, "client", "ann")).toBe(
      "sheet-1",
    );
  });

  it("saves the opened CRM in the app data folder, once", async () => {
    const drive = createFakeDrive();

    await setLastSpreadsheetId(drive.client, "client", "ann", "sheet-1");
    await setLastSpreadsheetId(drive.client, "client", "ann", "sheet-1");
    await setLastSpreadsheetId(drive.client, "client", "ann", "sheet-2");

    expect(drive.read()).toEqual({ lastSpreadsheetId: "sheet-2" });
    expect(drive.calls.uploadFile).toHaveBeenCalledTimes(1);
    expect(drive.calls.updateFileContent).toHaveBeenCalledTimes(1);
  });

  it("keeps the last CRM of each Google account apart", async () => {
    const drive = createFakeDrive();
    await setLastSpreadsheetId(drive.client, "client", "ann", "sheet-1");

    expect(
      await getLastSpreadsheetId(createFakeDrive().client, "client", "bob"),
    ).toBeUndefined();
  });

  it("asks Drive again once the user switched CRM", async () => {
    const drive = createFakeDrive({ lastSpreadsheetId: "sheet-1" });
    await getLastSpreadsheetId(drive.client, "client", "ann");

    forgetLastSpreadsheetId("client", "ann");

    expect(
      await getLastSpreadsheetId(createFakeDrive().client, "client", "ann"),
    ).toBeUndefined();
  });

  it("ignores a corrupted settings file", async () => {
    const drive = createFakeDrive();
    drive.calls.findAppDataFile.mockResolvedValue("settings-id");
    drive.calls.downloadFile.mockResolvedValue(new Blob(["{oops"]));

    expect(
      await getLastSpreadsheetId(drive.client, "client", "ann"),
    ).toBeUndefined();
  });
});
