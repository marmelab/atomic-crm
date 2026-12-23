import { beforeEach, describe, expect, it } from "vitest";

import {
  forgetLastSpreadsheet,
  getLastSpreadsheet,
  setLastSpreadsheet,
} from "./lastSpreadsheet";

describe("lastSpreadsheet", () => {
  beforeEach(() => localStorage.clear());

  it("keeps the last CRM of each Google account apart", () => {
    setLastSpreadsheet("client", "ann", { id: "sheet-1", name: "Acme" });

    expect(getLastSpreadsheet("client", "ann")).toEqual({
      id: "sheet-1",
      name: "Acme",
    });
    expect(getLastSpreadsheet("client", "bob")).toBeUndefined();
  });

  it("forgets the last CRM, e.g. when it is gone", () => {
    setLastSpreadsheet("client", "ann", { id: "sheet-1", name: "Acme" });

    forgetLastSpreadsheet("client", "ann");

    expect(getLastSpreadsheet("client", "ann")).toBeUndefined();
  });

  it("reads an unreadable value as no last CRM", () => {
    localStorage.setItem(
      "atomic-crm-sheets.last-spreadsheet.client.ann",
      "sheet-1",
    );

    expect(getLastSpreadsheet("client", "ann")).toBeUndefined();
  });
});
