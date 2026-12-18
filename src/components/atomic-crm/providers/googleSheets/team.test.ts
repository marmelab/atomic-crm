import { describe, expect, it } from "vitest";

import { createFakeSheetsClient, FAKE_ME } from "@/test/fakeSheetsClient";
import type { Sale } from "../../types";
import { GoogleApiError, type DrivePermission } from "./sheetsClient";
import { mergeTeam, readTeam } from "./team";

const owner: DrivePermission = {
  id: "ann",
  type: "user",
  role: "owner",
  emailAddress: "ann@acme.com",
  displayName: "Ann Marie Smith",
  photoLink: "https://example.com/ann.png",
};

const readTeamOf = async (permissions: DrivePermission[]) =>
  (
    await readTeam(
      createFakeSheetsClient({ permissions }).client,
      "spreadsheet-1",
      FAKE_ME,
    )
  ).members;

describe("readTeam", () => {
  it("names the user by their own Google profile, whatever Drive shows others", async () => {
    const [user] = await readTeamOf([
      {
        id: FAKE_ME.permissionId,
        type: "user",
        role: "writer",
        displayName: "jane",
      },
    ]);

    expect(user).toMatchObject({ first_name: "Jane", last_name: "Doe" });
  });

  it("makes the owner an administrator, and the editors regular users", async () => {
    const team = await readTeamOf([
      owner,
      { id: "bob", type: "user", role: "writer", displayName: "Bob" },
      { id: "cid", type: "user", role: "fileOrganizer", displayName: "Cid" },
      { id: "dan", type: "user", role: "organizer", displayName: "Dan" },
    ]);

    expect(team).toEqual([
      {
        id: "ann",
        user_id: "ann",
        email: "ann@acme.com",
        first_name: "Ann",
        last_name: "Marie Smith",
        avatar: {
          src: "https://example.com/ann.png",
          title: "Ann Marie Smith",
        },
        administrator: true,
        disabled: false,
        secondary_emails: [],
      },
      expect.objectContaining({
        id: "bob",
        last_name: "",
        administrator: false,
      }),
      expect.objectContaining({ id: "cid", administrator: false }),
      // A manager of a shared drive
      expect.objectContaining({ id: "dan", administrator: true }),
    ]);
  });

  it("leaves out viewers, commenters, groups, domains and links, and the people behind them", async () => {
    // The user, FAKE_ME, may be in one of these groups: they are not added
    const team = await readTeamOf([
      owner,
      { id: "eve", type: "user", role: "reader" },
      { id: "fay", type: "user", role: "commenter" },
      { id: "sales", type: "group", role: "writer" },
      { id: "acme", type: "domain", role: "writer" },
      { id: "anyoneWithLink", type: "anyone", role: "writer" },
    ]);

    expect(team.map((sale) => sale.id)).toEqual(["ann"]);
  });

  it("shows a deleted Google account as disabled", async () => {
    const team = await readTeamOf([
      owner,
      { id: "gus", type: "user", role: "writer", deleted: true },
    ]);

    expect(team.find((sale) => sale.id === "gus")?.disabled).toBe(true);
  });

  it("falls back to the user alone when Drive refuses the sharing list", async () => {
    const fake = createFakeSheetsClient({ permissions: [owner] });
    fake.failNext(new GoogleApiError("Insufficient permissions", 403));

    const team = await readTeam(fake.client, "spreadsheet-1", FAKE_ME);

    expect(team.complete).toBe(false);
    expect(team.members).toMatchObject([
      { id: FAKE_ME.permissionId, first_name: "Jane", last_name: "Doe" },
    ]);
  });

  it("fails on errors other than a refused access", async () => {
    const fake = createFakeSheetsClient();
    fake.failNext(new GoogleApiError("Backend error", 500));

    await expect(
      readTeam(fake.client, "spreadsheet-1", FAKE_ME),
    ).rejects.toThrow("Backend error");
  });
});

describe("mergeTeam", () => {
  // As saved in the sales tab
  const savedAnn = {
    id: "ann",
    first_name: "Ann",
    last_name: "Smith",
    email: "ann@acme.com",
  };
  const savedBob = {
    id: "bob",
    first_name: "Bob",
    last_name: "Jones",
    email: "bob@acme.com",
  };
  const mergeWith = async (
    saved: object[],
    permissions: DrivePermission[],
    complete = true,
  ) =>
    mergeTeam(
      saved as Sale[],
      { members: await readTeamOf(permissions), complete },
      FAKE_ME.permissionId,
    );

  it("keeps a teammate who lost their access, with their name, as disabled", async () => {
    const sales = await mergeWith([savedAnn, savedBob], [owner]);

    expect(sales).toEqual([
      expect.objectContaining({ id: "ann", disabled: false }),
      expect.objectContaining({
        id: "bob",
        first_name: "Bob",
        last_name: "Jones",
        administrator: false,
        disabled: true,
      }),
    ]);
  });

  it("enables a teammate again once the CRM is shared with them again", async () => {
    const sales = await mergeWith(
      [savedAnn, savedBob],
      [owner, { id: "bob", type: "user", role: "writer", displayName: "Bob" }],
    );

    expect(sales.find((sale) => sale.id === "bob")?.disabled).toBe(false);
  });

  it("shows the members with the name saved in the tab, which their own session keeps up to date", async () => {
    // Drive may only show others the start of their email
    const [ann] = await mergeWith(
      [savedAnn],
      [{ ...owner, displayName: "ann" }],
    );

    expect(ann).toMatchObject({ first_name: "Ann", last_name: "Smith" });
  });

  it("names the user by their own Google profile, over the name given when adding them", async () => {
    const [user] = await mergeWith(
      [{ id: FAKE_ME.permissionId, first_name: "Jne", last_name: "Do" }],
      [{ id: FAKE_ME.permissionId, type: "user", role: "writer" }],
    );

    expect(user).toMatchObject({ first_name: "Jane", last_name: "Doe" });
  });

  it("names a member without a saved name by their Google name", async () => {
    const [dan] = await mergeWith(
      [],
      [{ id: "dan", type: "user", role: "writer", displayName: "Dan Brown" }],
    );

    expect(dan).toMatchObject({ first_name: "Dan", last_name: "Brown" });
  });

  it("fills a missing name with the email, as the user form requires both", async () => {
    const sales = await mergeWith(
      [{ ...savedBob, last_name: "" }],
      [
        {
          id: "eve",
          type: "user",
          role: "writer",
          displayName: "Eve",
          emailAddress: "eve@acme.com",
        },
        {
          id: "cid",
          type: "user",
          role: "writer",
          emailAddress: "cid@acme.com",
        },
      ],
    );

    expect(sales).toMatchObject([
      { id: "eve", first_name: "Eve", last_name: "eve@acme.com" },
      { id: "cid", first_name: "cid", last_name: "cid@acme.com" },
      // A former member
      { id: "bob", first_name: "Bob", last_name: "bob@acme.com" },
    ]);
  });

  it("keeps the saved teammates enabled when Drive refused the sharing list", async () => {
    const sales = await mergeWith([savedAnn, savedBob], [], false);

    expect(sales.map((sale) => sale.disabled)).toEqual([false, false]);
  });
});
