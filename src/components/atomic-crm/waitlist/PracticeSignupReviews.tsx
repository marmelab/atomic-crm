import { useState } from "react";
import {
  useDataProvider,
  useGetList,
  useNotify,
  useRefresh,
  type Identifier,
} from "ra-core";
import { Link } from "react-router";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

import { Section } from "../misc/ProgramLayout";
import { formatTimestampString } from "../deals/dealUtils";
import type { PracticeSignupReview, WaitlistEntry } from "../types";

// The two public signups that refuse to act on their own, where Leif can
// actually answer them.
//
// Storing them in a table is not surfacing them. A review nobody can see
// is the same as a signup silently dropped — worse, because the CRM
// believes it handled it. So this is a section on The Practice's page,
// rendered only when something is genuinely waiting, with the decision
// attached to the row rather than described in prose.
//
//   ambiguous identity   more than one Contact owns the address, so the
//                        CRM cannot choose. Leif opens the people who
//                        share it, merges or picks, then marks it done.
//   previously removed   he removed them before. One press puts them
//                        back; the other says the removal stands.
//
// Nothing here guesses. "Add to the waitlist" is only offered where
// exactly one Contact is known, which is the only case where the CRM
// knows WHO to add.
export const PracticeSignupReviews = ({ offerId }: { offerId: Identifier }) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const refresh = useRefresh();
  const [busy, setBusy] = useState<Identifier | null>(null);

  const { data: reviews, isPending } = useGetList<PracticeSignupReview>(
    "practice_waitlist_signup_reviews",
    {
      filter: { "resolved_at@is": null },
      pagination: { page: 1, perPage: 100 },
      sort: { field: "created_at", order: "ASC" },
    },
  );

  if (isPending) return null;
  const open = reviews ?? [];
  if (open.length === 0) return null;

  const resolve = async (
    review: PracticeSignupReview,
    resolution: string,
    alsoAdd: boolean,
  ) => {
    setBusy(review.id);
    try {
      if (alsoAdd && review.contact_id != null) {
        await dataProvider.create<WaitlistEntry>("waitlist_entries", {
          data: {
            contact_id: review.contact_id,
            offer_id: offerId,
            cohort_id: null,
            status: "waiting",
            // They asked through the form; the place records that, even
            // though Leif is the one who allowed it.
            source: "public_form",
            joined_at: new Date().toISOString(),
          } as Partial<WaitlistEntry>,
        });
      }
      await dataProvider.update("practice_waitlist_signup_reviews", {
        id: review.id,
        data: { resolved_at: new Date().toISOString(), resolution },
        previousData: review,
      });
      notify(
        alsoAdd ? "Added to The Practice waitlist." : "Marked as handled.",
        { type: "info" },
      );
      refresh();
    } catch {
      // Never a silent failure: an unresolved review that looks resolved
      // is the problem this section exists to remove.
      notify("Could not save that. Please try again.", { type: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section title="Signups needing you" count={open.length}>
      <Card>
        <CardContent className="flex flex-col divide-y p-0">
          {open.map((review) => (
            <div
              key={review.id}
              className="flex items-center justify-between gap-3 px-4 py-3"
            >
              <div className="flex min-w-0 flex-col">
                <span className="text-sm font-medium truncate">
                  {review.submitted_email}
                </span>
                <span className="text-xs text-muted-foreground">
                  {review.reason === "ambiguous_identity"
                    ? "More than one contact has this address — the CRM will not choose for you"
                    : "You removed them from this waitlist before"}
                  {review.created_at
                    ? ` · ${formatTimestampString(review.created_at)}`
                    : ""}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {review.reason === "ambiguous_identity" ? (
                  <Button variant="outline" size="sm" asChild>
                    <Link
                      to={`/contacts?filter=${encodeURIComponent(
                        JSON.stringify({ q: review.normalized_email }),
                      )}`}
                    >
                      Find them
                    </Link>
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    disabled={busy === review.id || review.contact_id == null}
                    onClick={() => resolve(review, "added", true)}
                  >
                    Add to waitlist
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy === review.id}
                  onClick={() => resolve(review, "dismissed", false)}
                >
                  {review.reason === "ambiguous_identity"
                    ? "Done"
                    : "Leave removed"}
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </Section>
  );
};
