import { useGetOne, useTranslate } from "ra-core";
import { useParams } from "react-router";

import { PageHeader } from "../misc/ProgramLayout";
import type { Offer } from "../types";
import { AddToWaitlistButton } from "../waitlist/AddToWaitlistButton";
import { ExportWaitlistButton } from "../waitlist/ExportWaitlistButton";
import { ImportPracticeWaitlistButton } from "../waitlist/ImportPracticeWaitlistDialog";
import { PracticeSignupReviews } from "../waitlist/PracticeSignupReviews";
import { WaitlistSection } from "../waitlist/WaitlistSection";
import { useWaitlistEntries } from "../waitlist/useWaitlistEntries";

// A membership's own page. Deliberately the shortest of the three.
//
// The Living Example's page carries capacity, start weeks and upcoming
// openings; Growing Yourself Up's carries rounds. A membership has none of
// those — no cohort, no capacity ceiling, no sales call, no application,
// no enrollment lifecycle — so this page carries the one thing The Practice
// actually has while it is being launched: the people waiting to be told it
// is open.
//
// What it must NOT grow by accident is the other two pages' machinery. If a
// future slice gives memberships recurring billing or delivery, that
// belongs here as its own section, not as a capacity model borrowed from a
// programme that ends.
export const MembershipProgramPage = () => {
  const { offerId } = useParams();
  const translate = useTranslate();

  const { data: offer, isPending: offerPending } = useGetOne<Offer>(
    "offers",
    { id: offerId! },
    { enabled: offerId != null },
  );

  const { isPending: waitlistPending, entries: waitlist } = useWaitlistEntries({
    offerId,
    cohortId: null,
  });

  if (offerPending || waitlistPending) return null;
  if (!offer) return null;

  const waiting = waitlist.filter(
    (entry) => entry.status === "waiting" || entry.status === "invited",
  );

  return (
    <div className="flex flex-col gap-8 mt-1">
      <PageHeader
        eyebrow={translate("crm.programs.membership_eyebrow", {
          _: "Membership",
        })}
        title={offer.name}
        summary={
          <>
            {/* The recurring rate, said as a rate. offers.current_price
                holds a whole programme price for a programme and a per-
                period rate for a membership (see the column comment), and
                "$50" with no period beside $4,000 would read as cheap
                rather than as monthly. */}
            {translate("crm.programs.membership_rate", {
              _: "%{price}/month · ongoing",
              price: `$${Number(offer.current_price).toLocaleString("en-US")}`,
            })}
            {waiting.length > 0 && (
              <span>
                {" · "}
                {translate("resources.waitlist_entries.count", {
                  _: "%{count} waiting",
                  count: waiting.length,
                })}
              </span>
            )}
          </>
        }
      />

      {/* Above the list on purpose: a signup the CRM refused to act on is
          the only thing on this page that is actually waiting for Leif. */}
      <PracticeSignupReviews offerId={offer.id} />

      <WaitlistSection
        entries={waitlist}
        offerId={offer.id}
        offerName={offer.name}
        cohortId={null}
        action={
          <div className="flex items-center gap-2">
            <ImportPracticeWaitlistButton offerId={offer.id} />
            <ExportWaitlistButton entries={waitlist} offerName={offer.name} />
            <AddToWaitlistButton offerId={offer.id} cohortId={null} />
          </div>
        }
      />
    </div>
  );
};

MembershipProgramPage.path = "/programs/membership/:offerId";
