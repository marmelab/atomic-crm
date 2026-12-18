import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createFakeSheetsClient,
  FAKE_ME,
  type FakeSheetsClient,
} from "@/test/fakeSheetsClient";
import { TAB_NAMES, TABS } from "./schema";
import {
  columnLetter,
  createSpreadsheet,
  NotACrmSpreadsheetError,
  openSpreadsheet,
} from "./spreadsheet";

const addTabs = (fake: FakeSheetsClient, ...titles: string[]) =>
  fake.client.batchUpdate(
    "spreadsheet-1",
    titles.map((title) => ({ addSheet: { properties: { title } } })),
  );

describe("spreadsheet", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("creates a CRM with every tab", async () => {
    const fake = createFakeSheetsClient();

    const { spreadsheetId } = await createSpreadsheet(fake.client, "Acme CRM");
    const snapshot = await openSpreadsheet(fake.client, spreadsheetId);

    expect(snapshot.config.title).toBe("Acme CRM");
    expect(snapshot.meta.schemaVersion).toBe(1);
    expect(snapshot.meta.attachmentsFolderId).toMatch(/^folder-/);
    TAB_NAMES.forEach((tab) =>
      expect(snapshot.tabs[tab].headers).toEqual(Object.keys(TABS[tab])),
    );
    expect(fake.calls).toContain("moveFile");
  });

  it("lets only the creator of a CRM, its administrator, edit its settings", async () => {
    const fake = createFakeSheetsClient();

    await createSpreadsheet(fake.client, "Acme CRM");

    expect(fake.editorsOf("configuration")).toEqual([FAKE_ME.emailAddress]);
    TAB_NAMES.forEach((tab) => expect(fake.editorsOf(tab)).toBeUndefined());
  });

  it("refuses a spreadsheet that is not a CRM", async () => {
    const fake = createFakeSheetsClient();
    await addTabs(fake, "Sheet1");

    await expect(
      openSpreadsheet(fake.client, "spreadsheet-1"),
    ).rejects.toBeInstanceOf(NotACrmSpreadsheetError);
  });

  it("refuses a spreadsheet with a configuration tab of its own", async () => {
    const fake = createFakeSheetsClient();
    await addTabs(fake, "configuration");
    fake.editByTeammate("configuration", [["Budget", 1000]]);

    await expect(
      openSpreadsheet(fake.client, "spreadsheet-1"),
    ).rejects.toBeInstanceOf(NotACrmSpreadsheetError);
  });

  it("adds the tabs and columns missing from an older CRM, keeping its data", async () => {
    const fake = createFakeSheetsClient();
    await addTabs(fake, "configuration", "tags");
    fake.editByTeammate("configuration", [
      ["key", "value"],
      ["schema_version", 0],
    ]);
    fake.editByTeammate("tags", [
      ["name", "id"],
      ["vip", 1],
    ]);

    const snapshot = await openSpreadsheet(fake.client, "spreadsheet-1");

    expect(fake.read("tags")).toEqual([
      ["name", "id", "color"],
      ["vip", 1],
    ]);
    expect(snapshot.data.tags).toEqual([{ id: 1, name: "vip", color: null }]);
    expect(snapshot.meta.schemaVersion).toBe(1);
    expect(snapshot.tabs.contacts.headers).toEqual(Object.keys(TABS.contacts));
    // A CRM created before the sales tab existed
    expect(snapshot.tabs.sales.headers).toEqual(Object.keys(TABS.sales));
  });

  it("adds a column a user deleted, leaving the settings as they are", async () => {
    const fake = createFakeSheetsClient();
    await createSpreadsheet(fake.client, "Acme CRM");
    const settings = [
      ...fake.read("configuration"),
      // A setting broken by hand reads as empty: rewriting it would lose it
      ["dealStages", "[{ broken"],
    ];
    fake.editByTeammate("configuration", settings);
    fake.editByTeammate("tags", [["id", "name"]]);

    await openSpreadsheet(fake.client, "spreadsheet-1");

    expect(fake.read("tags")).toEqual([["id", "name", "color"]]);
    expect(fake.read("configuration")).toEqual(settings);
  });

  it("names columns like the spreadsheet does", () => {
    expect([1, 26, 27, 52, 703].map(columnLetter)).toEqual([
      "A",
      "Z",
      "AA",
      "AZ",
      "AAA",
    ]);
  });
});
