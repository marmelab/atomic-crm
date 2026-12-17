import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DataProvider } from "ra-core";

import { createFakeSheetsClient, FAKE_ME } from "@/test/fakeSheetsClient";
import {
  createSheetsDataProvider,
  type SheetsDataProvider,
} from "./dataProvider";
import { MAX_CELL_LENGTH } from "./serialization";
import { GoogleApiError } from "./sheetsClient";
import {
  createSpreadsheet,
  openSpreadsheet,
  readSpreadsheet,
  type Snapshot,
} from "./spreadsheet";
import { readTeam } from "./team";
import { createWriteQueue } from "./writeQueue";

const INVITATION_LINK = "https://crm.example.com/?sheet=spreadsheet-1";

/** The owner and Bob, a teammate */
const TEAM_WITH_BOB = [
  {
    id: FAKE_ME.permissionId,
    type: "user",
    role: "owner",
    displayName: "Jane Doe",
  },
  {
    id: "bob",
    type: "user",
    role: "writer",
    displayName: "Bob Smith",
    emailAddress: "bob@acme.com",
  },
] as const;

const BOB = {
  email: "bob@acme.com",
  first_name: "Bob",
  last_name: "Smith",
  administrator: false,
  disabled: false,
};

/** movedSpreadsheet: the owner moved the spreadsheet out of the CRM folder */
const setup = async ({ me = FAKE_ME, movedSpreadsheet = false } = {}) => {
  const fake = createFakeSheetsClient({ me });
  const { spreadsheetId, folderId } = await createSpreadsheet(
    fake.client,
    "Acme",
  );
  let snapshot: Snapshot = await openSpreadsheet(fake.client, spreadsheetId);
  const readCrmTeam = () => readTeam(fake.client, spreadsheetId, me);
  // eslint-disable-next-line prefer-const
  let sheets: SheetsDataProvider;
  const reload = async () => {
    snapshot = await readSpreadsheet(fake.client, spreadsheetId);
    sheets.replaceData(snapshot, await readCrmTeam());
  };
  const queue = createWriteQueue({
    client: fake.client,
    spreadsheetId,
    getTabs: () => sheets.getTabs(),
    getMeta: () => snapshot.meta,
    beforeFlush: async ({ force }) => {
      if (force) await reload();
    },
    // Flushes are triggered by the tests
    debounceMs: 60_000,
    retryBaseMs: 1,
  });
  sheets = createSheetsDataProvider({
    snapshot,
    team: await readCrmTeam(),
    userId: me.permissionId,
    queue,
    client: fake.client,
    getIdentity: async () => ({
      id: me.permissionId,
      fullName: me.displayName,
    }),
    crmFolderId: movedSpreadsheet ? "work-folder" : folderId,
    crmName: "Acme",
    invitationLink: INVITATION_LINK,
  });
  // Opening saved the user to the sales tab
  await queue.flush();
  fake.calls.length = 0;
  const writeRequests = () =>
    fake.countCalls("append") +
    fake.countCalls("batchUpdateValues") +
    fake.countCalls("batchUpdate");
  return {
    fake,
    folderId,
    queue,
    reload,
    dataProvider: sheets.dataProvider,
    writeRequests,
  };
};

const listSales = async (dataProvider: DataProvider) =>
  (
    await dataProvider.getList("sales", {
      pagination: { page: 1, perPage: 10 },
      sort: { field: "first_name", order: "ASC" },
      filter: {},
    })
  ).data;

/** The rows of a tab as objects, keyed by header */
const rowsOf = (rows: (string | number | boolean)[][]) => {
  const [headers, ...data] = rows;
  return data.map((row) =>
    Object.fromEntries(headers.map((header, index) => [header, row[index]])),
  );
};

/** A photo-like image: random pixels don't compress, so it weighs megabytes */
const noiseImage = (size: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  const pixels = context.createImageData(size, size);
  for (let index = 0; index < pixels.data.length; index++) {
    pixels.data[index] = index % 4 === 3 ? 255 : Math.random() * 256;
  }
  context.putImageData(pixels, 0, 0);
  return canvas.toDataURL("image/png");
};

