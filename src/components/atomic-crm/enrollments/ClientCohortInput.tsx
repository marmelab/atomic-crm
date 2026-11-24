import type { MutableRefObject } from "react";
import { useGetList, useGetOne, useRecordContext } from "ra-core";
import type { Identifier } from "ra-core";

import { SelectInput } from "@/components/admin/select-input";

import type { Cohort, Deal, Enrollment, Offer } from "../types";
import { NO_COHORT_STATE, type ClientCohortState } from "./clientCohortState";

const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Denver",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

// The round a group client is in. Shown only for a programme that HAS rounds:
// The Living Example has none, and a Cohort control on an individual client
// would be a question with no right answer.
//
// The round is on the Deal, not the Enrollment, so this field is not part of
// the Enrollment record. The dialog's save hands it to assign_client_cohort()
// (enrollments/assignClientCohort.ts), which sets the round and the dates it
// implies together, and strips it before the Enrollment itself is written.
//
// Offered: the rounds of THIS client's programme that have not started yet,
// plus the one they are in now so it reads truthfully. A client with no round
// reads "No cohort assigned" — the honest current state, not a choice.
export const ClientCohortInput = ({
  stateRef,
}: {
  stateRef: MutableRefObject<ClientCohortState>;
}) => {
  const enrollment = useRecordContext<Enrollment>();
  const { data: deal } = useGetOne<Deal>(
    "deals",
    { id: enrollment?.opportunity_id as Identifier },
    { enabled: enrollment?.opportunity_id != null },
  );
  const { data: offer } = useGetOne<Offer>(
    "offers",
    { id: deal?.offer_id as Identifier },
    { enabled: deal?.offer_id != null },
  );
  const isGroup = offer?.type === "group";
  const { data: cohorts } = useGetList<Cohort>(
    "cohorts",
    {
      filter: { offer_id: deal?.offer_id },
      pagination: { page: 1, perPage: 100 },
      sort: { field: "program_start_at", order: "ASC" },
    },
    { enabled: isGroup && deal?.offer_id != null },
  );

  if (!deal || !offer || !isGroup || !cohorts) {
    stateRef.current = NO_COHORT_STATE;
    return null;
  }

  stateRef.current = {
    isGroup: true,
    opportunityId: deal.id,
    currentCohortId: deal.cohort_id ?? null,
  };

  const now = today();
  const choices = cohorts
    .filter(
      (cohort) =>
        String(cohort.id) === String(deal.cohort_id) ||
        (cohort.program_start_at != null &&
          cohort.program_start_at.slice(0, 10) > now),
    )
    .map((cohort) => ({ id: cohort.id, name: cohort.name }));

  return (
    <SelectInput
      source="cohort_id"
      label="Cohort"
      choices={choices}
      optionText="name"
      optionValue="id"
      defaultValue={deal.cohort_id ?? ""}
      emptyText="No cohort assigned"
      translateChoice={false}
      helperText={`The round sets ${offer.name}'s start and end dates.`}
    />
  );
};
