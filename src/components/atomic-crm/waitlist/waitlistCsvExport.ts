import type { WaitlistEntryRow } from "./useWaitlistEntries";

// Exporting a waitlist, as rows rather than as a download.
//
// The download itself is three lines of jsonExport/downloadCSV (the same
// pair ContactList.tsx already uses). What is worth testing is the part
// that decides WHAT leaves the CRM, so that part is a pure function and the
// button is a thin caller.
//
// Two rules it exists to hold:
//
//   * **Only the list you are looking at.** The caller passes the rows the
//     section already resolved for one programme. Nothing here re-queries,
//     so an export can never widen to a different programme's list or to
//     every Contact in the database.
//   * **Email is the point.** The section deliberately never DISPLAYS the
//     address (see useWaitlistEntries.ts), because a 50-row list does not
//     need it on screen. An export is the one place it is the reason
//     somebody is exporting, so it is the first column — and a row with no
//     address says so plainly instead of exporting an empty cell that reads
//     like a mistake.

export type WaitlistExportRow = {
  Email: string;
  Name: string;
  Status: string;
  Joined: string;
  "Desired timing": string;
  Notes: string;
};

const NO_EMAIL = "(no email on file)";

/**
 * The rows that will be written to the CSV, in order.
 *
 * `joinedAt` is passed through as the stored ISO instant rather than being
 * formatted for display: a spreadsheet sorts an ISO date correctly and a
 * human-readable one ("22 Dec 2026") sorts alphabetically, which is the
 * kind of quiet wrongness an export is least likely to have noticed.
 */
export const buildWaitlistExportRows = (
  entries: readonly WaitlistEntryRow[],
): WaitlistExportRow[] =>
  entries.map((entry) => ({
    Email: entry.email?.trim() ? entry.email : NO_EMAIL,
    Name: entry.name,
    Status: entry.status,
    Joined: entry.joinedAt,
    "Desired timing": entry.desiredTiming ?? "",
    Notes: entry.notes ?? "",
  }));

/**
 * The filename, without extension.
 *
 * Carries the programme and the day it was taken, because a folder with
 * three files called `waitlist.csv` is a folder with no information in it.
 */
export const waitlistExportFilename = (
  offerName: string,
  now: Date = new Date(),
): string => {
  const slug = offerName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Denver",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  // An unnamed programme gets `waitlist-<day>`, not `waitlist-waitlist-<day>`.
  return slug ? `${slug}-waitlist-${day}` : `waitlist-${day}`;
};
