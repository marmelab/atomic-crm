import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { CoreAdminContext, memoryStore } from "ra-core";
import { MemoryRouter } from "react-router";

import { createDataProvider } from "../providers/fakerest/dataProvider";
import { createCrmDb } from "@/test/StoryWrapper";
import { PracticeSignupReviews } from "./PracticeSignupReviews";
import type { PracticeSignupReview } from "../types";

// A review nobody can see is the same as a signup silently dropped —
// worse, because the CRM believes it handled it. Storing these in a table
// was never the deliverable; being able to answer them is.

const PRACTICE_OFFER = 7;

const review = (over: Partial<PracticeSignupReview>): PracticeSignupReview =>
  ({
    id: 1,
    normalized_email: "ada@example.com",
    submitted_email: "Ada@Example.com",
    reason: "previously_removed",
    contact_id: 42,
    waitlist_entry_id: 9,
    created_at: "2026-12-22T18:00:00.000Z",
    resolved_at: null,
    resolution: null,
    ...over,
  }) as PracticeSignupReview;

const build = (reviews: PracticeSignupReview[]) => {
  // The fake database is typed to the CRM's own collections; this test
  // adds one the type does not know about yet.
  const db = createCrmDb({}) as unknown as Record<string, unknown>;
  db.practice_waitlist_signup_reviews = reviews;
  db.waitlist_entries = [];
  // The waitlist write path validates against the Offer, so the fake
  // database needs the one these places point at.
  db.offers = [
    {
      id: PRACTICE_OFFER,
      name: "The Practice",
      type: "membership",
      duration: "ongoing",
      current_price: 50,
      max_active_clients: null,
      is_active: true,
      created_at: "2026-12-22T00:00:00.000Z",
      updated_at: "2026-12-22T00:00:00.000Z",
    },
  ];
  db.contacts = [
    {
      id: 42,
      first_name: "Zz",
      last_name: "Removed",
      email_jsonb: [{ email: "ada@example.com", type: "Other" }],
      phone_jsonb: [],
      tags: [],
      sales_eligibility: "normal",
    },
  ];
  const dataProvider = createDataProvider({
    db: db as never,
    silent: true,
    latency: 0,
  });
  return {
    dataProvider,
    element: (
      <MemoryRouter>
        <CoreAdminContext dataProvider={dataProvider} store={memoryStore()}>
          <PracticeSignupReviews offerId={PRACTICE_OFFER} />
        </CoreAdminContext>
      </MemoryRouter>
    ),
  };
};

describe("signups the CRM would not act on", () => {
  it("shows nothing at all when none are waiting", async () => {
    // The section must not be furniture on a page that is usually calm.
    const { element } = build([]);

    const screen = await render(element);

    await expect
      .element(screen.getByText("Signups needing you"))
      .not.toBeInTheDocument();
  });

  it("names the person and says plainly why it stopped", async () => {
    const { element } = build([
      review({ id: 1, reason: "previously_removed" }),
      review({
        id: 2,
        reason: "ambiguous_identity",
        contact_id: null,
        submitted_email: "shared@example.com",
        normalized_email: "shared@example.com",
      }),
    ]);

    const screen = await render(element);

    await expect
      .element(screen.getByText("Signups needing you"))
      .toBeInTheDocument();
    // The address as the person typed it, not the normalized form.
    await expect
      .element(screen.getByText("Ada@Example.com"))
      .toBeInTheDocument();
    await expect
      .element(screen.getByText(/You removed them from this waitlist before/))
      .toBeInTheDocument();
    await expect
      .element(screen.getByText(/More than one contact has this address/))
      .toBeInTheDocument();
  });

  it("offers to add back only the one it knows who to add", async () => {
    // An ambiguous address has no Contact by definition, so there is
    // nobody to add and the CRM does not pretend otherwise.
    const { element } = build([
      review({
        id: 2,
        reason: "ambiguous_identity",
        contact_id: null,
      }),
    ]);

    const screen = await render(element);

    await expect
      .element(screen.getByRole("button", { name: "Add to waitlist" }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("link", { name: "Find them" }))
      .toBeInTheDocument();
  });

  it("adding them back creates one place and closes the review", async () => {
    const { element, dataProvider } = build([
      review({ id: 1, reason: "previously_removed", contact_id: 42 }),
    ]);

    const screen = await render(element);
    await screen.getByRole("button", { name: "Add to waitlist" }).click();

    // The place exists, against the right person and the right offering.
    await expect
      .poll(async () => {
        const { data } = await dataProvider.getList("waitlist_entries", {
          filter: {},
          pagination: { page: 1, perPage: 10 },
          sort: { field: "id", order: "ASC" },
        });
        return data;
      })
      .toHaveLength(1);

    const { data: entries } = await dataProvider.getList("waitlist_entries", {
      filter: {},
      pagination: { page: 1, perPage: 10 },
      sort: { field: "id", order: "ASC" },
    });
    expect(entries[0]).toMatchObject({
      contact_id: 42,
      offer_id: PRACTICE_OFFER,
      status: "waiting",
    });

    // And the question stops being asked.
    const { data: open } = await dataProvider.getList(
      "practice_waitlist_signup_reviews",
      {
        filter: {},
        pagination: { page: 1, perPage: 10 },
        sort: { field: "id", order: "ASC" },
      },
    );
    expect(open[0].resolved_at).toBeTruthy();
    expect(open[0].resolution).toBe("added");
  });

  it("leaving them removed closes the review and adds nobody", async () => {
    // The removal was a decision. Saying so must not quietly undo it.
    const { element, dataProvider } = build([
      review({ id: 1, reason: "previously_removed", contact_id: 42 }),
    ]);

    const screen = await render(element);
    await screen.getByRole("button", { name: "Leave removed" }).click();

    await expect
      .poll(async () => {
        const { data } = await dataProvider.getList(
          "practice_waitlist_signup_reviews",
          {
            filter: {},
            pagination: { page: 1, perPage: 10 },
            sort: { field: "id", order: "ASC" },
          },
        );
        return data[0].resolved_at;
      })
      .toBeTruthy();

    const { data: entries } = await dataProvider.getList("waitlist_entries", {
      filter: {},
      pagination: { page: 1, perPage: 10 },
      sort: { field: "id", order: "ASC" },
    });
    expect(entries).toHaveLength(0);
  });
});
