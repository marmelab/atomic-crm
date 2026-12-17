import { describe, expect, it } from "vitest";

import { createFakeSheetsClient, FAKE_ME } from "@/test/fakeSheetsClient";
import { GoogleApiError, type DrivePermission } from "./sheetsClient";
import { readTeam } from "./team";

const owner: DrivePermission = {
  id: "ann",
  type: "user",
  role: "owner",
  emailAddress: "ann@acme.com",
  displayName: "Ann Marie Smith",
  photoLink: "https://example.com/ann.png",
};

const readTeamOf = (permissions: DrivePermission[], canEdit = true) =>
  readTeam(
    createFakeSheetsClient({ permissions }).client,
    "spreadsheet-1",
    FAKE_ME,
    canEdit,
  );

describe("readTeam", () => {
  it("makes the owner an administrator, and the editors regular users", async () => {
    const team = await readTeamOf([
      owner,
      { id: "bob", type: "user", role: "writer", displayName: "Bob" },
      { id: "cid", type: "user", role: "fileOrganizer", displayName: "Cid" },
      { id: "dan", type: "user", role: "organizer", displayName: "Dan" },
    ]);

    expect(team.slice(0, 4)).toEqual([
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

  it("leaves out viewers, commenters, groups, domains and links", async () => {
    const team = await readTeamOf(
      [
        owner,
        { id: "eve", type: "user", role: "reader" },
        { id: "fay", type: "user", role: "commenter" },
        { id: "sales", type: "group", role: "writer" },
        { id: "acme", type: "domain", role: "writer" },
        { id: "anyoneWithLink", type: "anyone", role: "writer" },
      ],
      false,
    );

    expect(team.map((sale) => sale.id)).toEqual(["ann"]);
  });

  it("shows a deleted Google account as disabled", async () => {
    const team = await readTeamOf([
      owner,
      { id: "gus", type: "user", role: "writer", deleted: true },
    ]);

    expect(team.find((sale) => sale.id === "gus")?.disabled).toBe(true);
  });

  it("adds the user when they edit through a group, a domain or a link", async () => {
    const team = await readTeamOf([owner]);

    expect(team.map((sale) => sale.id)).toEqual(["ann", FAKE_ME.permissionId]);
    expect(team[1]).toMatchObject({
      email: FAKE_ME.emailAddress,
      first_name: "Jane",
      last_name: "Doe",
      administrator: false,
    });
  });

  it("falls back to the user alone when Drive refuses the sharing list", async () => {
    const fake = createFakeSheetsClient({ permissions: [owner] });
    const refuse = () =>
      fake.failNext(new GoogleApiError("Insufficient permissions", 403));

    refuse();
    const asEditor = await readTeam(
      fake.client,
      "spreadsheet-1",
      FAKE_ME,
      true,
    );
    refuse();
    const asViewer = await readTeam(
      fake.client,
      "spreadsheet-1",
      FAKE_ME,
      false,
    );

    expect(asEditor.map((sale) => sale.id)).toEqual([FAKE_ME.permissionId]);
    expect(asViewer).toEqual([]);
  });

  it("fails on errors other than a refused access", async () => {
    const fake = createFakeSheetsClient();
    fake.failNext(new GoogleApiError("Backend error", 500));

    await expect(
      readTeam(fake.client, "spreadsheet-1", FAKE_ME, true),
    ).rejects.toThrow("Backend error");
  });
});
