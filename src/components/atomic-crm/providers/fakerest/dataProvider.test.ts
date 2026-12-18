import { describe, expect, it } from "vitest";

import type { Db } from "./dataGenerator/types";
import { createDataProvider } from "./dataProvider";

const remainingIds = async (
  dataProvider: ReturnType<typeof createDataProvider>,
  resource: string,
) =>
  (
    await dataProvider.getList(resource, {
      pagination: { page: 1, perPage: 100 },
      sort: { field: "id", order: "ASC" },
      filter: {},
    })
  ).data.map((record) => record.id);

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

  it("deletes the contacts, deals, notes and tasks of a deleted company, like the database cascades", async () => {
    const dataProvider = createDataProvider({
      db: {
        companies: [
          { id: 1, name: "Acme" },
          { id: 2, name: "Globex" },
        ],
        contacts: [
          { id: 1, first_name: "Ann", company_id: 1 },
          { id: 2, first_name: "Bob", company_id: 2 },
        ],
        contact_notes: [
          { id: 1, contact_id: 1, text: "Ann's note" },
          { id: 2, contact_id: 2, text: "Bob's note" },
        ],
        tasks: [
          { id: 1, contact_id: 1, text: "Call Ann" },
          { id: 2, contact_id: 2, text: "Call Bob" },
        ],
        deals: [
          { id: 1, name: "Acme deal", company_id: 1, contact_ids: [1] },
          { id: 2, name: "Globex deal", company_id: 2, contact_ids: [2] },
        ],
        deal_notes: [
          { id: 1, deal_id: 1, text: "Acme deal note" },
          { id: 2, deal_id: 2, text: "Globex deal note" },
        ],
      } as unknown as Db,
      latency: 0,
      silent: true,
    });

    await dataProvider.delete("companies", { id: 1 });

    expect(await remainingIds(dataProvider, "companies")).toEqual([2]);
    expect(await remainingIds(dataProvider, "contacts")).toEqual([2]);
    expect(await remainingIds(dataProvider, "contact_notes")).toEqual([2]);
    expect(await remainingIds(dataProvider, "tasks")).toEqual([2]);
    expect(await remainingIds(dataProvider, "deals")).toEqual([2]);
    expect(await remainingIds(dataProvider, "deal_notes")).toEqual([2]);
  });

  it("deletes the notes and tasks of contacts deleted in bulk, like the database cascades", async () => {
    const dataProvider = createDataProvider({
      db: {
        contacts: [
          { id: 1, first_name: "Ann" },
          { id: 2, first_name: "Bob" },
          { id: 3, first_name: "Cid" },
        ],
        contact_notes: [
          { id: 1, contact_id: 1, text: "Ann's note" },
          { id: 2, contact_id: 2, text: "Bob's note" },
          { id: 3, contact_id: 3, text: "Cid's note" },
        ],
        tasks: [
          { id: 1, contact_id: 1, text: "Call Ann" },
          { id: 2, contact_id: 2, text: "Call Bob" },
          { id: 3, contact_id: 3, text: "Call Cid" },
        ],
      } as unknown as Db,
      latency: 0,
      silent: true,
    });

    await dataProvider.deleteMany("contacts", { ids: [1, 2] });

    expect(await remainingIds(dataProvider, "contacts")).toEqual([3]);
    expect(await remainingIds(dataProvider, "contact_notes")).toEqual([3]);
    expect(await remainingIds(dataProvider, "tasks")).toEqual([3]);
  });

  it("deletes the notes of a deleted deal, like the database cascades", async () => {
    const dataProvider = createDataProvider({
      db: {
        deals: [
          { id: 1, name: "Acme deal", contact_ids: [] },
          { id: 2, name: "Globex deal", contact_ids: [] },
        ],
        deal_notes: [
          { id: 1, deal_id: 1, text: "Acme deal note" },
          { id: 2, deal_id: 2, text: "Globex deal note" },
        ],
      } as unknown as Db,
      latency: 0,
      silent: true,
    });

    await dataProvider.delete("deals", { id: 1 });

    expect(await remainingIds(dataProvider, "deals")).toEqual([2]);
    expect(await remainingIds(dataProvider, "deal_notes")).toEqual([2]);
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
        deal_notes: [],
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

  it("saves the cropped logo of a company, not the file before cropping", async () => {
    const dataProvider = createDataProvider({
      db: { companies: [] } as unknown as Db,
      latency: 0,
      silent: true,
    });
    const cropped = "data:image/png;base64,Y3JvcHBlZA==";
    const rawFile = new File(["original"], "acme.png", { type: "image/png" });

    const { data: company } = await dataProvider.create("companies", {
      data: {
        name: "Acme",
        logo: { src: cropped, title: "acme.png", rawFile },
      },
    });

    expect(company.logo).toEqual({ src: cropped, title: "acme.png" });
  });

  it("saves the cropped logo of the settings, not the file before cropping", async () => {
    const dataProvider = createDataProvider({
      db: { configuration: [{ id: 1, config: {} }] } as unknown as Db,
      latency: 0,
      silent: true,
    });
    const cropped = "data:image/png;base64,Y3JvcHBlZA==";
    const rawFile = new File(["original"], "logo.png", { type: "image/png" });

    await dataProvider.update("configuration", {
      id: 1,
      data: { config: { lightModeLogo: { src: cropped, rawFile } } },
      previousData: { id: 1, config: {} },
    });

    const config = await dataProvider.getConfiguration();
    expect(config.lightModeLogo).toBe(cropped);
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
});
