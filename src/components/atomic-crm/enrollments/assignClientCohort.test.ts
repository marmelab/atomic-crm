import { describe, expect, it } from "vitest";

import { createDataProvider } from "../providers/fakerest/dataProvider";
import { buildContact, createCrmDb } from "@/test/StoryWrapper";
import type { Cohort, Deal, Enrollment, Offer } from "../types";
import { assignClientCohort, saveClientWithCohort } from "./assignClientCohort";

// The FakeRest half of Client -> Edit -> Cohort. The real command is proven
// against Postgres in e2e/aGroupSaleKnowsItsRound.spec.ts; this proves the
// mirror makes the same decisions, so the demo behaves like production.

const STAMP = "2026-01-01T00:00:00.000Z";
const gyu: Offer = {
  id: 2,
  name: "Growing Yourself Up",
  type: "group",
  duration: "8 weeks",
  current_price: 1400,
  is_active: true,
  created_at: STAMP,
  updated_at: STAMP,
};
const le: Offer = {
  ...gyu,
  id: 1,
  name: "The Living Example",
  type: "individual",
};
const round = (id: number, offerId: number, start: string): Cohort => ({
  id,
  offer_id: offerId,
  name: `Round ${id}`,
  status: "applications_open",
  program_start_at: start,
  program_end_at: "2099-03-09",
  created_at: STAMP,
  updated_at: STAMP,
});

const build = (offerId = 2) => {
  const deal = {
    id: 210,
    name: "Brea-shaped",
    contact_id: 26,
    offer_id: offerId,
    cohort_id: null,
    stage: "won",
    outcome: null,
    amount: 1400,
    created_at: STAMP,
    updated_at: STAMP,
    sales_id: 0,
    index: 0,
    stage_entered_at: STAMP,
  } as unknown as Deal;
  const enrollment = {
    id: 126,
    opportunity_id: 210,
    status: "onboarding",
    start_date: null,
    end_date: null,
    created_at: STAMP,
  } as unknown as Enrollment;
  const dataProvider = createDataProvider({
    db: createCrmDb({
      contacts: [buildContact({ id: 26 })],
      offers: [gyu, le],
      offer_payment_options: [],
      cohorts: [round(4, 2, "2099-01-19"), round(9, 1, "2099-01-19")],
      deals: [deal],
      applications: [],
      enrollments: [enrollment],
      tasks: [],
    }),
    silent: true,
    latency: 0,
  });
  return dataProvider;
};

describe("assignClientCohort (mirror)", () => {
  it("places Brea's shape in the round and gives her its dates", async () => {
    const dataProvider = build();
    const result = await assignClientCohort(dataProvider, {
      opportunityId: 210,
      cohortId: 4,
    });
    expect(result.status).toBe("assigned");
    const { data: deal } = await dataProvider.getOne<Deal>("deals", {
      id: 210,
    });
    const { data: enrollment } = await dataProvider.getOne<Enrollment>(
      "enrollments",
      { id: 126 },
    );
    expect(deal.cohort_id).toBe(4);
    expect(enrollment.start_date).toBe("2099-01-19");
    expect(enrollment.start_date_source).toBe("owner");
  });

  it("the same round again is no change", async () => {
    const dataProvider = build();
    await assignClientCohort(dataProvider, { opportunityId: 210, cohortId: 4 });
    const again = await assignClientCohort(dataProvider, {
      opportunityId: 210,
      cohortId: 4,
    });
    expect(again.status).toBe("no-change");
  });

  it("refuses another programme's round, no round, and an individual programme", async () => {
    const dataProvider = build();
    expect(
      (
        await assignClientCohort(dataProvider, {
          opportunityId: 210,
          cohortId: 9,
        })
      ).status,
    ).toBe("cohort-invalid");
    expect(
      (
        await assignClientCohort(dataProvider, {
          opportunityId: 210,
          cohortId: null,
        })
      ).status,
    ).toBe("cohort-required");
    expect(
      (await assignClientCohort(build(1), { opportunityId: 210, cohortId: 4 }))
        .status,
    ).toBe("not-group");
  });
});

describe("saveClientWithCohort (mirror)", () => {
  it("a refused round saves none of the dialog's other fields", async () => {
    const dataProvider = build();
    const result = await saveClientWithCohort(dataProvider, {
      enrollmentId: 126,
      opportunityId: 210,
      cohortId: 9,
      status: "onboarding",
      endDate: "2099-05-01",
    });
    expect(result.status).toBe("cohort-invalid");
    const { data } = await dataProvider.getOne<Enrollment>("enrollments", {
      id: 126,
    });
    expect(data.end_date).toBeNull();
    expect(data.start_date).toBeNull();
  });

  it("a valid round saves the round, its start, and the dialog's fields", async () => {
    const dataProvider = build();
    const result = await saveClientWithCohort(dataProvider, {
      enrollmentId: 126,
      opportunityId: 210,
      cohortId: 4,
      status: "onboarding",
      endDate: null,
    });
    expect(result).toMatchObject({
      status: "saved",
      cohort_status: "assigned",
      start_date: "2099-01-19",
      end_date: null,
    });
  });
});
