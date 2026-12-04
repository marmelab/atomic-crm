import { execFileSync } from "node:child_process";

import { createClient } from "@supabase/supabase-js";
import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";

// A GROUP SALE ALWAYS KNOWS WHICH ROUND IT IS, AGAINST REAL POSTGRES.
//
// Brea Burkard was won into Growing Yourself Up with deals.cohort_id null.
// enrollments carries no offer and no cohort of its own, so her programme
// and round were both read from that one column — and with it empty she had
// no round, no start week, and no place on any programme page. The Pipeline
// showed her as sold the whole time.
//
//   R-A   the round an approved Application names is used
//   R-B   one open round is nothing to choose between
//   R-C   two open rounds is a decision, so it refuses
//   R-D   no open round refuses
//   R-E   a round of the wrong programme refuses (R-T, via Client Edit)
//   R-F   The Living Example moved to Growing Yourself Up, then sold
//   R-G   the same move with two open rounds refuses
//   R-H   Growing Yourself Up moved to The Living Example still works
//   R-I   Brea's exact shape, placed through Client -> Edit -> Cohort
//   R-T/U Client Edit refusals: wrong programme, started, money anchored
//   R-L   one Enrollment, R-M one checklist, R-N no money
//   R-O   a plain pre-enrollment offer edit is now audited
//   R-P   and it cannot happen silently
//
// Every refusal is asserted as a REFUSAL — the sale does not happen — not as
// a sale that quietly lands cohortless, which is the whole defect.

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? "http://127.0.0.1:54341";
const LE = 1;
const GYU = 2;
const BASE = 994000;

