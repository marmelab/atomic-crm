import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  computeDerivedFields,
  MAX_CELL_LENGTH,
  parseConfigurationTab,
  parseTab,
  serializeConfigurationTab,
  serializeRow,
} from "./serialization";

describe("serialization", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("reads back a contact as it was written", () => {
    const contact = {
      id: 1,
      first_name: "Ann",
      has_newsletter: true,
      tags: [1, 2],
      company_id: 3,
      email_jsonb: [{ email: "ann@acme.com", type: "Work" }],
      avatar: null,
    };
    const headers = ["id", "first_name", "has_newsletter", "tags"];
    const allHeaders = [...headers, "company_id", "email_jsonb", "avatar"];

    const row = serializeRow("contacts", allHeaders, contact);
    const { records } = parseTab("contacts", [
      allHeaders,
      row.map((cell) => cell ?? ""),
    ]);

    expect(records[0]).toMatchObject(contact);
  });

  it("matches columns by their header, whatever their order", () => {
    const { records } = parseTab("tags", [
      ["color", "name", "id"],
      ["#fff", "vip", 7],
    ]);

    expect(records).toEqual([{ id: 7, name: "vip", color: "#fff" }]);
  });

  it("leaves the columns added by users out of the rows it writes", () => {
    const headers = ["id", "name", "My notes", "", "color"];
    const { records } = parseTab("tags", [
      headers,
      [7, "vip", "keep me", "me too", ""],
    ]);

    const row = serializeRow("tags", headers, { ...records[0], name: "VIP" });

    expect(row).toEqual([7, "VIP", null, null, ""]);
  });

  it("reads a cell broken by a manual edit as empty, without failing", () => {
    const { records } = parseTab("contacts", [
      ["id", "tags", "email_jsonb", "company_id", "has_newsletter"],
      [1, "{oops", '{"not": "a list"}', "abc", "maybe"],
    ]);

    expect(records[0]).toMatchObject({
      id: 1,
      tags: [],
      email_jsonb: [],
      company_id: null,
      has_newsletter: null,
    });
    expect(console.warn).toHaveBeenCalledTimes(4);
  });

  it("gives default values to the columns missing from the sheet", () => {
    const { records } = parseTab("contacts", [["id"], [1]]);

    expect(records[0]).toMatchObject({ id: 1, tags: [], first_name: null });
  });

  it("skips rows without an id, and rows reusing an id", () => {
    const { records, rowById } = parseTab("tags", [
      ["id", "name"],
      [1, "first"],
      ["", "no id"],
      [],
      [1, "duplicate"],
      [2, "second"],
    ]);

    expect(records.map((tag) => tag.name)).toEqual(["first", "second"]);
    expect([...rowById]).toEqual([
      [1, 2],
      [2, 6],
    ]);
  });

  it("refuses a value too large for a spreadsheet cell", () => {
    expect(() =>
      serializeRow("tags", ["id", "name"], {
        id: 1,
        name: "x".repeat(MAX_CELL_LENGTH + 1),
      }),
    ).toThrow(/too large/);
  });

  it("stores the configuration as readable key/value rows", () => {
    const config = {
      title: "Acme CRM",
      dealStages: [{ value: "won", label: "Won" }],
    };
    const meta = { schemaVersion: 1, attachmentsFolderId: "folder-1" };

    const rows = serializeConfigurationTab(config, meta);

    expect(rows).toContainEqual(["title", "Acme CRM"]);
    expect(parseConfigurationTab(rows)).toEqual({ config, meta });
  });

  it("reads back a title that looks like JSON as it was written", () => {
    const config = { title: "[Acme] CRM", currency: "{EUR}" };

    const rows = serializeConfigurationTab(config, {});

    expect(parseConfigurationTab(rows).config).toEqual(config);
  });

  it("computes the fields of the database views", () => {
    const data = computeDerivedFields({
      companies: [{ id: 1, name: "Acme" }],
      contacts: [
        { id: 1, company_id: 1 },
        { id: 2, company_id: null },
      ],
      deals: [{ id: 1, company_id: 1 }],
      tasks: [
        { id: 1, contact_id: 1, done_date: null },
        { id: 2, contact_id: 1, done_date: "2026-01-01" },
      ],
    });

    expect(data.companies?.[0]).toMatchObject({ nb_contacts: 1, nb_deals: 1 });
    expect(data.contacts?.[0]).toMatchObject({
      company_name: "Acme",
      nb_tasks: 1,
    });
    expect(data.contacts?.[1]).toMatchObject({
      company_name: null,
      nb_tasks: 0,
    });
  });
});
