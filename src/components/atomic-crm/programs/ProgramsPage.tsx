import { useState } from "react";
import { useGetList, useTranslate } from "ra-core";
import { Plus } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";

import { CohortCapacityCard } from "../dashboard/CohortCapacityCard";
import type { Cohort, Offer } from "../types";
import { IndividualProgramCard } from "./IndividualProgramCard";
import { ProgramCardMenu } from "./ProgramCardMenu";
import { NewProgramDialog } from "./NewProgramDialog";
import { NEW_BUSINESS_OFFERS_FILTER } from "../offers/newBusinessOffers";

// The user-facing "Programs" hub (§6 of the Programs + Opportunity UX
// slice): a unified view over the existing Offer/Cohort model, not a new
// database entity. 1:1 programs and group programs each get their own
// section; every card links to the real page behind it (the Living
// Example / individual program page, or the Cohort's own detail page —
// §11, nothing here duplicates that data).
export const ProgramsPage = () => {
  const translate = useTranslate();
  const [newProgramOpen, setNewProgramOpen] = useState(false);

  // Retired Offers stay out of the Programs nav — this is active business
  // navigation, not history. (The individual filter below happens to
  // exclude the legacy Offer too, via max_active_clients, but relying on
  // that coincidence would break the moment a retired Offer had a capacity.)
  const { data: offers, isPending: offersPending } = useGetList<Offer>(
    "offers",
    {
      filter: NEW_BUSINESS_OFFERS_FILTER,
      pagination: { page: 1, perPage: 100 },
      sort: { field: "name", order: "ASC" },
    },
  );
  const { data: cohorts, isPending: cohortsPending } = useGetList<Cohort>(
    "cohorts",
    {
      filter: { "status@neq": "completed" },
      pagination: { page: 1, perPage: 100 },
      sort: { field: "program_start_at", order: "ASC" },
    },
  );

  if (offersPending || cohortsPending) return null;

  const individualOffers = (offers ?? []).filter(
    (offer) => offer.type === "individual" && offer.max_active_clients != null,
  );
  const groupOffers = (offers ?? []).filter((offer) => offer.type === "group");
  // Memberships get their own bucket rather than falling into "group".
  //
  // This page is the list of every way Leif works with clients, and it used
  // to be built from exactly two filters — `individual && capacity` and
  // `group`. A membership matches neither, so The Practice would have been
  // absent from the one page whose whole job is to show it. A third kind of
  // offering needs a third bucket, not a reinterpretation of the second.
  const membershipOffers = (offers ?? []).filter(
    (offer) => offer.type === "membership",
  );
  const cohortsByOffer = new Map<string, Cohort[]>();
  for (const cohort of cohorts ?? []) {
    const key = String(cohort.offer_id);
    cohortsByOffer.set(key, [...(cohortsByOffer.get(key) ?? []), cohort]);
  }

  return (
    <div className="flex flex-col gap-8 mt-1">
      <div className="flex justify-between items-start">
        <div>
          <h1 className="text-2xl font-semibold">
            {translate("crm.programs.title", { _: "Programs" })}
          </h1>
          <p className="text-sm text-muted-foreground">
            {translate("crm.programs.orientation", {
              _: "Your current and upcoming ways of working with clients.",
            })}
          </p>
        </div>
        <Button onClick={() => setNewProgramOpen(true)}>
          <Plus className="h-4 w-4" />
          {translate("crm.programs.new_program_action", {
            _: "New Program",
          })}
        </Button>
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">
          {translate("crm.programs.one_on_one_section", {
            _: "1:1 Programs",
          })}
        </h2>
        {individualOffers.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {translate("crm.programs.no_individual_programs", {
              _: "No 1:1 programs yet.",
            })}
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
            {individualOffers.map((offer) => (
              <IndividualProgramCard offer={offer} key={offer.id} />
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">
          {translate("crm.programs.group_section", { _: "Group Programs" })}
        </h2>
        {groupOffers.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {translate("crm.programs.no_group_programs", {
              _: "No group programs yet.",
            })}
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            {groupOffers.map((offer) => (
              <div key={offer.id} className="flex flex-col gap-2">
                {/* The programme itself, and its own actions.
                    A group programme used to be a bare heading here while
                    its 1:1 siblings carried a "⋯" menu with Edit program on
                    it — so The Living Example's Kit automation (and
                    everything else on its Offer form) was configurable and
                    Growing Yourself Up's was not reachable from this page at
                    all. Its ROUNDS have menus, and those route to the round's
                    form, which is a different thing with a different Kit
                    field. The same menu, because it is the same question
                    being asked of the same kind of record. */}
                <div className="flex items-center gap-1">
                  <Link
                    to={`/programs/group/${offer.id}`}
                    className="text-base font-medium text-muted-foreground hover:underline w-fit"
                  >
                    {offer.name}
                  </Link>
                  <ProgramCardMenu
                    resource="offers"
                    id={offer.id}
                    name={offer.name}
                    editPath={`/offers/${offer.id}`}
                    // A programme leaves active use by being deactivated,
                    // exactly as a 1:1 one does.
                    archive={{ is_active: false }}
                    archived={offer.is_active === false}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
                  {(cohortsByOffer.get(String(offer.id)) ?? []).map(
                    (cohort) => (
                      <CohortCapacityCard cohort={cohort} key={cohort.id} />
                    ),
                  )}
                  {(cohortsByOffer.get(String(offer.id)) ?? []).length ===
                    0 && (
                    <p className="text-sm text-muted-foreground">
                      {translate("crm.programs.no_active_cohorts", {
                        _: "No active cohorts.",
                      })}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Only rendered when one exists. An empty "Memberships" heading on
          every installation that has none would be furniture. */}
      {membershipOffers.length > 0 && (
        <div className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">
            {translate("crm.programs.membership_section", {
              _: "Memberships",
            })}
          </h2>
          <div className="flex flex-col gap-4">
            {membershipOffers.map((offer) => (
              <div key={offer.id} className="flex items-center gap-1">
                <Link
                  to={`/programs/membership/${offer.id}`}
                  className="text-base font-medium text-muted-foreground hover:underline w-fit"
                >
                  {offer.name}
                </Link>
                {/* The same menu the other two kinds carry, because it is
                    the same question asked of the same kind of record. */}
                <ProgramCardMenu
                  resource="offers"
                  id={offer.id}
                  name={offer.name}
                  editPath={`/offers/${offer.id}`}
                  archive={{ is_active: false }}
                  archived={offer.is_active === false}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      <NewProgramDialog
        open={newProgramOpen}
        onOpenChange={setNewProgramOpen}
      />
    </div>
  );
};

ProgramsPage.path = "/programs";