const db = () =>
  createClient(SUPABASE_URL, process.env.SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

const ok = (step: string, { error }: { error: { message?: string } | null }) =>
  expect(error?.message ?? null, step).toBeNull();

/**
 * Rounds are reference data resetDb does not clear, so a round left open by
 * the catalogue makes every derivation below ambiguous. Each test states the
 * rounds it wants and nothing else.
 */
let setAside: number[] = [];

const closeEveryRound = async () => {
  const client = db();
  const { data } = await client
    .from("cohorts")
    .select("id")
    .eq("status", "applications_open");
  setAside = (data ?? []).map((c) => c.id as number);
  if (setAside.length > 0) {
    await client.from("cohorts").update({ status: "draft" }).in("id", setAside);
  }
};

const restoreRounds = async () => {
  if (setAside.length > 0) {
    await db()
      .from("cohorts")
      .update({ status: "applications_open" })
      .in("id", setAside);
  }
  setAside = [];
};

/**
 * Rounds this spec created, torn down in afterEach rather than at the end of
 * each test body.
 *
 * The first version dropped them on the last line of each test, so a failing
 * test left its round OPEN -- and an open Growing Yourself Up round makes
 * every other spec's group sale ambiguous. Eight of them leaked and broke
 * programmeTransfer.spec.ts, which was a fixture-hygiene bug of this file's
 * making, not a defect in the rule under test.
 */
const roundsCreated: number[] = [];

const seedRound = async (
  id: number,
  { start, close = "2027-12-31" }: { start: string; close?: string },
) => {
  const client = db();
  await client.from("cohorts").delete().eq("id", id);
  roundsCreated.push(id);
  ok(
    `round ${id}`,
    await client.from("cohorts").insert({
      id,
      offer_id: GYU,
      name: `Round ${id}`,
      status: "applications_open",
      applications_open_at: "2026-01-01",
      applications_close_at: close,
      program_start_at: start,
      program_end_at: "2027-12-31",
    }),
  );
};

/**
 * Teardown in two halves, because a round cannot simply be deleted while a
 * Deal still points at it.
 *
 * afterEach CLOSES them, which is the part that matters to everybody else:
 * an open Growing Yourself Up round makes any other spec's group sale
 * ambiguous, and a closed one is invisible to offer_accepting_cohorts().
 * beforeEach then DELETES them, by which point resetDb has cleared the Deals
 * that referenced them and the delete can actually succeed.
 *
 * The first version deleted on the last line of each test body. The deletes
 * failed on the foreign key, the failures were ignored, and eight open
 * rounds leaked into programmeTransfer.spec.ts.
 */
const closeCreatedRounds = async () => {
  if (roundsCreated.length === 0) return;
  await db()
    .from("cohorts")
    .update({ status: "draft" })
    .in("id", roundsCreated);
};

const purgeCreatedRounds = async () => {
  const client = db();
  const { data } = await client.from("cohorts").select("id").gte("id", 97000);
  for (const row of data ?? []) {
    await client
      .from("cohorts")
      .delete()
      .eq("id", row.id as number);
  }
  roundsCreated.length = 0;
};

/** A contact and a pre-sale Opportunity on the given programme. */
const seedProspect = async (
  n: number,
  { offerId = GYU, surname }: { offerId?: number; surname: string },
) => {
  const client = db();
  const contactId = BASE + n;
  ok(
    `contact ${n}`,
    await client.from("contacts").insert({
      id: contactId,
      first_name: "Round",
      last_name: surname,
      email_jsonb: [{ email: `round${n}@cohort.test`, type: "Work" }],
    }),
  );
  const { data: deal, error } = await client
    .from("deals")
    .insert({
      contact_id: contactId,
      offer_id: offerId,
      stage: "approved",
      entry_path: "other",
      description: "",
    })
    .select("id")
    .single();
  ok(`deal ${n}`, { error });
  return { contactId, dealId: deal!.id as number };
};

/** An approved Application naming the round they applied for. */
const seedApplication = async (
  dealId: number,
  contactId: number,
  { offerId = GYU, cohortId }: { offerId?: number; cohortId: number | null },
) =>
  ok(
    "application",
    await db().from("applications").insert({
      contact_id: contactId,
      opportunity_id: dealId,
      offer_id: offerId,
      intended_cohort_id: cohortId,
      status: "approved",
      source: "manual",
      submitted_at: new Date().toISOString(),
    }),
  );

/** Win the sale the way the service does, and report what happened. */
const win = async (dealId: number) =>
  await db().from("deals").update({ stage: "won" }).eq("id", dealId);

const dealRow = async (dealId: number) => {
  const { data } = await db()
    .from("deals")
    .select("offer_id, cohort_id, stage")
    .eq("id", dealId)
    .single();
  return data as { offer_id: number; cohort_id: number | null; stage: string };
};

const enrollmentsOf = async (dealId: number) => {
  const { data } = await db()
    .from("enrollments")
    .select("id, status, start_date, start_date_source, end_date")
    .eq("opportunity_id", dealId);
  return data ?? [];
};

const offerEventsOf = async (dealId: number) => {
  const { data } = await db()
    .from("deal_offer_events")
    .select("from_offer_id, to_offer_id, source, note")
    .eq("opportunity_id", dealId);
  return data ?? [];
};

const moneyOf = async (dealId: number) => {
  const client = db();
  const { count: payments } = await client
    .from("deal_payment_schedule_items")
    .select("id", { count: "exact", head: true })
    .eq("deal_id", dealId);
  const { count: plans } = await client
    .from("deal_stripe_plan_objects")
    .select("id", { count: "exact", head: true })
    .eq("deal_id", dealId);
  const { data: deal } = await client
    .from("deals")
    .select(
      "selected_payment_total, selected_deposit_amount, stripe_subscription_id, stripe_subscription_schedule_id, payment_review_reason, payment_review_code",
    )
    .eq("id", dealId)
    .single();
  return { payments: payments ?? 0, plans: plans ?? 0, ...(deal ?? {}) };
};

test.beforeEach(async () => {
  await purgeCreatedRounds();
  await closeEveryRound();
});
test.afterEach(async () => {
  await closeCreatedRounds();
  await restoreRounds();
});

test.describe("the round a sale belongs to is derived, never guessed", () => {
  test("R-A/R-L/R-M/R-N. the round an approved Application names is the round they join", async () => {
    await seedRound(97001, { start: "2027-01-19" });
    await seedRound(97002, { start: "2027-06-01" });
    const { contactId, dealId } = await seedProspect(1, { surname: "Applied" });
    await seedApplication(dealId, contactId, { cohortId: 97001 });

    // Two rounds are open, so nothing could be derived by elimination. The
    // Application is what decides it.
    ok("the sale", await win(dealId));

    const deal = await dealRow(dealId);
    expect(deal.stage).toBe("won");
    expect(deal.cohort_id, "placed in the round she applied for").toBe(97001);

    // R-L: one Enrollment, and its dates are the round's.
    const enrollments = await enrollmentsOf(dealId);
    expect(enrollments).toHaveLength(1);
    expect(enrollments[0].start_date).toBe("2027-01-19");
    expect(enrollments[0].start_date_source).toBe("owner");

    // R-M: one checklist, seeded for this programme.
    const { count: items } = await db()
      .from("enrollment_onboarding_items")
      .select("id", { count: "exact", head: true })
      .eq("enrollment_id", enrollments[0].id);
    expect(items).toBeGreaterThan(0);

    // R-N: no money came into existence.
    const money = await moneyOf(dealId);
    expect(money.payments).toBe(0);
    expect(money.plans).toBe(0);
    expect(money.selected_payment_total).toBeNull();
    expect(money.payment_review_code).toBeNull();
  });

  test("R-B. one open round is nothing to choose between", async () => {
    await seedRound(97003, { start: "2027-02-01" });
    const { dealId } = await seedProspect(2, { surname: "OnlyOne" });
    // No Application at all — this is the Acuity/import shape Brea arrived in.
    ok("the sale", await win(dealId));
    expect((await dealRow(dealId)).cohort_id).toBe(97003);
  });

  test("R-C. two open rounds is a real decision, so the sale refuses", async () => {
    await seedRound(97004, { start: "2027-02-01" });
    await seedRound(97005, { start: "2027-07-01" });
    const { dealId } = await seedProspect(3, { surname: "Ambiguous" });

    const { error } = await win(dealId);
    expect(error?.message ?? "", "the sale was refused").toContain(
      "without a round",
    );
    expect(error?.message ?? "").toContain("cohort-choice-required");

    // AND NOTHING LANDED: not won, no Enrollment, no round.
    const deal = await dealRow(dealId);
    expect(deal.stage).not.toBe("won");
    expect(deal.cohort_id).toBeNull();
    expect(await enrollmentsOf(dealId)).toHaveLength(0);
  });

  test("R-D. no open round refuses rather than winning into nothing", async () => {
    const { dealId } = await seedProspect(4, { surname: "NoRound" });
    const { error } = await win(dealId);
    expect(error?.message ?? "").toContain("no-eligible-cohort");
    expect((await dealRow(dealId)).stage).not.toBe("won");
    expect(await enrollmentsOf(dealId)).toHaveLength(0);
  });

  test("R-A2/C. an Application naming a round that has closed REFUSES -- the open one is not substituted", async () => {
    // Her named round closed; another is open. Which round somebody joins is
    // part of their history, so the named one is honoured or refused, never
    // quietly swapped for whichever round happens to be open.
    await seedRound(97006, { start: "2027-03-01" });
    await db()
      .from("cohorts")
      .update({ status: "applications_closed" })
      .eq("id", 97006);
    await seedRound(97007, { start: "2027-09-01" });

    const { contactId, dealId } = await seedProspect(5, { surname: "Stale" });
    await seedApplication(dealId, contactId, { cohortId: 97006 });

    const { error } = await win(dealId);
    expect(error?.message ?? "").toContain("intended-cohort-ineligible");
    const deal = await dealRow(dealId);
    expect(deal.stage).not.toBe("won");
    expect(deal.cohort_id).toBeNull();
    expect(await enrollmentsOf(dealId)).toHaveLength(0);
  });

  test("C. an Application naming another programme's round refuses", async () => {
    await seedRound(97040, { start: "2027-03-01" });
    // A round of The Living Example: the table allows one.
    await db().from("cohorts").delete().eq("id", 97041);
    roundsCreated.push(97041);
    ok(
      "a round of another programme",
      await db().from("cohorts").insert({
        id: 97041,
        offer_id: LE,
        name: "Round 97041",
        status: "applications_open",
        applications_open_at: "2026-01-01",
        applications_close_at: "2027-12-31",
        program_start_at: "2027-03-01",
        program_end_at: "2027-12-31",
      }),
    );
    const { contactId, dealId } = await seedProspect(40, {
      surname: "Crossed",
    });
    // A Growing Yourself Up Application (an Application must share its
    // Opportunity's programme) whose named round is The Living Example's.
    await seedApplication(dealId, contactId, { cohortId: 97041 });
    const { error } = await win(dealId);
    expect(error?.message ?? "").toContain("intended-cohort-ineligible");
    expect((await dealRow(dealId)).stage).not.toBe("won");
  });

  test("F. two approved Applications naming different rounds refuse", async () => {
    await seedRound(97042, { start: "2027-03-01" });
    await seedRound(97043, { start: "2027-09-01" });
    const { contactId, dealId } = await seedProspect(42, { surname: "Torn" });
    await seedApplication(dealId, contactId, { cohortId: 97042 });
    await seedApplication(dealId, contactId, { cohortId: 97043 });
    const { error } = await win(dealId);
    expect(error?.message ?? "").toContain("conflicting-intended-cohorts");
    expect((await dealRow(dealId)).stage).not.toBe("won");
  });
});

test.describe("moving between programmes keeps the round honest", () => {
  test("R-F/R-O. The Living Example moved to Growing Yourself Up, then sold, lands in the round", async () => {
    await seedRound(97009, { start: "2027-05-03" });
    const { dealId } = await seedProspect(8, { offerId: LE, surname: "Moved" });

    // The edit Leif makes before anybody is enrolled.
    ok(
      "the move",
      await db().from("deals").update({ offer_id: GYU }).eq("id", dealId),
    );

    // R-O: the move is now recorded. It was not, which is why Brea's
    // remembered LE -> GYU edit left no trace at all.
    const events = await offerEventsOf(dealId);
    expect(events, "the offer change was audited").toHaveLength(1);
    expect(events[0].from_offer_id).toBe(LE);
    expect(events[0].to_offer_id).toBe(GYU);
    expect(events[0].source).toBe("edit");
    expect(events[0].note).toContain("changed directly");

    ok("the sale", await win(dealId));
    const deal = await dealRow(dealId);
    expect(deal.offer_id).toBe(GYU);
    expect(deal.cohort_id).toBe(97009);
    expect(await enrollmentsOf(dealId)).toHaveLength(1);
  });

  test("R-G. the same move with two open rounds refuses instead of guessing", async () => {
    await seedRound(97010, { start: "2027-05-03" });
    await seedRound(97011, { start: "2027-10-04" });
    const { dealId } = await seedProspect(9, {
      offerId: LE,
      surname: "MovedAmbiguous",
    });
    ok(
      "the move",
      await db().from("deals").update({ offer_id: GYU }).eq("id", dealId),
    );

    const { error } = await win(dealId);
    expect(error?.message ?? "").toContain("cohort-choice-required");
    expect((await dealRow(dealId)).cohort_id).toBeNull();
    expect(await enrollmentsOf(dealId)).toHaveLength(0);
  });

  test("R-P. a plain offer edit cannot change the programme silently", async () => {
    // The defect in one assertion: before this, the only writer of
    // deal_offer_events returned without writing unless an Application had
    // recommended that exact offer, so this edit produced nothing.
    const { dealId } = await seedProspect(10, {
      offerId: GYU,
      surname: "Silent",
    });
    expect(await offerEventsOf(dealId)).toHaveLength(0);

    ok(
      "the move",
      await db().from("deals").update({ offer_id: LE }).eq("id", dealId),
    );
    const events = await offerEventsOf(dealId);
    expect(events, "no offer change is silent any more").toHaveLength(1);
    expect(events[0].from_offer_id).toBe(GYU);
    expect(events[0].to_offer_id).toBe(LE);

    // Idempotent: re-saving the same offer adds nothing.
    ok(
      "a no-op save",
      await db().from("deals").update({ offer_id: LE }).eq("id", dealId),
    );
    expect(await offerEventsOf(dealId)).toHaveLength(1);
  });

  test("R-H. Growing Yourself Up moved to The Living Example still works", async () => {
    await seedRound(97012, { start: "2027-06-07" });
    const { dealId } = await seedProspect(11, { surname: "Jenna" });
    ok("the sale", await win(dealId));
    const before = await enrollmentsOf(dealId);
    expect(before).toHaveLength(1);

    // The enrolled path, which this slice does not change.
    //
    // Deliberately NOT asserting that the offer field refuses here: that
    // guard is scoped to current_user in ('anon','authenticated') -- it
    // protects the browser -- and this suite writes as the service role, so
    // the refusal is proven with a signed-in user in
    // e2e/programmeTransfer.spec.ts instead. Attempting it here just moved
    // the Deal and proved nothing.
    //
    // The new cohort rule is deliberately NOT role-scoped, which is why
    // R-C and R-D above refuse under this same service role: the paths that
    // won Brea cohortless were service paths, not a browser.
    const { data: moved } = await db().rpc(
      "transfer_enrolled_opportunity_offer",
      {
        p_opportunity_id: dealId,
        p_to_offer_id: LE,
        p_note: "Moved for the regression.",
      },
    );
    expect((moved as { status: string }).status).toBe("transferred");

    const deal = await dealRow(dealId);
    expect(deal.offer_id).toBe(LE);
    // Still exactly one Enrollment, and still exactly one offer event.
    expect(await enrollmentsOf(dealId)).toHaveLength(1);
    expect(await offerEventsOf(dealId)).toHaveLength(1);
  });
});

test.describe("Client -> Edit -> Cohort: assign_client_cohort()", () => {
  const assign = async (dealId: number, cohortId: number | null) => {
    const { data, error } = await db().rpc("assign_client_cohort", {
      p_opportunity_id: dealId,
      p_cohort_id: cohortId,
    });
    ok("assign_client_cohort", { error });
    return data as Record<string, unknown>;
  };

  /**
   * Brea's exact shape, made the way it really arose: a historical import
   * writes a Won Deal with no round in migration mode, which neither
   * derives nor seeds anything, then the Enrollment and its checklist as the
   * live path had already created them.
   */
  const seedBreaShape = async (n: number, roundId: number) => {
    const { contactId, dealId } = await seedProspect(n, {
      surname: "Breashape",
    });
    await seedApplication(dealId, contactId, { cohortId: roundId });
    const out = execFileSync(
      "docker",
      [
        "exec",
        "-i",
        "supabase_db_atomic-crm-e2e",
        "psql",
        "-v",
        "ON_ERROR_STOP=1",
        "-q",
        "-t",
        "-A",
        "-U",
        "postgres",
        "-d",
        "postgres",
      ],
      {
        encoding: "utf8",
        input: `
          set app.migration_mode = 'true';
          update deals set stage = 'won', owner_decision = 'would_work_with',
                 prospect_decision = 'yes' where id = ${dealId};
          insert into enrollments (opportunity_id, status, onboarding_tracking)
          values (${dealId}, 'onboarding', 'tracked') returning id;
        `,
      },
    ).trim();
    const enrollmentId = Number(out.split("\n").pop());
    // The checklist the live path seeds, so "no duplicate onboarding" means
    // something.
    execFileSync(
      "docker",
      [
        "exec",
        "-i",
        "supabase_db_atomic-crm-e2e",
        "psql",
        "-v",
        "ON_ERROR_STOP=1",
        "-q",
        "-U",
        "postgres",
        "-d",
        "postgres",
      ],
      {
        encoding: "utf8",
        input: `select public.seed_enrollment_onboarding(${enrollmentId});`,
      },
    );
    return { contactId, dealId, enrollmentId };
  };

  const itemCount = async (enrollmentId: number) =>
    (
      await db()
        .from("enrollment_onboarding_items")
        .select("id", { count: "exact", head: true })
        .eq("enrollment_id", enrollmentId)
    ).count ?? 0;

  test("R-I/M/P/Q/R/S. Brea's shape: same Deal, same Enrollment, the round's dates, nothing duplicated, no money", async () => {
    await seedRound(97030, { start: "2027-01-19" });
    const s = await seedBreaShape(30, 97030);
    expect((await dealRow(s.dealId)).cohort_id).toBeNull();
    const itemsBefore = await itemCount(s.enrollmentId);
    expect(itemsBefore).toBeGreaterThan(0);

    const result = await assign(s.dealId, 97030);
    expect(result.status, JSON.stringify(result)).toBe("assigned");

    const deal = await dealRow(s.dealId);
    expect(deal).toMatchObject({
      offer_id: GYU,
      cohort_id: 97030,
      stage: "won",
    });
    const enrollments = await enrollmentsOf(s.dealId);
    expect(enrollments).toHaveLength(1);
    expect(enrollments[0]).toMatchObject({
      id: s.enrollmentId,
      start_date: "2027-01-19",
      start_date_source: "owner",
      // The end is a decision, never arithmetic: untouched.
      end_date: null,
    });
    expect(await itemCount(s.enrollmentId)).toBe(itemsBefore);
    const money = await moneyOf(s.dealId);
    expect(money.payments).toBe(0);
    expect(money.plans).toBe(0);
    expect(money.selected_payment_total).toBeNull();

    // I: the same round again is an answer, not a second write.
    const again = await assign(s.dealId, 97030);
    expect(again.status).toBe("no-change");
    expect(await enrollmentsOf(s.dealId)).toEqual(enrollments);
  });

  test("R-T. a round of another programme, or none, is refused and writes nothing", async () => {
    await seedRound(97031, { start: "2027-01-19" });
    const s = await seedBreaShape(31, 97031);
    // A REAL round that belongs to another programme. The table allows one,
    // so the command has to be the thing that refuses it.
    await db().from("cohorts").delete().eq("id", 97032);
    roundsCreated.push(97032);
    ok(
      "a round of another programme",
      await db().from("cohorts").insert({
        id: 97032,
        offer_id: LE,
        name: "Round 97032",
        status: "draft",
        program_start_at: "2027-01-19",
        program_end_at: "2027-03-09",
      }),
    );
    const wrong = await assign(s.dealId, 97032);
    expect(wrong.status).toBe("cohort-invalid");
    expect(String(wrong.reason)).toContain("not part of");
    // ...and a round that does not exist at all.
    expect((await assign(s.dealId, 123456)).status).toBe("cohort-invalid");
    expect((await assign(s.dealId, null)).status).toBe("cohort-required");
    expect((await dealRow(s.dealId)).cohort_id).toBeNull();

    // F/K: an individual programme has no rounds to be placed in.
    const le = await seedProspect(32, { offerId: LE, surname: "Individual" });
    expect((await assign(le.dealId, 97031)).status).toBe("not-group");
  });

  test("R-U. a round already under way, or a Stripe schedule in another month, refuses", async () => {
    await seedRound(97033, { start: "2027-01-19" });
    await seedRound(97034, { start: "2027-06-01" });
    const s = await seedBreaShape(33, 97033);
    ok("placed", { error: null });
    expect((await assign(s.dealId, 97033)).status).toBe("assigned");

    // A live Stripe schedule that starts in January. Moving to a June round
    // would re-anchor money that is already arranged.
    ok(
      "a schedule anchored in January",
      await db()
        .from("deal_stripe_plan_objects")
        .insert({
          deal_id: s.dealId,
          object_type: "schedule",
          stripe_object_id: `sub_sched_test_${s.dealId}`,
          status: "not_started",
          is_current: true,
          link_source: "reconciliation",
          started_at: "2027-01-01T00:00:00Z",
        }),
    );
    const moved = await assign(s.dealId, 97034);
    expect(moved.status).toBe("payment-schedule-anchored");
    expect((await dealRow(s.dealId)).cohort_id).toBe(97033);

    // ...but a round in the SAME month as the schedule is consistent: Brea.
    await seedRound(97035, { start: "2027-01-26" });
    expect((await assign(s.dealId, 97035)).status).toBe("assigned");

    // A round that has already begun is never a destination.
    await seedRound(97036, { start: "2026-01-05" });
    expect((await assign(s.dealId, 97036)).status).toBe("cohort-started");

    // And a balance payment already collected freezes the start month.
    ok(
      "a collected balance payment",
      await db().from("deal_payment_schedule_items").insert({
        deal_id: s.dealId,
        sequence: 2,
        amount: 700,
        status: "paid",
        paid_on: "2026-11-01",
        source: "owner_stated",
      }),
    );
    expect((await assign(s.dealId, 97033)).status).toBe(
      "balance-already-started",
    );
  });

  test("security: a signed-in user may place a client, anon may not, and the derivation is internal", async () => {
    const anon = createClient(
      SUPABASE_URL,
      process.env.VITE_SB_PUBLISHABLE_KEY!,
      {
        auth: { autoRefreshToken: false, persistSession: false },
      },
    );
    const { error: anonError } = await anon.rpc("assign_client_cohort", {
      p_opportunity_id: 1,
      p_cohort_id: 1,
    });
    expect(anonError).not.toBeNull();
    const { error: deriveError } = await anon.rpc("derive_group_cohort_id", {
      p_opportunity_id: 1,
      p_offer_id: GYU,
    });
    expect(
      deriveError,
      "a browser never reaches the derivation",
    ).not.toBeNull();
  });
});

test.describe("Client Edit hardening: one transaction, explicit intent, money, history", () => {
  const save = async (
    enrollmentId: number,
    cohortId: number | null,
    status = "onboarding",
    endDate: string | null = null,
  ) =>
    db().rpc("save_client_with_cohort", {
      p_enrollment_id: enrollmentId,
      p_cohort_id: cohortId,
      p_status: status,
      p_end_date: endDate,
    });

  const psqlRun = (sql: string) =>
    execFileSync(
      "docker",
      [
        "exec",
        "-i",
        "supabase_db_atomic-crm-e2e",
        "psql",
        "-v",
        "ON_ERROR_STOP=1",
        "-q",
        "-t",
        "-A",
        "-U",
        "postgres",
        "-d",
        "postgres",
      ],
      { encoding: "utf8", input: sql },
    ).trim();

  const seedCohortless = async (n: number, roundId: number) => {
    const { contactId, dealId } = await seedProspect(n, {
      surname: `Hard${n}`,
    });
    await seedApplication(dealId, contactId, { cohortId: roundId });
    const enrollmentId = Number(
      psqlRun(`
        set app.migration_mode = 'true';
        update deals set stage = 'won', owner_decision = 'would_work_with',
               prospect_decision = 'yes' where id = ${dealId};
        insert into enrollments (opportunity_id, status, onboarding_tracking)
        values (${dealId}, 'onboarding', 'tracked') returning id;
      `)
        .split("\n")
        .pop(),
    );
    psqlRun(`select public.seed_enrollment_onboarding(${enrollmentId});`);
    return { contactId, dealId, enrollmentId };
  };

  const cohortEvents = async (dealId: number) =>
    ((
      await db()
        .from("deal_cohort_events")
        .select(
          "from_cohort_id, to_cohort_id, from_start_date, to_start_date, source, occurred_at",
        )
        .eq("opportunity_id", dealId)
        .order("id")
    ).data ?? []) as Array<Record<string, unknown>>;

  const enrollmentRow = async (id: number) =>
    (
      await db()
        .from("enrollments")
        .select("status, start_date, start_date_source, end_date")
        .eq("id", id)
        .single()
    ).data!;

  test("A. an explicitly chosen round wins over the one the Application named", async () => {
    await seedRound(97050, { start: "2027-01-19" });
    await seedRound(97051, { start: "2027-06-01" });
    const s = await seedCohortless(50, 97050);
    const { data, error } = await save(s.enrollmentId, 97051);
    ok("save", { error });
    expect((data as { status: string }).status).toBe("saved");
    expect((await dealRow(s.dealId)).cohort_id).toBe(97051);
  });

  test("failure A: the round is valid but the Enrollment change is refused -- NOTHING is saved", async () => {
    await seedRound(97052, { start: "2027-01-19" });
    const s = await seedCohortless(52, 97052);
    // Activating with onboarding unfinished is refused by the lifecycle
    // trigger -- after the round would already have been placed.
    const { error } = await save(s.enrollmentId, 97052, "active");
    expect(error, "the save failed").not.toBeNull();
    expect(
      (await dealRow(s.dealId)).cohort_id,
      "the round rolled back",
    ).toBeNull();
    expect(await enrollmentRow(s.enrollmentId)).toMatchObject({
      status: "onboarding",
      start_date: null,
    });
    expect(
      await cohortEvents(s.dealId),
      "no history for a save that did not happen",
    ).toEqual([]);

    // failure D: retrying with a valid change succeeds, once.
    const retry = await save(s.enrollmentId, 97052, "onboarding");
    ok("retry", retry);
    expect((retry.data as { status: string }).status).toBe("saved");
    expect(await cohortEvents(s.dealId)).toHaveLength(1);
  });

  test("failure B: a refused round saves none of the other fields", async () => {
    await seedRound(97053, { start: "2027-01-19" });
    const s = await seedCohortless(53, 97053);
    const { data, error } = await save(
      s.enrollmentId,
      123456,
      "onboarding",
      "2027-05-01",
    );
    ok("the call", { error });
    expect((data as { status: string }).status).toBe("cohort-invalid");
    expect(await enrollmentRow(s.enrollmentId)).toMatchObject({
      end_date: null,
      start_date: null,
    });
  });

  test("failure C: a lost response retried writes the round once and no second history row", async () => {
    await seedRound(97054, { start: "2027-01-19" });
    const s = await seedCohortless(54, 97054);
    ok("first", await save(s.enrollmentId, 97054));
    const second = await save(s.enrollmentId, 97054);
    ok("retry", second);
    expect(second.data).toMatchObject({
      status: "saved",
      cohort_status: "no-change",
    });
    const events = await cohortEvents(s.dealId);
    expect(events).toHaveLength(1);
    // 5. the history says what changed, from what, and when.
    expect(events[0]).toMatchObject({
      from_cohort_id: null,
      to_cohort_id: 97054,
      from_start_date: null,
      to_start_date: "2027-01-19",
      source: "client_edit",
    });
    expect(events[0].occurred_at).toBeTruthy();
    // 6. and the recorded end date was not invented.
    expect((await enrollmentRow(s.enrollmentId)).end_date).toBeNull();
  });

  test("Brea's production shape: paid $400 deposit, January Stripe schedule -- nothing about money moves", async () => {
    await seedRound(97055, { start: "2027-01-19" });
    const s = await seedCohortless(55, 97055);
    // Her real terms and money (Opportunity 210, 2026-11-23).
    psqlRun(`
      set app.migration_mode = 'true';
      update deals set selected_payment_total = 1400,
             selected_installment_count = 2, selected_installment_amount = 700,
             selected_payment_total_source = 'owner_confirmed',
             stripe_subscription_schedule_id = 'sub_sched_brea_${s.dealId}'
       where id = ${s.dealId};
      insert into deal_payment_schedule_items
        (deal_id, sequence, amount, status, paid_on, source, stripe_payment_intent_id)
      values (${s.dealId}, 1, 400, 'paid', '2026-10-22', 'stripe', 'pi_brea_${s.dealId}');
      insert into deal_stripe_plan_objects
        (deal_id, object_type, stripe_object_id, status, is_current, link_source, started_at)
      values (${s.dealId}, 'schedule', 'sub_sched_brea_${s.dealId}', 'not_started', true,
              'reconciliation', '2027-01-01T00:00:00Z');
    `);
    const money = async () => ({
      items: (
        await db()
          .from("deal_payment_schedule_items")
          .select("*")
          .eq("deal_id", s.dealId)
          .order("id")
      ).data,
      plans: (
        await db()
          .from("deal_stripe_plan_objects")
          .select("*")
          .eq("deal_id", s.dealId)
          .order("id")
      ).data,
      deal: (
        await db()
          .from("deals")
          .select(
            "selected_payment_total, selected_installment_count, selected_installment_amount, selected_deposit_amount, stripe_subscription_schedule_id, payment_review_code, payment_setup_confirmed_at",
          )
          .eq("id", s.dealId)
          .single()
      ).data,
    });
    const before = await money();

    const { data, error } = await save(s.enrollmentId, 97055);
    ok("save", { error });
    expect((data as { status: string }).status, JSON.stringify(data)).toBe(
      "saved",
    );
    expect((await enrollmentRow(s.enrollmentId)).start_date).toBe("2027-01-19");

    // The executor's own decision for her, the one the dialog's follow-up
    // asks the Edge Function for: not "ready", so Stripe is never called.
    const plan = await db().rpc("plan_balance_schedule", {
      p_opportunity_id: s.dealId,
    });
    ok("plan", plan);
    expect((plan.data as { status: string }).status).toBe("no-deposit-plan");
    // The hourly sweep would not pick her up...
    const awaiting = await db().rpc("deals_awaiting_balance_schedule");
    ok("sweep list", awaiting);
    expect((awaiting.data as number[]).map(Number)).not.toContain(s.dealId);
    // ...and payment health raises nothing about her.
    ok(
      "health",
      await db().rpc("reconcile_payment_health_tasks", {
        p_opportunity_id: s.dealId,
      }),
    );
    const { count: tasks } = await db()
      .from("tasks")
      .select("id", { count: "exact", head: true })
      .eq("opportunity_id", s.dealId)
      .eq("type", "check_payment")
      .is("done_date", null);
    expect(tasks).toBe(0);

    // Money, byte for byte, as it was.
    expect(await money()).toEqual(before);
  });

  test("the historical-import exception cannot be switched on from a browser", async () => {
    const anon = createClient(
      SUPABASE_URL,
      process.env.VITE_SB_PUBLISHABLE_KEY!,
      {
        auth: { autoRefreshToken: false, persistSession: false },
      },
    );
    const { error } = await anon.rpc("set_historical_migration_mode", {
      enable: true,
    });
    expect(error).not.toBeNull();
  });
});

test.describe("R-J/R-K. what programme management actually shows", () => {
  const PASSWORD = "cohort-read-model-1";

  const signIn = async (page: Page) => {
    const email = `cohort-${Date.now()}@example.com`;
    const { error } = await db().auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
    });
    if (error) throw new Error(error.message);
    await page.goto("/");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Business at a Glance")).toBeVisible();
  };

  test("a client in a round is listed under it; the same client without one is not", async ({
    page,
  }) => {
    await seedRound(97020, { start: "2027-01-19" });
    await db()
      .from("cohorts")
      .update({ name: "Growing Yourself Up — Readmodel Round" })
      .eq("id", 97020);
    const { dealId } = await seedProspect(20, { surname: "Listed" });
    ok("the sale", await win(dealId));
    expect((await dealRow(dealId)).cohort_id).toBe(97020);

    await signIn(page);
    await page.evaluate(() => {
      window.location.hash = "#/enrollments";
    });

    // R-J: she is under her round, by name, and there is no orphan section.
    await expect(page.getByText("Readmodel Round").first()).toBeVisible();
    await expect(page.getByText("Round Listed")).toBeVisible();
    await expect(page.getByText("No cohort assigned")).toHaveCount(0);

    // R-K: and the round is genuinely what places her. Brea's exact state,
    // reproduced in the browser: the round removed, nothing else changed.
    ok(
      "remove the round",
      await db().from("deals").update({ cohort_id: null }).eq("id", dealId),
    );
    await page.reload();
    await page.evaluate(() => {
      window.location.hash = "#/enrollments";
    });

    await expect(page.getByText("No cohort assigned")).toBeVisible();
    await expect(page.getByText("Readmodel Round")).toHaveCount(0);

    // Still a client, still Growing Yourself Up, still sold -- and filed
    // under nothing. That is what "she disappeared" looked like.
    await expect(page.getByText("Round Listed")).toBeVisible();
  });
});
