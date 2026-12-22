import { describe, expect, it } from "vitest";

import {
  buildWaitlistExportRows,
  waitlistExportFilename,
} from "./waitlistCsvExport";
import type { WaitlistEntryRow } from "./useWaitlistEntries";

// What leaves the CRM when Leif presses Export, and in what shape.
//
// The download itself is the library's job. What these cover is the
// decision the download cannot make for itself: which columns, in which
// order, and what a missing value says.

const row = (over: Partial<WaitlistEntryRow> = {}): WaitlistEntryRow =>
  ({
    entryId: 1,
    contactId: 1,
    cohortId: null,
    name: "Ada Lovelace",
    email: "ada@example.com",
    status: "waiting",
    joinedAt: "2026-12-20T18:00:00.000Z",
    desiredTiming: null,
    notes: null,
    priority: null,
    ...over,
  }) as WaitlistEntryRow;

describe("what the export contains", () => {
  it("leads with the email, because that is why anybody exports a waitlist", () => {
    // The section deliberately never shows the address on screen. This is
    // the one place it is the point.
    const [exported] = buildWaitlistExportRows([row()]);

    expect(Object.keys(exported)[0]).toBe("Email");
    expect(exported.Email).toBe("ada@example.com");
    expect(exported.Name).toBe("Ada Lovelace");
    expect(exported.Status).toBe("waiting");
  });

  it("says plainly when somebody has no address on file", () => {
    // A person Leif met once may genuinely have no email. An empty cell
    // reads like an export bug; this reads like the truth it is.
    const [exported] = buildWaitlistExportRows([row({ email: null })]);

    expect(exported.Email).toBe("(no email on file)");
  });

  it("treats a blank address the same as a missing one", () => {
    const [exported] = buildWaitlistExportRows([row({ email: "   " })]);

    expect(exported.Email).toBe("(no email on file)");
  });

  it("exports the stored instant, so a spreadsheet can sort it", () => {
    // A display date ("20 Dec 2026") sorts alphabetically, which is the
    // kind of quiet wrongness an export is least likely to notice.
    const [exported] = buildWaitlistExportRows([row()]);

    expect(exported.Joined).toBe("2026-12-20T18:00:00.000Z");
  });

  it("writes empty strings rather than the word null", () => {
    const [exported] = buildWaitlistExportRows([
      row({ desiredTiming: null, notes: null }),
    ]);

    expect(exported["Desired timing"]).toBe("");
    expect(exported.Notes).toBe("");
  });

  it("exports exactly the rows it was handed, in order", () => {
    // It never re-queries, which is what stops an export widening to a
    // different programme's list.
    const rows = buildWaitlistExportRows([
      row({ entryId: 1, name: "First" }),
      row({ entryId: 2, name: "Second" }),
    ]);

    expect(rows.map((r) => r.Name)).toEqual(["First", "Second"]);
  });

  it("has nothing to export for an empty list", () => {
    expect(buildWaitlistExportRows([])).toEqual([]);
  });
});

describe("the filename", () => {
  it("names the programme and the day it was taken", () => {
    expect(
      waitlistExportFilename("The Practice", new Date("2026-12-22T19:00:00Z")),
    ).toBe("the-practice-waitlist-2026-12-22");
  });

  it("survives punctuation in a programme name", () => {
    expect(
      waitlistExportFilename(
        "1:1 Coaching (Legacy)",
        new Date("2026-12-22T19:00:00Z"),
      ),
    ).toBe("1-1-coaching-legacy-waitlist-2026-12-22");
  });

  it("still produces a usable name when the programme has none", () => {
    expect(waitlistExportFilename("", new Date("2026-12-22T19:00:00Z"))).toBe(
      "waitlist-2026-12-22",
    );
  });

  it("dates the file in Denver, not UTC", () => {
    // 2026-12-23T02:00Z is still the 22nd where Leif is, and a file dated
    // tomorrow is a file somebody will mistrust.
    expect(
      waitlistExportFilename("The Practice", new Date("2026-12-23T02:00:00Z")),
    ).toBe("the-practice-waitlist-2026-12-22");
  });
});
