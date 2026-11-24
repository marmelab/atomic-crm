import { execFileSync } from "node:child_process";

import { createClient } from "@supabase/supabase-js";
import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";

// CLIENT -> EDIT -> COHORT, IN A REAL BROWSER AGAINST BUILT CSS AND REAL
// POSTGRES.
//
// Brea Burkard was won into Growing Yourself Up with no round, so she was
// missing from January 2027 and filed under "No cohort assigned", with no
// start date. The repair Leif makes is the ordinary one: open her Client
// page, Edit, choose the round, Save.
//
//   J  a group client's Edit shows Cohort
//   K  an individual client's Edit does not
//   L  no round reads "No cohort assigned"
//   M  choosing a round persists through assign_client_cohort()
//   N  the Client page shows the round and its dates at once
//   O  the Clients list files her under the round at once
//   P  the start date is the round's
//   Q/R  one Enrollment, one checklist
//   S  no money comes into existence
//   T  a refusal is said in a sentence and nothing changes

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? "http://127.0.0.1:54341";
const PASSWORD = "client-edit-cohort-1";
const LE = 1;
const GYU = 2;
const BASE = 996000;
const ROUND = 97100;
const ROUND_NAME = "Growing Yourself Up — Editround January";

const db = () =>
  createClient(SUPABASE_URL, process.env.SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

const psql = (sql: string) =>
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

const must = <T>(
  step: string,
  r: { data: T; error: { message: string } | null },
) => {
  if (r.error) throw new Error(`${step}: ${r.error.message}`);
  return r.data;
};

const seedRound = async () => {
  const client = db();
  await client.from("cohorts").delete().eq("id", ROUND);
  must(
    "round",
    await client.from("cohorts").insert({
      id: ROUND,
      offer_id: GYU,
      name: ROUND_NAME,
      // Closed to applications, so it changes no other spec's derivation.
      status: "applications_closed",
      program_start_at: "2027-01-19",
      program_end_at: "2027-03-09",
    }),
  );
};

/** Brea's shape: won into GYU with no round, an Enrollment and its checklist. */
const seedBreaShape = async (n: number, lastName: string) => {
  const contactId = BASE + n;
  const dealId = Number(
    psql(`
      set app.migration_mode = 'true';
      insert into contacts (id, first_name, last_name, email_jsonb)
      values (${contactId}, 'Cohort', '${lastName}',
              '[{"email":"cohort${n}@client.test","type":"Work"}]');
      insert into deals (contact_id, offer_id, cohort_id, stage, entry_path,
                         description, owner_decision, prospect_decision)
      values (${contactId}, ${GYU}, null, 'won', 'other', '',
              'would_work_with', 'yes')
      returning id;
    `)
      .split("\n")
      .pop(),
  );
  const enrollmentId = Number(
    psql(`
      insert into enrollments (opportunity_id, status, onboarding_tracking)
      values (${dealId}, 'onboarding', 'tracked') returning id;
    `)
      .split("\n")
      .pop(),
  );
  psql(`select public.seed_enrollment_onboarding(${enrollmentId});`);
  return { contactId, dealId, enrollmentId, name: `Cohort ${lastName}` };
};

/** An individual-programme client, sold the ordinary way. */
const seedLeClient = async (n: number, lastName: string) => {
  const client = db();
  const contactId = BASE + n;
  must(
    "contact",
    await client.from("contacts").insert({
      id: contactId,
      first_name: "Cohort",
      last_name: lastName,
      email_jsonb: [{ email: `cohort${n}@client.test`, type: "Work" }],
    }),
  );
  const deal = must(
    "deal",
    await client
      .from("deals")
      .insert({
        contact_id: contactId,
        offer_id: LE,
        stage: "won",
        entry_path: "other",
        description: "",
        owner_decision: "would_work_with",
        prospect_decision: "yes",
      })
      .select("id")
      .single(),
  ) as { id: number };
  const enrollment = must(
    "enrollment",
    await client
      .from("enrollments")
      .select("id")
      .eq("opportunity_id", deal.id)
      .single(),
  ) as { id: number };
  return { dealId: deal.id, enrollmentId: enrollment.id };
};

const signIn = async (page: Page) => {
  const email = `cohort-edit-${Date.now()}@example.com`;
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

const openClient = async (page: Page, enrollmentId: number) => {
  await page.evaluate((id) => {
    window.location.hash = `#/enrollments/${id}/show`;
  }, enrollmentId);
  await expect(page.getByRole("button", { name: "Edit" })).toBeVisible();
};

const editDialog = (page: Page) =>
  page.getByRole("dialog", { name: "Edit client" });

test.describe("Client -> Edit -> Cohort", () => {
  test.beforeEach(async () => {
    await seedRound();
  });

  test("J/L/M/N/O/P/Q/R/S. Brea's repair, the way Leif makes it", async ({
    page,
  }) => {
    const s = await seedBreaShape(1, "Breashape");
    const { count: itemsBefore } = await db()
      .from("enrollment_onboarding_items")
      .select("id", { count: "exact", head: true })
      .eq("enrollment_id", s.enrollmentId);

    await signIn(page);
    await openClient(page, s.enrollmentId);
    await expect(page.getByText("Start date not set")).toBeVisible();

    await page.getByRole("button", { name: "Edit" }).click();
    const dialog = editDialog(page);
    // J, L: the field is there, and says truthfully there is no round.
    const cohort = dialog.getByRole("combobox", { name: "Cohort" });
    await expect(cohort).toBeVisible();
    await expect(cohort).toContainText("No cohort assigned");

    // M: choose January, Save.
    await cohort.click();
    await page.getByRole("option", { name: ROUND_NAME }).click();
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);

    // N, P: the Client page says the round and its dates at once.
    await expect(
      page.getByText(`Growing Yourself Up — ${ROUND_NAME}`),
    ).toBeVisible();
    await expect(page.getByText("Start date not set")).toHaveCount(0);
    await expect(page.getByText(/2027/).first()).toBeVisible();

    // The database agrees: same Deal, same Enrollment, the round's dates.
    const deal = must(
      "deal",
      await db()
        .from("deals")
        .select("cohort_id, offer_id, stage")
        .eq("id", s.dealId)
        .single(),
    );
    expect(deal).toEqual({ cohort_id: ROUND, offer_id: GYU, stage: "won" });
    const enrollments = must(
      "enrollments",
      await db()
        .from("enrollments")
        .select("id, start_date, end_date, start_date_source")
        .eq("opportunity_id", s.dealId),
    );
    expect(enrollments).toEqual([
      {
        id: s.enrollmentId,
        start_date: "2027-01-19",
        // The end is a decision, never arithmetic: untouched.
        end_date: null,
        start_date_source: "owner",
      },
    ]);
    // R: the checklist is the one she had.
    const { count: itemsAfter } = await db()
      .from("enrollment_onboarding_items")
      .select("id", { count: "exact", head: true })
      .eq("enrollment_id", s.enrollmentId);
    expect(itemsAfter).toBe(itemsBefore);
    // S: no money.
    const { count: payments } = await db()
      .from("deal_payment_schedule_items")
      .select("id", { count: "exact", head: true })
      .eq("deal_id", s.dealId);
    const { count: plans } = await db()
      .from("deal_stripe_plan_objects")
      .select("id", { count: "exact", head: true })
      .eq("deal_id", s.dealId);
    expect(payments).toBe(0);
    expect(plans).toBe(0);

    // O: the Clients list files her under the round, not under nothing.
    await page.evaluate(() => {
      window.location.hash = "#/enrollments";
    });
    await expect(page.getByText(s.name)).toHaveCount(1);
    // Matched on the distinctive part: the list may file rounds under their
    // programme rather than repeat its name on every heading.
    await expect(page.getByText("Editround January").first()).toBeVisible();
    await expect(page.getByText("No cohort assigned")).toHaveCount(0);

    // And all of it survives a hard refresh.
    await openClient(page, s.enrollmentId);
    await page.reload();
    await expect(
      page.getByText(`Growing Yourself Up — ${ROUND_NAME}`),
    ).toBeVisible();
  });

  test("K. an individual client's Edit has no Cohort", async ({ page }) => {
    const le = await seedLeClient(2, "Individual");
    await signIn(page);
    await openClient(page, le.enrollmentId);
    await page.getByRole("button", { name: "Edit" }).click();
    const dialog = editDialog(page);
    await expect(
      dialog.getByRole("combobox", { name: /status/i }),
    ).toBeVisible();
    await expect(dialog.getByRole("combobox", { name: "Cohort" })).toHaveCount(
      0,
    );
  });

  test("T. a refusal is said in a sentence, the dialog stays, and nothing changes", async ({
    page,
  }) => {
    const s = await seedBreaShape(3, "Refused");
    // A Stripe schedule anchored in June: January would re-anchor it.
    must(
      "schedule",
      await db()
        .from("deal_stripe_plan_objects")
        .insert({
          deal_id: s.dealId,
          object_type: "schedule",
          stripe_object_id: `sub_sched_edit_${s.dealId}`,
          status: "not_started",
          is_current: true,
          link_source: "reconciliation",
          started_at: "2027-06-01T00:00:00Z",
        }),
    );
    await signIn(page);
    await openClient(page, s.enrollmentId);
    await page.getByRole("button", { name: "Edit" }).click();
    const dialog = editDialog(page);
    await dialog.getByRole("combobox", { name: "Cohort" }).click();
    await page.getByRole("option", { name: ROUND_NAME }).click();
    await dialog.getByRole("button", { name: "Save" }).click();

    await expect(
      page.getByText("Their payment schedule in Stripe starts in", {
        exact: false,
      }),
    ).toBeVisible();
    await expect(dialog).toBeVisible();
    const deal = must(
      "deal",
      await db().from("deals").select("cohort_id").eq("id", s.dealId).single(),
    );
    expect(deal).toEqual({ cohort_id: null });
  });
});
