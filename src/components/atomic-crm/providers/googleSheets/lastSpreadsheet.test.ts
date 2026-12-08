import { beforeEach, describe, expect, it } from "vitest";

import {
  forgetLastSpreadsheetId,
  getLastSpreadsheetId,
  setLastSpreadsheetId,
} from "./lastSpreadsheet";

describe("lastSpreadsheet", () => {
  beforeEach(() => localStorage.clear());

  it("keeps the last CRM of each Google account apart", () => {
    setLastSpreadsheetId("client", "ann", "sheet-1");

    expect(getLastSpreadsheetId("client", "ann")).toBe("sheet-1");
    expect(getLastSpreadsheetId("client", "bob")).toBeNull();
  });

  it("forgets the last CRM, e.g. on sign-out", () => {
    setLastSpreadsheetId("client", "ann", "sheet-1");

    forgetLastSpreadsheetId("client", "ann");

    expect(getLastSpreadsheetId("client", "ann")).toBeNull();
  });
});
