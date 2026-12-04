import type { DataProvider, Identifier } from "ra-core";

import type {
  Cohort,
  Deal,
  DealPaymentScheduleItem,
  DealStripePlanObject,
  Enrollment,
} from "../types";

// Client -> Edit -> Cohort.
//
// A group client's round lives on their Deal, and the start date it implies
// lives on their Enrollment. Setting one without the other is how a
// client ends up in a round with no start week, so there is one command for
// both: assign_client_cohort() in Postgres, and this mirror of it for
// FakeRest. The dialog never writes deals.cohort_id itself.
//
// Brea Burkard (Opportunity 210) is the case this exists for: won into
// Growing Yourself Up with no round, and so missing from January 2027.

export type AssignClientCohortResult = {
  status:
    | "assigned"
    | "no-change"
    | "cohort-required"
    | "not-found"
    | "not-group"
    | "not-a-current-client"
    | "cohort-invalid"
    | "cohort-started"
    | "programme-started"
    | "sessions-recorded"
    | "balance-already-started"
    | "payment-schedule-anchored";
  reason?: string;
  cohort_id?: Identifier;
  start_date?: string | null;
};

type CohortCapableProvider = DataProvider & {
  assignClientCohort?: (input: {
    opportunityId: Identifier;
    cohortId: Identifier | null;
  }) => Promise<AssignClientCohortResult>;
};

export const assignClientCohort = async (
  dataProvider: DataProvider,
  input: { opportunityId: Identifier; cohortId: Identifier | null },
): Promise<AssignClientCohortResult> => {
  const rpc = (dataProvider as CohortCapableProvider).assignClientCohort;
  if (typeof rpc === "function") return rpc(input);
  return assignClientCohortMirror(dataProvider, input);
};

/** Did the command change nothing the dialog would have to reflect? */
export const cohortCommandSucceeded = (result: AssignClientCohortResult) =>
  result.status === "assigned" || result.status === "no-change";

/** What Leif is told when the round was not moved. */
export const cohortRefusalMessage = (result: AssignClientCohortResult) =>
  result.reason ??
  (
    {
      "not-found": "That client could not be found.",
      "cohort-required": "A group programme client needs a round.",
    } as Record<string, string>
  )[result.status] ??
  "The round was not changed.";

const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Denver",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

const monthOf = (date: string) => date.slice(0, 7);

// The same decisions in the same order as assign_client_cohort(). What a
// browser cannot reproduce is the transaction or the row locks, which is why
// production runs the database authority.
export const assignClientCohortMirror = async (
  dataProvider: DataProvider,
  {
    opportunityId,
    cohortId,
  }: { opportunityId: Identifier; cohortId: Identifier | null },
): Promise<AssignClientCohortResult> => {
  if (cohortId == null) {
    return {
      status: "cohort-required",
      reason: "A group programme client needs a round.",
    };
  }
  const { data: deal } = await dataProvider.getOne<Deal>("deals", {
    id: opportunityId,
  });
  const { data: offer } = await dataProvider.getOne("offers", {
    id: deal.offer_id,
  });
  if (offer.type !== "group") {
    return { status: "not-group", reason: "This programme has no rounds." };
  }
  const { data: enrollments } = await dataProvider.getList<Enrollment>(
    "enrollments",
    {
      filter: { opportunity_id: deal.id },
      pagination: { page: 1, perPage: 1 },
      sort: { field: "id", order: "ASC" },
    },
  );
  const enrollment = enrollments[0];
  if (
    !enrollment ||
    ["completed", "withdrawn", "ended"].includes(enrollment.status)
  ) {
    return {
      status: "not-a-current-client",
      reason: "Only a current client can be placed in a round here.",
    };
  }
  const { data: cohorts } = await dataProvider.getList<Cohort>("cohorts", {
    filter: { offer_id: deal.offer_id },
    pagination: { page: 1, perPage: 100 },
    sort: { field: "id", order: "ASC" },
  });
  const to = cohorts.find((c) => String(c.id) === String(cohortId));
  if (!to) {
    return {
      status: "cohort-invalid",
      reason: `That round is not part of ${offer.name}.`,
    };
  }
  if (String(deal.cohort_id) === String(cohortId)) {
    return {
      status: "no-change",
      cohort_id: cohortId,
      start_date: enrollment.start_date ?? null,
    };
  }
  const start = to.program_start_at?.slice(0, 10);
  if (!start || start <= today()) {
    return {
      status: "cohort-started",
      reason: `${to.name} has already started, so a client cannot be placed in it from here.`,
    };
  }
  const from = cohorts.find((c) => String(c.id) === String(deal.cohort_id));
  const fromStart = from?.program_start_at?.slice(0, 10);
  if (fromStart && fromStart <= today()) {
    return {
      status: "programme-started",
      reason: `${from!.name} has already started for this client. Moving them to another round is not something to do from here.`,
    };
  }
  const { total: sessions } = await dataProvider.getList("client_sessions", {
    filter: { enrollment_id: enrollment.id },
    pagination: { page: 1, perPage: 1 },
    sort: { field: "id", order: "ASC" },
  });
  if ((sessions ?? 0) > 0) {
    return {
      status: "sessions-recorded",
      reason:
        "This client already has sessions on record, so their round cannot be moved from here.",
    };
  }
  const { data: items } = await dataProvider.getList<DealPaymentScheduleItem>(
    "deal_payment_schedule_items",
    {
      filter: { deal_id: deal.id },
      pagination: { page: 1, perPage: 100 },
      sort: { field: "sequence", order: "ASC" },
    },
  );
  if (items.some((i) => i.status === "paid" && Number(i.sequence) > 1)) {
    return {
      status: "balance-already-started",
      reason:
        "A balance payment has already been collected for this client, so their start month cannot move from here.",
    };
  }
  const { data: plans } = await dataProvider.getList<DealStripePlanObject>(
    "deal_stripe_plan_objects",
    {
      filter: { deal_id: deal.id },
      pagination: { page: 1, perPage: 100 },
      sort: { field: "id", order: "DESC" },
    },
  );
  const plan = plans.find((p) => p.is_current && p.started_at);
  if (plan && monthOf(plan.started_at!) !== monthOf(start)) {
    return {
      status: "payment-schedule-anchored",
      reason: `Their payment schedule in Stripe starts in a different month from ${to.name}. Change the payment schedule first, or choose a round in that month.`,
    };
  }
  await dataProvider.update("deals", {
    id: deal.id,
    data: { cohort_id: to.id },
    previousData: deal,
  });
  await dataProvider.update("enrollments", {
    id: enrollment.id,
    // The start only: a recorded end date is never arithmetic.
    data: { start_date: start, start_date_source: "owner" },
    previousData: enrollment,
  });
  return {
    status: "assigned",
    cohort_id: to.id,
    start_date: start,
  };
};