describe("Google Sheets dataProvider", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("saves a new contact as a row of the contacts tab", async () => {
    const { fake, queue, dataProvider } = await setup();

    await dataProvider.create("contacts", {
      data: { first_name: "Bob", last_name: "Doe", tags: [] },
    });
    await queue.flush();

    const [contact] = rowsOf(fake.read("contacts"));
    expect(contact).toMatchObject({ first_name: "Bob", last_name: "Doe" });
    expect(contact.id).toBeGreaterThan(0);
    // Computed fields are not stored
    expect(fake.read("contacts")[0]).not.toContain("nb_tasks");
  });

  it("saves successive changes of a record in a single write", async () => {
    const { fake, queue, dataProvider } = await setup();
    const { data: tag } = await dataProvider.create("tags", {
      data: { name: "vip", color: "#000" },
    });
    await queue.flush();
    fake.calls.length = 0;

    for (const color of ["#111", "#222", "#333"]) {
      await dataProvider.update("tags", {
        id: tag.id,
        data: { color },
        previousData: tag,
      });
    }
    await queue.flush();

    // A read to locate the row, then a single write
    expect(fake.calls).toEqual(["batchGet", "batchUpdateValues"]);
    expect(rowsOf(fake.read("tags"))).toEqual([
      { id: tag.id, name: "vip", color: "#333" },
    ]);
  });

  it("deletes the rows of deleted records, and only them", async () => {
    const { fake, queue, dataProvider } = await setup();
    const tags = [];
    for (const name of ["a", "b", "c", "d"]) {
      tags.push(
        (await dataProvider.create("tags", { data: { name, color: "#000" } }))
          .data,
      );
    }
    await queue.flush();

    await dataProvider.delete("tags", {
      id: tags[0].id,
      previousData: tags[0],
    });
    await dataProvider.delete("tags", {
      id: tags[2].id,
      previousData: tags[2],
    });
    await queue.flush();
    await dataProvider.delete("tags", {
      id: tags[3].id,
      previousData: tags[3],
    });
    await queue.flush();

    expect(rowsOf(fake.read("tags")).map((tag) => tag.name)).toEqual(["b"]);
  });

  it("deletes the rows of the notes and tasks of deleted contacts", async () => {
    const { fake, queue, dataProvider } = await setup();
    const contacts = [];
    for (const first_name of ["Ann", "Bob", "Cid"]) {
      const { data: contact } = await dataProvider.create("contacts", {
        data: { first_name, tags: [] },
      });
      await dataProvider.create("contact_notes", {
        data: { contact_id: contact.id, text: `${first_name}'s note` },
      });
      await dataProvider.create("tasks", {
        data: { contact_id: contact.id, text: `Call ${first_name}` },
      });
      contacts.push(contact);
    }
    await queue.flush();

    await dataProvider.deleteMany("contacts", {
      ids: [contacts[0].id, contacts[2].id],
    });
    await queue.flush();

    expect(rowsOf(fake.read("contact_notes")).map((note) => note.text)).toEqual(
      ["Bob's note"],
    );
    expect(rowsOf(fake.read("tasks")).map((task) => task.text)).toEqual([
      "Call Bob",
    ]);
  });

  it("imports 1,000 contacts in a handful of requests", async () => {
    const { fake, queue, dataProvider, writeRequests } = await setup();

    await Promise.all(
      Array.from({ length: 1000 }, (_, index) =>
        dataProvider.create("contacts", {
          data: { first_name: `Contact ${index}`, tags: [] },
        }),
      ),
    );
    await queue.flush();

    expect(rowsOf(fake.read("contacts"))).toHaveLength(1000);
    expect(writeRequests()).toBeLessThanOrEqual(5);
    expect(new Set(rowsOf(fake.read("contacts")).map((c) => c.id)).size).toBe(
      1000,
    );
  });

  it("doesn't rewrite a company when only its contact count changes", async () => {
    const { fake, queue, dataProvider } = await setup();
    const { data: company } = await dataProvider.create("companies", {
      data: { name: "Acme", logo: null },
    });
    await queue.flush();
    fake.calls.length = 0;

    await dataProvider.create("contacts", {
      data: { first_name: "Bob", company_id: company.id, tags: [] },
    });
    await queue.flush();

    // The contacts tab only: no write to the companies tab
    expect(fake.calls).toEqual(["batchGet", "append"]);
    const { data: companyAfter } = await dataProvider.getOne("companies", {
      id: company.id,
    });
    expect(companyAfter.nb_contacts).toBe(1);
  });

  it("saves the merge of two contacts", async () => {
    const { fake, queue, dataProvider } = await setup();
    const create = async (resource: string, data: object) =>
      (await dataProvider.create(resource, { data })).data;
    const winner = await create("contacts", {
      first_name: "Ann",
      last_seen: "2026-01-01",
      tags: [],
    });
    const loser = await create("contacts", {
      first_name: "Annie",
      last_seen: "2026-01-01",
      tags: [],
    });
    const deal = await create("deals", {
      name: "Big deal",
      contact_ids: [loser.id],
      stage: "opportunity",
    });
    const task = await create("tasks", { contact_id: loser.id, text: "Call" });
    await queue.flush();

    await dataProvider.mergeContacts(loser.id, winner.id);
    await queue.flush();

    expect(rowsOf(fake.read("contacts")).map((c) => c.id)).toEqual([winner.id]);
    expect(rowsOf(fake.read("deals"))[0]).toMatchObject({
      id: deal.id,
      contact_ids: JSON.stringify([winner.id]),
    });
    expect(rowsOf(fake.read("tasks"))[0]).toMatchObject({
      id: task.id,
      contact_id: winner.id,
    });
  });

  it("keeps the changes and retries after a quota error", async () => {
    const { fake, queue, dataProvider } = await setup();
    fake.failNext(new GoogleApiError("Quota exceeded", 429));

    await dataProvider.create("tags", { data: { name: "vip", color: "#000" } });
    await queue.flush();

    await vi.waitFor(() =>
      expect(rowsOf(fake.read("tags")).map((tag) => tag.name)).toEqual(["vip"]),
    );
    expect(queue.getStatus()).toBe("saved");
  });

  it("saves a new record once when the response of its save is lost", async () => {
    const { fake, queue, dataProvider } = await setup();
    fake.loseNextResponse("append");

    await dataProvider.create("tags", { data: { name: "vip", color: "#000" } });
    await queue.flush();

    await vi.waitFor(() => expect(queue.getStatus()).toBe("saved"));
    expect(rowsOf(fake.read("tags")).map((tag) => tag.name)).toEqual(["vip"]);
  });

  it("deletes a single row when the response of a deletion is lost", async () => {
    const { fake, queue, dataProvider } = await setup();
    const tags = [];
    for (const name of ["a", "b", "c"]) {
      tags.push(
        (await dataProvider.create("tags", { data: { name, color: "#000" } }))
          .data,
      );
    }
    await queue.flush();
    fake.loseNextResponse("batchUpdate");

    await dataProvider.delete("tags", {
      id: tags[1].id,
      previousData: tags[1],
    });
    await queue.flush();

    await vi.waitFor(() => expect(queue.getStatus()).toBe("saved"));
    expect(rowsOf(fake.read("tags")).map((tag) => tag.name)).toEqual([
      "a",
      "c",
    ]);
  });

  it("waits for a new sign-in when the token expired, without losing changes", async () => {
    const { fake, queue, dataProvider } = await setup();
    fake.failNext(new GoogleApiError("Invalid credentials", 401));

    await dataProvider.create("tags", { data: { name: "vip", color: "#000" } });
    await queue.flush();

    expect(queue.getStatus()).toBe("auth-needed");
    expect(queue.hasPending()).toBe(true);
    expect(fake.read("tags")).toHaveLength(1);

    await queue.resume();

    expect(rowsOf(fake.read("tags")).map((tag) => tag.name)).toEqual(["vip"]);
    expect(queue.getStatus()).toBe("saved");
  });

  it("saves the changes before leaving the CRM, without asking", async () => {
    const { fake, queue, dataProvider } = await setup();
    const confirmDiscard = vi.fn(() => false);

    await dataProvider.create("tags", { data: { name: "vip", color: "#000" } });

    expect(await queue.saveBeforeLeaving(confirmDiscard)).toBe(true);
    expect(rowsOf(fake.read("tags")).map((tag) => tag.name)).toEqual(["vip"]);
    expect(confirmDiscard).not.toHaveBeenCalled();
  });

  it("asks before leaving the CRM with changes that can't be saved, and keeps them unless the user agrees", async () => {
    const { fake, queue, dataProvider } = await setup();
    await dataProvider.create("tags", { data: { name: "vip", color: "#000" } });

    fake.failNext(new GoogleApiError("Invalid credentials", 401));
    expect(await queue.saveBeforeLeaving(() => false)).toBe(false);
    expect(queue.hasPending()).toBe(true);

    fake.failNext(new GoogleApiError("Invalid credentials", 401));
    expect(await queue.saveBeforeLeaving(() => true)).toBe(true);
    expect(queue.hasPending()).toBe(false);
    expect(queue.getStatus()).toBe("saved");
    expect(fake.read("tags")).toHaveLength(1);
  });

  it("lists the people the spreadsheet is shared with as the sales", async () => {
    const { fake, reload, dataProvider } = await setup();
    expect(await listSales(dataProvider)).toMatchObject([
      { id: "me", first_name: "Jane", last_name: "Doe", administrator: true },
    ]);

    fake.setPermissions([
      { id: "me", type: "user", role: "owner", displayName: "Jane Doe" },
      { id: "bob", type: "user", role: "writer", displayName: "Bob Smith" },
    ]);
    await reload();

    expect(await listSales(dataProvider)).toMatchObject([
      { id: "bob", first_name: "Bob", administrator: false },
      { id: "me", first_name: "Jane", administrator: true },
    ]);
  });

  it("adds a teammate by sharing the CRM folder with them, with the invitation link", async () => {
    const { fake, folderId, queue, reload, dataProvider } = await setup();

    const bob = await dataProvider.salesCreate(BOB);
    await queue.flush();

    expect(fake.invitations).toEqual([
      {
        fileId: folderId,
        emailAddress: "bob@acme.com",
        emailMessage: expect.stringContaining(INVITATION_LINK),
      },
    ]);
    expect(fake.invitations[0].emailMessage).toContain('"Acme"');
    expect(rowsOf(fake.read("sales"))).toContainEqual(
      expect.objectContaining({
        id: bob.id,
        first_name: "Bob",
        last_name: "Smith",
        email: "bob@acme.com",
      }),
    );
    await reload();
    expect(await listSales(dataProvider)).toMatchObject([
      { id: bob.id, first_name: "Bob", administrator: false, disabled: false },
      { id: "me", first_name: "Jane", administrator: true },
    ]);
  });

  it("brings back a former teammate added again, with their id", async () => {
    const { fake, reload, dataProvider } = await setup();
    const owner = FAKE_ME.permissionId;
    fake.setPermissions([
      { id: owner, type: "user", role: "owner", displayName: "Jane Doe" },
      {
        id: "bob",
        type: "user",
        role: "writer",
        displayName: "Bob Smith",
        emailAddress: "bob@acme.com",
      },
    ]);
    await reload();
    fake.setPermissions([
      { id: owner, type: "user", role: "owner", displayName: "Jane Doe" },
    ]);
    await reload();

    const bob = await dataProvider.salesCreate(BOB);

    expect(bob.id).toBe("bob");
    expect(await listSales(dataProvider)).toMatchObject([
      { id: "bob", first_name: "Bob", disabled: false },
      { id: owner, first_name: "Jane" },
    ]);
  });

  it("never makes a new teammate an administrator or disabled, which Google Drive decides", async () => {
    const { fake, dataProvider } = await setup();

    await expect(
      dataProvider.salesCreate({ ...BOB, administrator: true }),
    ).rejects.toThrow("The administrator is the owner of the CRM");
    await expect(
      dataProvider.salesCreate({ ...BOB, disabled: true }),
    ).rejects.toThrow("The administrator is the owner of the CRM");
    expect(fake.invitations).toEqual([]);
  });

  it("never shares nor unshares the folder holding the spreadsheet when it isn't the CRM folder", async () => {
    const { fake, reload, dataProvider } = await setup({
      movedSpreadsheet: true,
    });
    fake.setPermissions([...TEAM_WITH_BOB]);
    await reload();
    const { data: bob } = await dataProvider.getOne("sales", { id: "bob" });

    await expect(dataProvider.salesCreate(BOB)).rejects.toThrow(
      "The team can't be changed",
    );
    await expect(
      dataProvider.salesUpdate("bob", { ...bob, disabled: true }),
    ).rejects.toThrow("The team can't be changed");
    expect(fake.invitations).toEqual([]);
    expect(fake.revocations).toEqual([]);
  });

  it("disables a teammate by unsharing the CRM folder, and keeps their name", async () => {
    const { fake, folderId, reload, dataProvider } = await setup();
    fake.setPermissions([...TEAM_WITH_BOB]);
    await reload();
    const { data: bob } = await dataProvider.getOne("sales", { id: "bob" });

    await dataProvider.salesUpdate("bob", { ...bob, disabled: true });

    expect(fake.revocations).toEqual([
      { fileId: folderId, permissionId: "bob" },
    ]);
    await reload();
    expect(await listSales(dataProvider)).toMatchObject([
      { id: "bob", first_name: "Bob", disabled: true },
      { id: "me", first_name: "Jane", disabled: false },
    ]);
  });

  it("disables a teammate with a one-word name, which the sales tab keeps as is", async () => {
    const { fake, queue, reload, dataProvider } = await setup();
    fake.setPermissions([
      TEAM_WITH_BOB[0],
      { ...TEAM_WITH_BOB[1], displayName: "Bob" },
    ]);
    await reload();
    await queue.flush();
    const { data: bob } = await dataProvider.getOne("sales", { id: "bob" });
    expect(bob).toMatchObject({ first_name: "Bob", last_name: "bob@acme.com" });

    // As the user form submits it
    await dataProvider.salesUpdate("bob", { ...bob, disabled: true });
    await queue.flush();

    expect(rowsOf(fake.read("sales"))).toContainEqual(
      expect.objectContaining({ id: "bob", first_name: "Bob", last_name: "" }),
    );
  });

  it("keeps the name a teammate saved, which Drive may only show others as the start of their email", async () => {
    const { fake, queue, reload, dataProvider } = await setup();
    // As Bob's own session saves his Google name in the sales tab
    fake.setPermissions([...TEAM_WITH_BOB]);
    await reload();
    await queue.flush();
    fake.setPermissions([
      TEAM_WITH_BOB[0],
      { ...TEAM_WITH_BOB[1], displayName: "bob" },
    ]);
    await reload();
    expect(await listSales(dataProvider)).toMatchObject([
      { id: "bob", first_name: "Bob", last_name: "Smith", disabled: false },
      { id: "me" },
    ]);
    const { data: bob } = await dataProvider.getOne("sales", { id: "bob" });

    await dataProvider.salesUpdate("bob", { ...bob, disabled: true });
    await queue.flush();
    await reload();

    expect(await listSales(dataProvider)).toMatchObject([
      { id: "bob", first_name: "Bob", last_name: "Smith", disabled: true },
      { id: "me" },
    ]);
  });

  it("saves the Google name of a new teammate, over a mistyped one", async () => {
    const { fake, queue, dataProvider } = await setup();
    const share = fake.client.createPermission;
    fake.client.createPermission = async (...args) => ({
      ...(await share(...args)),
      displayName: "Bob Smith",
    });

    const bob = await dataProvider.salesCreate({
      ...BOB,
      first_name: "Bbo",
      last_name: "Smiht",
    });
    await queue.flush();

    expect(bob).toMatchObject({ first_name: "Bob", last_name: "Smith" });
    expect(rowsOf(fake.read("sales"))).toContainEqual(
      expect.objectContaining({
        id: bob.id,
        first_name: "Bob",
        last_name: "Smith",
      }),
    );
  });

  it("saves the typed name of a new teammate whom Drive only knows by the start of their email", async () => {
    const { fake, queue, dataProvider } = await setup();
    const share = fake.client.createPermission;
    // Drive may only name a newly shared account by the start of its email
    fake.client.createPermission = async (...args) => ({
      ...(await share(...args)),
      displayName: "bob",
    });

    const bob = await dataProvider.salesCreate(BOB);
    await queue.flush();

    expect(rowsOf(fake.read("sales"))).toContainEqual(
      expect.objectContaining({
        id: bob.id,
        first_name: "Bob",
        last_name: "Smith",
      }),
    );
  });

  it("enables a disabled teammate again by sharing the CRM folder, with the invitation link", async () => {
    const { fake, folderId, reload, dataProvider } = await setup();
    fake.setPermissions([...TEAM_WITH_BOB]);
    await reload();
    const { data: bob } = await dataProvider.getOne("sales", { id: "bob" });
    await dataProvider.salesUpdate("bob", { ...bob, disabled: true });

    await dataProvider.salesUpdate("bob", { ...bob, disabled: false });

    expect(fake.invitations).toEqual([
      {
        fileId: folderId,
        emailAddress: "bob@acme.com",
        emailMessage: expect.stringContaining(INVITATION_LINK),
      },
    ]);
    await reload();
    expect(await listSales(dataProvider)).toMatchObject([
      { id: "bob", disabled: false },
      { id: "me", disabled: false },
    ]);
  });

  it("refuses to change the name, email or role of a teammate, which come from Google", async () => {
    const { fake, reload, dataProvider } = await setup();
    fake.setPermissions([...TEAM_WITH_BOB]);
    await reload();
    const { data: bob } = await dataProvider.getOne("sales", { id: "bob" });

    for (const change of [
      { first_name: "Robert" },
      { email: "robert@acme.com" },
      { administrator: true },
    ]) {
      await expect(
        dataProvider.salesUpdate("bob", { ...bob, ...change }),
      ).rejects.toThrow("come from Google accounts");
    }
    expect(fake.invitations).toEqual([]);
    expect(fake.revocations).toEqual([]);
  });

  it("never disables the administrator, the owner of the CRM", async () => {
    const { fake, dataProvider } = await setup();
    const { data: me } = await dataProvider.getOne("sales", { id: "me" });

    await expect(
      dataProvider.salesUpdate("me", { ...me, disabled: true }),
    ).rejects.toThrow("can't be disabled");
    expect(fake.revocations).toEqual([]);
  });

  it("refuses other changes to the team, outside of the user form", async () => {
    const { dataProvider, writeRequests, queue } = await setup();
    const { data: me } = await dataProvider.getOne("sales", { id: "me" });

    await expect(
      dataProvider.update("sales", {
        id: "me",
        data: { first_name: "Janet" },
        previousData: me,
      }),
    ).rejects.toThrow("come from Google accounts");
    await queue.flush();

    const { data: after } = await dataProvider.getOne("sales", { id: "me" });
    expect(after.first_name).toBe("Jane");
    expect(writeRequests()).toBe(0);
  });

  it("keeps a teammate who lost their access, with their name, as disabled", async () => {
    const { fake, queue, reload, dataProvider, writeRequests } = await setup();
    const owner = FAKE_ME.permissionId;
    fake.setPermissions([
      { id: owner, type: "user", role: "owner", displayName: "Jane Doe" },
      { id: "bob", type: "user", role: "writer", displayName: "Bob Smith" },
    ]);
    await reload();
    await dataProvider.create("contacts", {
      data: { first_name: "Ann", sales_id: "bob", tags: [] },
    });
    await queue.flush();
    expect(rowsOf(fake.read("sales"))).toMatchObject([
      { id: owner, first_name: "Jane" },
      { id: "bob", first_name: "Bob", last_name: "Smith" },
    ]);

    fake.setPermissions([
      { id: owner, type: "user", role: "owner", displayName: "Jane Doe" },
    ]);
    fake.calls.length = 0;
    await reload();
    await queue.flush();

    const { data: bob } = await dataProvider.getOne("sales", { id: "bob" });
    expect(bob).toMatchObject({ first_name: "Bob", disabled: true });
    // Nothing changed for the saved team
    expect(writeRequests()).toBe(0);
  });

  it("updates the user's row of the sales tab in place, whatever the length of their id", async () => {
    // Drive permission ids are often 20 digits, more than a number holds
    const permissionId = "06512338104926271537";
    const me = { ...FAKE_ME, permissionId };
    const { fake, queue, reload } = await setup({ me });
    fake.setPermissions([{ id: permissionId, type: "user", role: "owner" }]);

    // The user renamed their Google account
    me.displayName = "Jane Ro";
    await reload();
    await queue.flush();

    expect(rowsOf(fake.read("sales"))).toMatchObject([
      { id: permissionId, first_name: "Jane", last_name: "Ro" },
    ]);
  });

  it("saves the account manager as their Drive permission id", async () => {
    const { fake, queue, reload, dataProvider } = await setup();
    const permissionId = "07465812343210987654";
    fake.setPermissions([
      { id: permissionId, type: "user", role: "writer", displayName: "Bob" },
    ]);
    await reload();

    const { data: contact } = await dataProvider.create("contacts", {
      data: { first_name: "Ann", sales_id: permissionId, tags: [] },
    });
    await queue.flush();
    await reload();

    expect(rowsOf(fake.read("contacts"))[0].sales_id).toBe(permissionId);
    const { data: saved } = await dataProvider.getOne("contacts", {
      id: contact.id,
    });
    const { data: sales } = await dataProvider.getMany("sales", {
      ids: [saved.sales_id],
    });
    expect(sales.map((sale) => sale.first_name)).toEqual(["Bob"]);
  });

  it("keeps unsaved changes when the spreadsheet is read again", async () => {
    const { fake, reload, dataProvider } = await setup();
    fake.editByTeammate("tags", [
      ["id", "name", "color"],
      [1, "from a teammate", "#fff"],
    ]);

    await dataProvider.create("tags", {
      data: { name: "mine", color: "#000" },
    });
    await reload();

    const { data: tags } = await dataProvider.getList("tags", {
      pagination: { page: 1, perPage: 10 },
      sort: { field: "name", order: "ASC" },
      filter: {},
    });
    expect(tags.map((tag) => tag.name)).toEqual(["from a teammate", "mine"]);
  });

  it("deletes the right row after new rows were inserted above it", async () => {
    const { fake, queue, reload, dataProvider } = await setup();
    // The id column moved, a blank row, then a tag without a name: Sheets
    // inserts new rows above that tag, as it has nothing in column A
    fake.editByTeammate("tags", [
      ["name", "color", "id"],
      ["vip", "#000", 1],
      [],
      ["", "#fff", 2],
    ]);
    await reload();
    const { data: unnamed } = await dataProvider.getOne("tags", { id: 2 });

    await dataProvider.create("tags", { data: { name: "new", color: "#111" } });
    await dataProvider.delete("tags", { id: 2, previousData: unnamed });
    await queue.flush();

    expect(rowsOf(fake.read("tags")).map((tag) => tag.name)).toEqual([
      "vip",
      "new",
    ]);
  });

  it("finds the right row when a teammate deleted rows since the last read", async () => {
    const { fake, queue, dataProvider } = await setup();
    for (const name of ["a", "b"]) {
      await dataProvider.create("tags", { data: { name, color: "#000" } });
    }
    await queue.flush();
    const [header, , rowB] = fake.read("tags");
    fake.editByTeammate("tags", [header, rowB]);
    const { data: tagB } = await dataProvider.getOne("tags", { id: rowB[0] });

    await dataProvider.update("tags", {
      id: tagB.id,
      data: { name: "b2" },
      previousData: tagB,
    });
    await queue.flush();

    expect(rowsOf(fake.read("tags")).map((tag) => tag.name)).toEqual(["b2"]);
  });

  it("leaves the columns added by users as they are when saving a record, e.g. formulas", async () => {
    const { fake, queue, reload, dataProvider } = await setup();
    const { data: tag } = await dataProvider.create("tags", {
      data: { name: "vip", color: "#000" },
    });
    await queue.flush();
    fake.editByTeammate("tags", [
      ["id", "name", "color", "label"],
      [tag.id, "vip", "#000", "VIP (1)"],
    ]);
    await reload();
    // A formula result changes without the app reading it
    fake.editByTeammate("tags", [
      ["id", "name", "color", "label"],
      [tag.id, "vip", "#000", "VIP (2)"],
    ]);

    await dataProvider.update("tags", {
      id: tag.id,
      data: { name: "gold" },
      previousData: tag,
    });
    await queue.flush();

    expect(fake.read("tags")).toEqual([
      ["id", "name", "color", "label"],
      [tag.id, "gold", "#000", "VIP (2)"],
    ]);
  });

  it("saves again after a full read when a teammate moved the columns", async () => {
    const { fake, queue, dataProvider } = await setup();
    const { data: tag } = await dataProvider.create("tags", {
      data: { name: "vip", color: "#000" },
    });
    await queue.flush();
    fake.editByTeammate("tags", [
      ["color", "name", "id"],
      ["#000", "vip", tag.id],
    ]);

    await dataProvider.update("tags", {
      id: tag.id,
      data: { name: "vip2" },
      previousData: tag,
    });
    await queue.flush();

    await vi.waitFor(() => expect(queue.getStatus()).toBe("saved"));
    expect(fake.read("tags")).toEqual([
      ["color", "name", "id"],
      ["#000", "vip2", tag.id],
    ]);
  });

  it("keeps saving the other tabs when the spreadsheet refuses one", async () => {
    const { fake, queue, dataProvider } = await setup();
    const firstNames = () =>
      rowsOf(fake.read("contacts")).map((contact) => contact.first_name);
    fake.deleteTabByTeammate("tags");

    await dataProvider.create("tags", { data: { name: "vip", color: "#000" } });
    await dataProvider.create("contacts", {
      data: { first_name: "Bob", tags: [] },
    });
    await queue.flush();

    expect(firstNames()).toEqual(["Bob"]);
    expect(queue.getStatus()).toBe("error");
    expect(queue.hasPending()).toBe(true);

    await dataProvider.create("contacts", {
      data: { first_name: "Ann", tags: [] },
    });
    await queue.flush();

    expect(firstNames()).toEqual(["Bob", "Ann"]);
  });

  it("deletes the right rows in a tab a teammate recreated", async () => {
    const { fake, queue, reload, dataProvider } = await setup();
    const tags = [];
    for (const name of ["a", "b"]) {
      tags.push(
        (await dataProvider.create("tags", { data: { name, color: "#000" } }))
          .data,
      );
    }
    await queue.flush();
    const rows = fake.read("tags");
    fake.deleteTabByTeammate("tags");
    await fake.client.batchUpdate("spreadsheet-1", [
      { addSheet: { properties: { title: "tags" } } },
    ]);
    fake.editByTeammate("tags", rows);
    await reload();

    await dataProvider.delete("tags", {
      id: tags[0].id,
      previousData: tags[0],
    });
    await queue.flush();

    expect(rowsOf(fake.read("tags")).map((tag) => tag.name)).toEqual(["b"]);
  });

  it("saves the settings in the configuration tab", async () => {
    const { fake, queue, dataProvider } = await setup();
    const { data: previousData } = await dataProvider.getOne("configuration", {
      id: 1,
    });

    await dataProvider.update("configuration", {
      id: 1,
      data: { config: { ...previousData.config, title: "Acme Sales" } },
      previousData,
    });
    await queue.flush();

    expect(fake.read("configuration")).toContainEqual(["title", "Acme Sales"]);
    expect(fake.read("configuration")).toContainEqual(["schema_version", 1]);
  });

  it("refuses a setting too large for a cell, and keeps saving the other changes", async () => {
    const { fake, queue, dataProvider } = await setup();
    const { data: previousData } = await dataProvider.getOne("configuration", {
      id: 1,
    });

    await expect(
      dataProvider.update("configuration", {
        id: 1,
        data: {
          config: {
            ...previousData.config,
            title: "x".repeat(MAX_CELL_LENGTH + 1),
          },
        },
        previousData,
      }),
    ).rejects.toThrow("too large");
    await dataProvider.create("tags", { data: { name: "vip", color: "#000" } });
    await queue.flush();

    expect(queue.getStatus()).toBe("saved");
    expect(rowsOf(fake.read("tags")).map((tag) => tag.name)).toEqual(["vip"]);
  });

  it("downscales a logo too large for a spreadsheet cell", async () => {
    const { fake, queue, dataProvider } = await setup();

    await dataProvider.create("companies", {
      data: { name: "Acme", logo: { src: noiseImage(800), title: "acme.png" } },
    });
    await queue.flush();

    const [company] = rowsOf(fake.read("companies"));
    expect(String(company.logo).length).toBeLessThanOrEqual(MAX_CELL_LENGTH);
    const logo = JSON.parse(String(company.logo));
    expect(logo.title).toBe("acme.png");
    const image = new Image();
    image.src = logo.src;
    await image.decode();
    expect(image.naturalWidth).toBeGreaterThan(0);
  });

  it("keeps a logo that fits in a cell as it is", async () => {
    const { fake, queue, dataProvider } = await setup();
    const src = noiseImage(16);

    await dataProvider.create("companies", {
      data: { name: "Acme", logo: { src, title: "acme.png" } },
    });
    await queue.flush();

    const [company] = rowsOf(fake.read("companies"));
    expect(JSON.parse(String(company.logo)).src).toBe(src);
  });

  it("saves a broken image that fits in a cell as it is", async () => {
    const { fake, queue, dataProvider } = await setup();
    const src = `data:image/png;base64,${"A".repeat(45_000)}`;

    await dataProvider.create("companies", {
      data: { name: "Acme", logo: { src, title: "acme.png" } },
    });
    await queue.flush();

    const [company] = rowsOf(fake.read("companies"));
    expect(JSON.parse(String(company.logo)).src).toBe(src);
  });

  it("refuses a broken image too large for a cell with the too large error", async () => {
    const { dataProvider } = await setup();
    const src = `data:image/png;base64,${"A".repeat(MAX_CELL_LENGTH)}`;

    await expect(
      dataProvider.create("companies", {
        data: { name: "Acme", logo: { src, title: "acme.png" } },
      }),
    ).rejects.toThrow("too large");
  });

  it("stores note attachments in the Attachments folder shared with the team", async () => {
    const { fake, queue, dataProvider } = await setup();
    const rawFile = new File(["Total: $1,000"], "quote.pdf", {
      type: "application/pdf",
    });

    await dataProvider.create("contact_notes", {
      data: {
        contact_id: 1,
        text: "See the quote",
        attachments: [{ rawFile, src: "blob:quote", title: "quote.pdf" }],
      },
    });
    await queue.flush();

    const [note] = rowsOf(fake.read("contact_notes"));
    const [attachment] = JSON.parse(String(note.attachments));
    expect(attachment).toEqual({
      src: expect.stringMatching(/^https:\/\/drive\.google\.com\/file\/d\//),
      title: "quote.pdf",
      type: "application/pdf",
    });
    const fileId = /\/d\/([^/]+)/.exec(attachment.src)![1];
    const { parents } = await fake.client.getFile(fileId, "parents");
    const [, folderId] = fake
      .read("configuration")
      .find(([key]) => key === "attachments_folder_id")!;
    expect(parents).toEqual([folderId]);
    const content = await fake.readFile(fileId)?.text();
    expect(content).toBe("Total: $1,000");
  });

  it("refuses to store attachments in a folder outside the CRM, and saves nothing", async () => {
    const { fake, queue, reload, dataProvider } = await setup();
    const { id: outsideFolderId } =
      await fake.client.createFolder("Someone's folder");
    fake.editByTeammate(
      "configuration",
      fake
        .read("configuration")
        .map(([key, value]) =>
          key === "attachments_folder_id"
            ? [key, outsideFolderId]
            : [key, value],
        ),
    );
    await reload();
    const rawFile = new File(["Total: $1,000"], "quote.pdf", {
      type: "application/pdf",
    });

    await expect(
      dataProvider.create("contact_notes", {
        data: {
          contact_id: 1,
          text: "See the quote",
          attachments: [{ rawFile, src: "blob:quote", title: "quote.pdf" }],
        },
      }),
    ).rejects.toThrow("is not in the folder of this CRM");
    await queue.flush();

    expect(fake.countCalls("uploadFile")).toBe(0);
    expect(fake.read("contact_notes")).toHaveLength(1);
  });

  it("refuses an attachment larger than 5 MB, and saves nothing", async () => {
    const { fake, queue, dataProvider } = await setup();
    const rawFile = new File(
      [new Uint8Array(5 * 1024 * 1024 + 1)],
      "demo.mp4",
      {
        type: "video/mp4",
      },
    );

    await expect(
      dataProvider.create("contact_notes", {
        data: {
          contact_id: 1,
          text: "Demo",
          attachments: [{ rawFile, src: "blob:demo", title: "demo.mp4" }],
        },
      }),
    ).rejects.toThrow("demo.mp4 is larger than 5 MB");
    await queue.flush();

    expect(rowsOf(fake.read("contact_notes"))).toEqual([]);
    expect(fake.countCalls("uploadFile")).toBe(0);
  });

  it("uploads no attachment for a note too large for a cell", async () => {
    const { fake, queue, dataProvider } = await setup();
    const rawFile = new File(["Total: $1,000"], "quote.pdf", {
      type: "application/pdf",
    });

    await expect(
      dataProvider.create("contact_notes", {
        data: {
          contact_id: 1,
          text: "x".repeat(MAX_CELL_LENGTH + 1),
          attachments: [{ rawFile, src: "blob:quote", title: "quote.pdf" }],
        },
      }),
    ).rejects.toThrow("too large");
    await queue.flush();

    expect(rowsOf(fake.read("contact_notes"))).toEqual([]);
    expect(fake.countCalls("uploadFile")).toBe(0);
  });
});
