import { describe, expect, it } from "vitest";

import type { Db } from "./dataGenerator/types";
import { createDataProvider } from "./dataProvider";

describe("fakerest dataProvider", () => {
  it("removes a deleted tag from contacts without touching other fields", async () => {
    const lastSeen = "2020-01-01T00:00:00.000Z";
    const dataProvider = createDataProvider({
      db: {
        tags: [
          { id: 1, name: "vip", color: "#fff" },
          { id: 2, name: "lead", color: "#000" },
        ],
        contacts: [
          { id: 1, first_name: "Ann", tags: [1, 2], last_seen: lastSeen },
          { id: 2, first_name: "Bob", tags: [2], last_seen: lastSeen },
        ],
      } as unknown as Db,
      latency: 0,
      silent: true,
    });

    await dataProvider.delete("tags", { id: 1 });

    const { data: contacts } = await dataProvider.getMany("contacts", {
      ids: [1, 2],
    });
    expect(contacts.map((c) => c.tags)).toEqual([[2], [2]]);
    expect(contacts.map((c) => c.last_seen)).toEqual([lastSeen, lastSeen]);
  });

  it("moves the deals of a merged contact to the contact it was merged into", async () => {
    const dataProvider = createDataProvider({
      db: {
        contacts: [
          { id: 1, first_name: "Ann", last_seen: "2020-01-01" },
          { id: 2, first_name: "Annie", last_seen: "2020-01-01" },
        ],
        tasks: [],
        contact_notes: [],
        deals: [
          { id: 1, name: "Big deal", contact_ids: [2] },
          { id: 2, name: "Shared deal", contact_ids: [1, 2] },
        ],
      } as unknown as Db,
      latency: 0,
      silent: true,
    });

    await dataProvider.mergeContacts(2, 1);

    const { data: deals } = await dataProvider.getMany("deals", {
      ids: [1, 2],
    });
    expect(deals.map((deal) => deal.contact_ids)).toEqual([[1], [1]]);
  });

  it("creates and deletes a deal without a company, leaving the companies' deal counts as they were", async () => {
    const dataProvider = createDataProvider({
      db: {
        companies: [{ id: 1, name: "Acme", nb_deals: 1 }],
        deals: [{ id: 1, name: "Acme deal", company_id: 1, contact_ids: [] }],
      } as unknown as Db,
      latency: 0,
      silent: true,
    });

    const { data: deal } = await dataProvider.create("deals", {
      data: { name: "Solo deal", company_id: null, contact_ids: [] },
    });
    await dataProvider.delete("deals", { id: deal.id, previousData: deal });

    const { data: company } = await dataProvider.getOne("companies", {
      id: 1,
    });
    expect(company.nb_deals).toBe(1);
  });

  it("ignores unknown ids when getting many tags", async () => {
    const dataProvider = createDataProvider({
      db: { tags: [{ id: 2, name: "lead", color: "#000" }] } as unknown as Db,
      latency: 0,
      silent: true,
    });

    const { data: tags } = await dataProvider.getMany("tags", { ids: [1, 2] });

    expect(tags.map((tag) => tag.id)).toEqual([2]);
  });

  it("ignores unknown ids when getting many contacts", async () => {
    const dataProvider = createDataProvider({
      db: { contacts: [{ id: 2, first_name: "Ann" }] } as unknown as Db,
      latency: 0,
      silent: true,
    });

    const { data: contacts } = await dataProvider.getMany("contacts", {
      ids: [1, 2],
    });

    expect(contacts.map((contact) => contact.id)).toEqual([2]);
  });

  it("lists a task created in the app before older ones in the global search", async () => {
    const dataProvider = createDataProvider({
      db: {
        companies: [],
        contacts: [{ id: 1, first_name: "Ann", nb_tasks: 1 }],
        deals: [],
        contact_notes: [],
        deal_notes: [],
        tasks: [
          {
            id: 1,
            contact_id: 1,
            text: "Call back",
            created_at: "2020-01-01T00:00:00.000Z",
            done_date: null,
          },
        ],
      } as unknown as Db,
      latency: 0,
      silent: true,
    });

    await dataProvider.create("tasks", {
      data: { contact_id: 1, text: "Call again", done_date: null },
    });
    const results = await dataProvider.globalSearch("call", ["tasks"], 10);

    expect(results.map((result) => result.title)).toEqual([
      "Call again",
      "Call back",
    ]);
  });

  it("finds an old contact in the global search despite many newer notes mentioning them", async () => {
    const dataProvider = createDataProvider({
      db: {
        companies: [],
        contacts: [
          {
            id: 1,
            first_name: "Marc",
            last_name: "Durand",
            first_seen: "2021-03-01T00:00:00.000Z",
          },
        ],
        deals: [],
        tasks: [],
        contact_notes: Array.from({ length: 20 }, (_, index) => ({
          id: index + 1,
          contact_id: 1,
          text: `Called Marc about the renewal (${index})`,
          date: "2026-09-01T00:00:00.000Z",
          attachments: [],
        })),
        deal_notes: [],
      } as unknown as Db,
      latency: 0,
      silent: true,
    });

    const results = await dataProvider.globalSearch(
      "marc",
      ["contacts", "contact_notes"],
      10,
    );

    expect(
      results.filter((result) => result.resource === "contacts"),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.resource === "contact_notes"),
    ).toHaveLength(10);
  });

  it("lists contacts named like the query before contacts whose background mentions it", async () => {
    const dataProvider = createDataProvider({
      db: {
        companies: [],
        contacts: [
          {
            id: 1,
            first_name: "Alice",
            last_name: "Martin",
            background: "Introduced by John Doe",
            first_seen: "2025-01-01T00:00:00.000Z",
          },
          {
            id: 2,
            first_name: "John",
            last_name: "Doe",
            first_seen: "2020-01-01T00:00:00.000Z",
          },
        ],
        deals: [],
        tasks: [],
        contact_notes: [],
        deal_notes: [],
      } as unknown as Db,
      latency: 0,
      silent: true,
    });

    const results = await dataProvider.globalSearch(
      "john doe",
      ["contacts"],
      10,
    );

    expect(results.map((result) => result.title)).toEqual([
      "John Doe",
      "Alice Martin",
    ]);
  });

  it("finds a deal in the global search by any of its categories", async () => {
    const dataProvider = createDataProvider({
      db: {
        companies: [],
        contacts: [],
        deals: [
          {
            id: 1,
            name: "Acme rebrand",
            categories: ["copywriting", "design"],
            description: "New logo",
          },
          { id: 2, name: "Design review", description: "No categories" },
        ],
        tasks: [],
        contact_notes: [],
        deal_notes: [],
      } as unknown as Db,
      latency: 0,
      silent: true,
    });

    const copyResults = await dataProvider.globalSearch("copy", ["deals"], 10);
    const designResults = await dataProvider.globalSearch(
      "design",
      ["deals"],
      10,
    );

    expect(copyResults.map((result) => result.content)).toEqual([
      "copywriting · design · New logo",
    ]);
    expect(designResults.map((result) => result.title).sort()).toEqual([
      "Acme rebrand",
      "Design review",
    ]);
  });
});
