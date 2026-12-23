import { describe, expect, it } from "vitest";

import {
  buildPracticeImportPreview,
  parseCsvLine,
  type ExistingContactMatch,
} from "./practiceWaitlistImport";

// Bringing the Squarespace list across without creating a second waitlist,
// a pile of duplicate Contacts, or an import of the general newsletter.
//
// The preview is the safety mechanism, so these are mostly about what it
// REFUSES to do on its own.

const noMatches = () => undefined;

const matches =
  (table: Record<string, ExistingContactMatch>) => (email: string) =>
    table[email];

const header = "Email Address,First Name,Last Name,Status";

describe("reading the file", () => {
  it("keeps a quoted comma inside one field", () => {
    expect(parseCsvLine('"Lovelace, Ada",ada@example.com')).toEqual([
      "Lovelace, Ada",
      "ada@example.com",
    ]);
  });

  it("unescapes a doubled quote", () => {
    expect(parseCsvLine('"She said ""hi""",x@example.com')).toEqual([
      'She said "hi"',
      "x@example.com",
    ]);
  });

  it("says nothing is importable when there is no address column", () => {
    // A file with no email column is not the export Leif thinks it is.
    // Importing zero rows and calling it success would hide that.
    const preview = buildPracticeImportPreview(
      "Name,Signed Up\nAda,2026-01-01",
      noMatches,
    );

    expect(preview.rows).toEqual([]);
    expect(preview.importable).toEqual([]);
  });

  it("accepts the other headings Squarespace has used", () => {
    const preview = buildPracticeImportPreview(
      "Email\nada@example.com",
      noMatches,
    );

    expect(preview.counts.new).toBe(1);
  });
});

describe("what the preview will write", () => {
  it("counts a brand new person as new", () => {
    const preview = buildPracticeImportPreview(
      `${header}\nada@example.com,Ada,Lovelace,Subscribed`,
      noMatches,
    );

    expect(preview.counts.new).toBe(1);
    expect(preview.rows[0].disposition).toBe("new");
    expect(preview.rows[0].name).toBe("Ada Lovelace");
  });

  it("adds a place to a contact already on file rather than a second contact", () => {
    const preview = buildPracticeImportPreview(
      `${header}\nada@example.com,Ada,Lovelace,Subscribed`,
      matches({
        "ada@example.com": {
          contactCount: 1,
          contactId: 42,
          waitlistStatus: null,
        },
      }),
    );

    expect(preview.rows[0].disposition).toBe("existing-contact");
    expect(preview.rows[0].contactId).toBe(42);
    expect(preview.importable).toHaveLength(1);
  });

  it("matches on the normalized address, not the one that was typed", () => {
    const preview = buildPracticeImportPreview(
      `${header}\n  ADA@Example.COM ,Ada,Lovelace,Subscribed`,
      matches({
        "ada@example.com": {
          contactCount: 1,
          contactId: 42,
          waitlistStatus: "waiting",
        },
      }),
    );

    expect(preview.rows[0].disposition).toBe("already-waiting");
  });
});

describe("what it refuses to do on its own", () => {
  it("never attaches an address two contacts share", () => {
    const preview = buildPracticeImportPreview(
      `${header}\nada@example.com,Ada,Lovelace,Subscribed`,
      matches({
        "ada@example.com": {
          contactCount: 2,
          contactId: null,
          waitlistStatus: null,
        },
      }),
    );

    expect(preview.rows[0].disposition).toBe("needs-review");
    expect(preview.rows[0].reason).toContain("2 contacts share");
    expect(preview.importable).toHaveLength(0);
  });

  it("never silently re-adds somebody Leif removed", () => {
    // A removal was a decision. An import does not overturn it.
    const preview = buildPracticeImportPreview(
      `${header}\nada@example.com,Ada,Lovelace,Subscribed`,
      matches({
        "ada@example.com": {
          contactCount: 1,
          contactId: 42,
          waitlistStatus: "removed",
        },
      }),
    );

    expect(preview.rows[0].disposition).toBe("needs-review");
    expect(preview.importable).toHaveLength(0);
  });

  it("preserves consent — an unsubscribed row is skipped, not imported", () => {
    const preview = buildPracticeImportPreview(
      `${header}\ngone@example.com,Gone,Away,Unsubscribed`,
      noMatches,
    );

    expect(preview.rows[0].disposition).toBe("skipped");
    expect(preview.rows[0].reason).toContain("consent preserved");
    expect(preview.importable).toHaveLength(0);
  });

  it.each(["unsubscribed", "bounced", "cleaned", "pending", "no"])(
    "treats %s as not subscribed",
    (status) => {
      const preview = buildPracticeImportPreview(
        `${header}\nx@example.com,X,Y,${status}`,
        noMatches,
      );

      expect(preview.rows[0].disposition).toBe("skipped");
    },
  );

  it("imports a subscribed row when a status column is present", () => {
    const preview = buildPracticeImportPreview(
      `${header}\nx@example.com,X,Y,Subscribed`,
      noMatches,
    );

    expect(preview.rows[0].disposition).toBe("new");
  });

  it("does not duplicate a person listed twice in the same file", () => {
    const preview = buildPracticeImportPreview(
      `${header}\nada@example.com,Ada,L,Subscribed\nADA@example.com,Ada,L,Subscribed`,
      noMatches,
    );

    expect(preview.counts.new).toBe(1);
    expect(preview.counts.skipped).toBe(1);
    expect(preview.rows[1].reason).toContain("Repeat");
  });

  it("skips a malformed address rather than creating a contact for it", () => {
    const preview = buildPracticeImportPreview(
      `${header}\nnot-an-email,X,Y,Subscribed`,
      noMatches,
    );

    expect(preview.rows[0].disposition).toBe("skipped");
    expect(preview.importable).toHaveLength(0);
  });

  it("invents no name when the export has none", () => {
    const preview = buildPracticeImportPreview(
      `${header}\nada@example.com,,,Subscribed`,
      noMatches,
    );

    expect(preview.rows[0].name).toBeNull();
    expect(preview.rows[0].disposition).toBe("new");
  });
});

describe("the summary Leif reads before pressing anything", () => {
  it("accounts for every row exactly once", () => {
    const preview = buildPracticeImportPreview(
      [
        header,
        "new@example.com,A,B,Subscribed",
        "known@example.com,C,D,Subscribed",
        "waiting@example.com,E,F,Subscribed",
        "shared@example.com,G,H,Subscribed",
        "gone@example.com,I,J,Unsubscribed",
        "rubbish,K,L,Subscribed",
      ].join("\n"),
      matches({
        "known@example.com": {
          contactCount: 1,
          contactId: 1,
          waitlistStatus: null,
        },
        "waiting@example.com": {
          contactCount: 1,
          contactId: 2,
          waitlistStatus: "waiting",
        },
        "shared@example.com": {
          contactCount: 3,
          contactId: null,
          waitlistStatus: null,
        },
      }),
    );

    expect(preview.counts).toEqual({
      new: 1,
      "existing-contact": 1,
      "already-waiting": 1,
      "needs-review": 1,
      skipped: 2,
    });
    const total = Object.values(preview.counts).reduce((a, b) => a + b, 0);
    expect(total).toBe(preview.rows.length);
    // Only the two that create something are offered for writing.
    expect(preview.importable.map((r) => r.normalizedEmail)).toEqual([
      "new@example.com",
      "known@example.com",
    ]);
  });

  it("handles an empty export without pretending it worked", () => {
    const preview = buildPracticeImportPreview(header, noMatches);

    expect(preview.rows).toEqual([]);
    expect(preview.importable).toEqual([]);
  });
});
