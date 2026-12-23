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

  describe("company logo", () => {
    const createProvider = () =>
      createDataProvider({
        db: { companies: [], contacts: [] } as unknown as Db,
        latency: 0,
        silent: true,
      });

    it("stores the cropped picture, not the original file", async () => {
      const dataProvider = createProvider();
      const cropped = "data:image/png;base64,Y3JvcHBlZA==";

      const { data: company } = await dataProvider.create("companies", {
        data: {
          name: "Acme",
          logo: {
            src: cropped,
            title: "logo.png",
            rawFile: new File(["original"], "logo.png", { type: "image/png" }),
          },
        },
      });

      expect(company.logo).toEqual({ src: cropped, title: "logo.png" });
    });

    it("keeps the logo when it is cropped again without picking a new file", async () => {
      const dataProvider = createProvider();
      const firstCrop = "data:image/png;base64,Zmlyc3Q=";
      const secondCrop = "data:image/png;base64,c2Vjb25k";
      const { data: company } = await dataProvider.create("companies", {
        data: { name: "Acme", logo: { src: firstCrop, title: "logo.png" } },
      });

      // The image editor sends an empty file named after the previous picture
      const { data: updated } = await dataProvider.update("companies", {
        id: company.id,
        data: {
          ...company,
          logo: {
            src: secondCrop,
            title: firstCrop,
            rawFile: new File([], firstCrop),
          },
        },
        previousData: company,
      });

      expect(updated.logo.src).toBe(secondCrop);
    });
  });

  describe("application logos", () => {
    it("stores the cropped pictures, not the original files", async () => {
      const dataProvider = createDataProvider({
        db: { configuration: [{ id: 1, config: {} }] } as unknown as Db,
        latency: 0,
        silent: true,
      });
      const lightCrop = "data:image/png;base64,bGlnaHQ=";
      const darkCrop = "data:image/png;base64,ZGFyaw==";

      const { data } = await dataProvider.update("configuration", {
        id: 1,
        data: {
          config: {
            lightModeLogo: {
              src: lightCrop,
              rawFile: new File(["original"], "logo.png", {
                type: "image/png",
              }),
            },
            // Cropped again without picking a new file
            darkModeLogo: { src: darkCrop, rawFile: new File([], "logo.png") },
          },
        },
        previousData: { id: 1 },
      });

      expect(data.config.lightModeLogo).toBe(lightCrop);
      expect(data.config.darkModeLogo).toBe(darkCrop);
    });
  });

  it("logs creations and deletions in the activity log", async () => {
    const dataProvider = createDataProvider({
      db: {
        companies: [{ id: 1, name: "Acme" }],
        contacts: [],
        contact_notes: [],
      } as unknown as Db,
      latency: 0,
      silent: true,
      authProvider: { getIdentity: async () => ({ id: 7 }) },
    });
    const getActivities = async () => {
      const { data } = await dataProvider.getList("activity_log", {
        filter: {},
        pagination: { page: 1, perPage: 10 },
        sort: { field: "id", order: "ASC" },
      });
      return data;
    };

    const { data: contact } = await dataProvider.create("contacts", {
      data: { first_name: "Ann", last_name: "Lee", company_id: 1 },
    });
    const { data: note } = await dataProvider.create("contact_notes", {
      data: { contact_id: contact.id, text: "Hello" },
    });

    expect(await getActivities()).toMatchObject([
      {
        type: "contact.created",
        sales_id: 7,
        contact_id: contact.id,
        contact_name: "Ann Lee",
        company_id: 1,
        company_name: "Acme",
      },
      {
        type: "contactNote.created",
        contact_note_id: note.id,
        contact_id: contact.id,
        contact_name: "Ann Lee",
        company_name: "Acme",
      },
    ]);

    await dataProvider.deleteMany("contacts", { ids: [contact.id] });

    // the deleted contact is not referenced anymore, only its name is left
    expect(await getActivities()).toMatchObject([
      { type: "contact.created", contact_id: null, contact_name: "Ann Lee" },
      {
        type: "contactNote.created",
        contact_id: null,
        contact_note_id: note.id,
      },
      {
        type: "contact.deleted",
        contact_id: null,
        contact_name: "Ann Lee",
        company_id: 1,
      },
    ]);
  });

  it("logs a deal note with its deal and company, and the merge of a contact", async () => {
    const dataProvider = createDataProvider({
      db: {
        companies: [{ id: 1, name: "Acme" }],
        contacts: [
          { id: 1, first_name: "Ann", company_id: 1, tags: [] },
          { id: 2, first_name: "Bob", company_id: 1, tags: [] },
        ],
        contact_notes: [],
        tasks: [],
        deals: [{ id: 1, name: "Big deal", company_id: 1 }],
        deal_notes: [],
        activity_log: [{ id: 0, type: "contact.created", contact_id: 1 }],
      } as unknown as Db,
      latency: 0,
      silent: true,
    });

    const { data: note } = await dataProvider.create("deal_notes", {
      data: { deal_id: 1, text: "Hello" },
    });
    await dataProvider.delete("deal_notes", { id: note.id });
    await dataProvider.mergeContacts(1, 2);

    const { data: activities } = await dataProvider.getList("activity_log", {
      filter: {},
      pagination: { page: 1, perPage: 10 },
      sort: { field: "id", order: "ASC" },
    });
    expect(activities).toMatchObject([
      { type: "contact.created", contact_id: null },
      {
        type: "dealNote.created",
        deal_note_id: null,
        deal_id: 1,
        deal_name: "Big deal",
        company_id: 1,
        company_name: "Acme",
      },
      { type: "dealNote.deleted", deal_note_id: null, deal_name: "Big deal" },
      { type: "contact.deleted", contact_id: null, contact_name: "Ann" },
    ]);
  });

  it("generates an activity log sorted by date", async () => {
    const { default: generateData } = await import("./dataGenerator");
    const {
      activity_log,
      companies,
      contacts,
      contact_notes,
      deals,
      deal_notes,
    } = generateData();

    expect(activity_log).toHaveLength(
      companies.length +
        contacts.length +
        contact_notes.length +
        deals.length +
        deal_notes.length,
    );
    expect(activity_log.map((activity) => activity.id)).toEqual(
      activity_log.map((_, index) => index),
    );
    expect(activity_log.map((activity) => activity.date)).toEqual(
      activity_log.map((activity) => activity.date).sort(),
    );
  });
});
