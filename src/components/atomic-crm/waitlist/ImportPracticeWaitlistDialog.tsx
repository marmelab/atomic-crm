import { useState } from "react";
import {
  useDataProvider,
  useNotify,
  useRefresh,
  type Identifier,
} from "ra-core";
import { Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

import {
  buildPracticeImportPreview,
  normalizeEmail,
  type ExistingContactMatch,
  type PracticeImportPreview,
} from "./practiceWaitlistImport";
import { importPracticeWaitlistEmail } from "./importPracticeWaitlistEmail";
import type { Contact, WaitlistEntry } from "../types";

// Bringing the Squarespace "The Practice — Waitlist" export across.
//
// Preview first, always. Leif sees how many rows are new, how many are
// people already on file, how many are already waiting and how many need
// him — and only then is there a button that writes anything. A count is
// what tells him whether he exported the right list: if "212 new" appears
// when he expected nine, he has exported his general newsletter and can
// close this without having written a row.
//
// The apply calls import_practice_waitlist_email once per importable row,
// which delegates to the same function the public form uses. There is one
// implementation of "what does this address mean", not two.

export const ImportPracticeWaitlistDialog = ({
  offerId,
  open,
  onOpenChange,
}: {
  offerId: Identifier;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const refresh = useRefresh();

  const [csv, setCsv] = useState("");
  const [preview, setPreview] = useState<PracticeImportPreview | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setCsv("");
    setPreview(null);
    setBusy(false);
  };

  const handlePreview = async () => {
    setBusy(true);
    try {
      // Two small reads, then the classification runs offline. Nothing is
      // written and nothing is decided on the server during a preview.
      //
      // `contacts`, not the `contact_email_addresses` view: the view is
      // read by SQL functions and by nothing in the app, so its REST grant
      // is not a thing this dialog should be the first to depend on — and
      // FakeRest does not emulate it, which would make the preview fail in
      // demo mode for no reason. Deriving the addresses here is the same
      // work the view does, against a resource the CRM already reads
      // everywhere.
      const [{ data: contacts }, { data: entries }] = await Promise.all([
        dataProvider.getList<Contact>("contacts", {
          filter: {},
          pagination: { page: 1, perPage: 5000 },
          sort: { field: "id", order: "ASC" },
        }),
        dataProvider.getList<WaitlistEntry>("waitlist_entries", {
          filter: { offer_id: offerId },
          pagination: { page: 1, perPage: 5000 },
          sort: { field: "id", order: "ASC" },
        }),
      ]);

      const byEmail = new Map<string, Set<string>>();
      for (const contact of contacts ?? []) {
        for (const entry of contact.email_jsonb ?? []) {
          const key = normalizeEmail(entry?.email ?? "");
          if (!key) continue;
          const bucket = byEmail.get(key) ?? new Set<string>();
          bucket.add(String(contact.id));
          byEmail.set(key, bucket);
        }
      }

      const statusByContact = new Map<string, WaitlistEntry["status"]>();
      for (const entry of entries ?? []) {
        const key = String(entry.contact_id);
        const existing = statusByContact.get(key);
        // An active place outranks a historical one when a Contact has
        // both, matching the database's own ordering.
        const rank = (status: string) =>
          status === "waiting" || status === "invited"
            ? 0
            : status === "converted"
              ? 1
              : 2;
        if (!existing || rank(entry.status) < rank(existing)) {
          statusByContact.set(key, entry.status);
        }
      }

      const lookup = (email: string): ExistingContactMatch | undefined => {
        const contacts = byEmail.get(email);
        if (!contacts || contacts.size === 0) return undefined;
        const only = contacts.size === 1 ? [...contacts][0] : null;
        return {
          contactCount: contacts.size,
          contactId: only,
          waitlistStatus: only
            ? ((statusByContact.get(only) ??
                null) as ExistingContactMatch["waitlistStatus"])
            : null,
        };
      };

      setPreview(buildPracticeImportPreview(csv, lookup));
    } catch {
      notify("Could not read the current waitlist. Please try again.", {
        type: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    if (!preview || preview.importable.length === 0) return;
    setBusy(true);
    let added = 0;
    let failed = 0;
    try {
      for (const row of preview.importable) {
        try {
          await importPracticeWaitlistEmail(dataProvider, row.normalizedEmail!);
          added += 1;
        } catch {
          // One bad row must not abandon the rest, and the count has to
          // be what actually happened.
          failed += 1;
        }
      }
      notify(
        failed === 0
          ? `Added ${added} to The Practice waitlist.`
          : `Added ${added}. ${failed} could not be added — try the import again.`,
        { type: failed === 0 ? "info" : "warning" },
      );
      refresh();
      onOpenChange(false);
      reset();
    } finally {
      setBusy(false);
    }
  };

  const counts = preview?.counts;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Import waitlist from Squarespace</DialogTitle>
          <DialogDescription>
            Export the <strong>The Practice — Waitlist</strong> mailing list
            from Squarespace and paste the CSV below. Nothing is saved until you
            have seen what it would do.
          </DialogDescription>
        </DialogHeader>

        {!preview ? (
          <Textarea
            value={csv}
            onChange={(event) => setCsv(event.target.value)}
            placeholder="Email Address,First Name,Last Name,Status&#10;..."
            rows={10}
            className="font-mono text-xs"
          />
        ) : (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2 text-sm">
              <Line label="New people" value={counts!.new} strong />
              <Line
                label="Already contacts — place added"
                value={counts!["existing-contact"]}
                strong
              />
              <Line
                label="Already on this waitlist"
                value={counts!["already-waiting"]}
              />
              <Line
                label="Need you to decide"
                value={counts!["needs-review"]}
              />
              <Line label="Skipped" value={counts!.skipped} />
            </div>

            {counts!["needs-review"] > 0 && (
              <div className="rounded-lg border p-3 text-sm flex flex-col gap-1">
                <span className="font-medium">
                  {counts!["needs-review"]} need you, and are not imported
                </span>
                {preview.rows
                  .filter((row) => row.disposition === "needs-review")
                  .slice(0, 6)
                  .map((row) => (
                    <span
                      key={row.rowNumber}
                      className="text-muted-foreground text-xs"
                    >
                      {row.normalizedEmail} — {row.reason}
                    </span>
                  ))}
              </div>
            )}

            <p className="text-sm text-muted-foreground">
              {preview.importable.length === 0
                ? "Nothing to import from this file."
                : `Importing will add ${preview.importable.length} ${
                    preview.importable.length === 1 ? "person" : "people"
                  } to The Practice waitlist. Nothing else is created.`}
            </p>
          </div>
        )}

        <DialogFooter>
          {!preview ? (
            <Button
              onClick={handlePreview}
              disabled={busy || csv.trim() === ""}
            >
              {busy ? "Reading…" : "Preview"}
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                onClick={() => setPreview(null)}
                disabled={busy}
              >
                Back
              </Button>
              <Button
                onClick={handleImport}
                disabled={busy || preview.importable.length === 0}
              >
                {busy ? "Importing…" : `Import ${preview.importable.length}`}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const Line = ({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: number;
  strong?: boolean;
}) => (
  <div className="flex items-baseline gap-2">
    <span className={strong ? "text-base font-semibold" : "text-base"}>
      {value}
    </span>
    <span className="text-muted-foreground text-xs">{label}</span>
  </div>
);

export const ImportPracticeWaitlistButton = ({
  offerId,
}: {
  offerId: Identifier;
}) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Upload className="h-4 w-4" />
        Import
      </Button>
      <ImportPracticeWaitlistDialog
        offerId={offerId}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
};