// ---------------------------------------------------------------------------
// The whole Client Edit save, when the round changes
// ---------------------------------------------------------------------------
// save_client_with_cohort() places the round AND saves the dialog's other
// fields (status, the recorded end) in one transaction, so the save is all of
// it or none of it. The dialog uses this instead of two writes whenever the
// round changes; with the round unchanged it saves the ordinary way.

export type SaveClientWithCohortResult =
  | (AssignClientCohortResult & {
      status: Exclude<
        AssignClientCohortResult["status"],
        "assigned" | "no-change"
      >;
    })
  | {
      status: "saved";
      cohort_status: "assigned" | "no-change";
      cohort_id: Identifier;
      enrollment_status: string;
      start_date: string | null;
      end_date: string | null;
    };

type ClientSaveCapableProvider = DataProvider & {
  saveClientWithCohort?: (
    input: SaveClientWithCohortInput,
  ) => Promise<SaveClientWithCohortResult>;
};

export type SaveClientWithCohortInput = {
  enrollmentId: Identifier;
  opportunityId: Identifier;
  cohortId: Identifier | null;
  status: string;
  endDate: string | null;
};

export const saveClientWithCohort = async (
  dataProvider: DataProvider,
  input: SaveClientWithCohortInput,
): Promise<SaveClientWithCohortResult> => {
  const rpc = (dataProvider as ClientSaveCapableProvider).saveClientWithCohort;
  if (typeof rpc === "function") return rpc(input);
  return saveClientWithCohortMirror(dataProvider, input);
};

// FakeRest cannot hold a transaction, so the mirror is the same decisions in
// the same order: the round first (which refuses before writing anything),
// then the dialog's own fields. Production runs the database function.
export const saveClientWithCohortMirror = async (
  dataProvider: DataProvider,
  input: SaveClientWithCohortInput,
): Promise<SaveClientWithCohortResult> => {
  const placed = await assignClientCohortMirror(dataProvider, {
    opportunityId: input.opportunityId,
    cohortId: input.cohortId,
  });
  if (!cohortCommandSucceeded(placed)) {
    return placed as SaveClientWithCohortResult;
  }
  const { data: before } = await dataProvider.getOne<Enrollment>(
    "enrollments",
    {
      id: input.enrollmentId,
    },
  );
  const { data: after } = await dataProvider.update<Enrollment>("enrollments", {
    id: input.enrollmentId,
    data: {
      status: input.status as Enrollment["status"],
      end_date: input.endDate,
    },
    previousData: before,
  });
  return {
    status: "saved",
    cohort_status: placed.status as "assigned" | "no-change",
    cohort_id: input.cohortId!,
    enrollment_status: after.status,
    start_date: after.start_date ?? null,
    end_date: after.end_date ?? null,
  };
};
