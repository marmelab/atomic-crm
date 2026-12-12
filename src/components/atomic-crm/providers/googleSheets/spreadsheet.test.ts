import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createFakeSheetsClient,
  type FakeSheetsClient,
} from "@/test/fakeSheetsClient";
import { TAB_NAMES, TABS } from "./schema";
import {
  columnLetter,
  createSpreadsheet,
  NotACrmSpreadsheetError,
  openSpreadsheet,
} from "./spreadsheet";

const user = {
  sub: "google-ann",
  email: "ann@acme.com",
  name: "Ann Smith",
  given_name: "Ann",
  family_name: "Smith",
};

const addTabs = (fake: FakeSheetsClient, ...titles: string[]) =>
  fake.client.batchUpdate(
    "spreadsheet-1",
    titles.map((title) => ({ addSheet: { properties: { title } } })),
  );

describe("spreadsheet", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("creates a CRM with every tab, and its creator as administrator", async () => {
    const fake = createFakeSheetsClient();

    const { spreadsheetId } = await createSpreadsheet(
      fake.client,
      "Acme CRM",
      user,
    );
    const snapshot = await openSpreadsheet(fake.client, spreadsheetId, {
      canEdit: true,
    });

    expect(snapshot.config.title).toBe("Acme CRM");
    expect(snapshot.meta.schemaVersion).toBe(1);
    expect(snapshot.meta.attachmentsFolderId).toMatch(/^folder-/);
    expect(snapshot.data.sales).toEqual([
      expect.objectContaining({
        id: 1,
        email: "ann@acme.com",
        first_name: "Ann",
        administrator: true,
        user_id: "google-ann",
      }),
    ]);
    TAB_NAMES.forEach((tab) =>
      expect(snapshot.tabs[tab].headers).toEqual(Object.keys(TABS[tab])),
    );
    expect(fake.calls).toContain("moveFile");
  });

  it("refuses a spreadsheet that is not a CRM", async () => {
    const fake = createFakeSheetsClient();
    await addTabs(fake, "Sheet1");

    await expect(
      openSpreadsheet(fake.client, "spreadsheet-1", { canEdit: true }),
    ).rejects.toBeInstanceOf(NotACrmSpreadsheetError);
  });

  it("refuses a spreadsheet with a configuration tab of its own", async () => {
    const fake = createFakeSheetsClient();
    await addTabs(fake, "configuration");
    fake.editByTeammate("configuration", [["Budget", 1000]]);

    await expect(
      openSpreadsheet(fake.client, "spreadsheet-1", { canEdit: true }),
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

    const snapshot = await openSpreadsheet(fake.client, "spreadsheet-1", {
      canEdit: true,
    });

    expect(fake.read("tags")).toEqual([
      ["name", "id", "color"],
      ["vip", 1],
    ]);
    expect(snapshot.data.tags).toEqual([{ id: 1, name: "vip", color: null }]);
    expect(snapshot.meta.schemaVersion).toBe(1);
    expect(snapshot.tabs.contacts.headers).toEqual(Object.keys(TABS.contacts));
  });

  it("adds a column a user deleted, leaving the settings as they are", async () => {
    const fake = createFakeSheetsClient();
    await createSpreadsheet(fake.client, "Acme CRM", user);
    const settings = [
      ...fake.read("configuration"),
      // A setting broken by hand reads as empty: rewriting it would lose it
      ["dealStages", "[{ broken"],
    ];
    fake.editByTeammate("configuration", settings);
    fake.editByTeammate("tags", [["id", "name"]]);

    await openSpreadsheet(fake.client, "spreadsheet-1", { canEdit: true });

    expect(fake.read("tags")).toEqual([["id", "name", "color"]]);
    expect(fake.read("configuration")).toEqual(settings);
  });

  it("never writes to a CRM the user can only view", async () => {
    const fake = createFakeSheetsClient({ canEdit: false });
    await addTabs(fake, "configuration");
    fake.editByTeammate("configuration", [
      ["key", "value"],
      ["schema_version", 0],
    ]);
    fake.calls.length = 0;

    const snapshot = await openSpreadsheet(fake.client, "spreadsheet-1", {
      canEdit: false,
    });

    expect(fake.calls).toEqual(["getSheets", "batchGet"]);
    expect(snapshot.data.contacts).toEqual([]);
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
