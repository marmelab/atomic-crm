import type { Identifier } from "ra-core";

/** What the Edit dialog needs to know at save time about the client's round. */
export type ClientCohortState = {
  isGroup: boolean;
  opportunityId: Identifier | null;
  currentCohortId: Identifier | null;
};

export const NO_COHORT_STATE: ClientCohortState = {
  isGroup: false,
  opportunityId: null,
  currentCohortId: null,
};
