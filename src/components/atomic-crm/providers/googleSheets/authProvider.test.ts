import { describe, expect, it, vi } from "vitest";

import { createDataProvider } from "../fakerest/dataProvider";
import type { Db } from "../fakerest/dataGenerator/types";
import {
  createSheetsAuthProvider,
  findOrCreateCurrentSale,
} from "./authProvider";

const profile = {
  sub: "google-bob",
  email: "Bob@Acme.com",
  name: "Bob Doe",
  given_name: "Bob",
  family_name: "Doe",
};

const admin = {
  id: 1,
  first_name: "Ann",
  last_name: "Smith",
  email: "ann@acme.com",
  administrator: true,
  user_id: "google-ann",
};

const setup = (sales: object[]) =>
  createDataProvider({
    db: { sales } as unknown as Db,
    latency: 0,
    silent: true,
  });

describe("Google Sheets authProvider", () => {
  it("adds a Google user opening a shared CRM to the team, as a regular user", async () => {
    const dataProvider = setup([admin]);

    const sale = await findOrCreateCurrentSale(dataProvider, profile, true);

    expect(sale).toMatchObject({
      first_name: "Bob",
      email: "Bob@Acme.com",
      administrator: false,
      user_id: "google-bob",
    });
  });

  it("recognizes a team member added by email before their first sign-in", async () => {
    const dataProvider = setup([
      admin,
      { id: 2, first_name: "Bob", email: "bob@acme.com", administrator: true },
    ]);

    const sale = await findOrCreateCurrentSale(dataProvider, profile, true);

    expect(sale).toMatchObject({ id: 2, user_id: "google-bob" });
    const { total } = await dataProvider.getList("sales", {
      pagination: { page: 1, perPage: 10 },
      sort: { field: "id", order: "ASC" },
      filter: {},
    });
    expect(total).toBe(2);
  });

  it("doesn't add a user who can only view the CRM", async () => {
    const dataProvider = setup([admin]);

    expect(
      await findOrCreateCurrentSale(dataProvider, profile, false),
    ).toBeUndefined();
  });

  it("only lets administrators manage the team and the settings", async () => {
    const dataProvider = setup([
      admin,
      { ...admin, id: 2, administrator: false },
    ]);
    const authProviderFor = (saleId: number) =>
      createSheetsAuthProvider({
        dataProvider,
        profile,
        saleId,
        canEdit: () => true,
        signOut: vi.fn(),
      });

    const user = authProviderFor(2);
    expect(await user.canAccess!({ action: "edit", resource: "sales" })).toBe(
      false,
    );
    expect(
      await user.canAccess!({ action: "edit", resource: "contacts" }),
    ).toBe(true);
    expect(
      await authProviderFor(1).canAccess!({
        action: "edit",
        resource: "configuration",
      }),
    ).toBe(true);
  });

  it("lets a viewer browse the CRM, but not change it", async () => {
    const authProvider = createSheetsAuthProvider({
      dataProvider: setup([admin]),
      profile,
      saleId: undefined,
      canEdit: () => false,
      signOut: vi.fn(),
    });

    expect(
      await authProvider.canAccess!({ action: "list", resource: "contacts" }),
    ).toBe(true);
    expect(
      await authProvider.canAccess!({ action: "create", resource: "contacts" }),
    ).toBe(false);
    expect(await authProvider.getIdentity!()).toMatchObject({
      id: "google-bob",
      fullName: "Bob Doe",
    });
  });

  it("signs out without redirecting: the sign-in screen replaces the CRM", async () => {
    const signOut = vi.fn().mockResolvedValue(true);
    const authProvider = createSheetsAuthProvider({
      dataProvider: setup([admin]),
      profile,
      saleId: 1,
      canEdit: () => true,
      signOut,
    });

    expect(await authProvider.logout({})).toBe(false);
    expect(signOut).toHaveBeenCalled();
  });

  it("never completes the logout when the user stays to keep unsaved changes", async () => {
    const authProvider = createSheetsAuthProvider({
      dataProvider: setup([admin]),
      profile,
      saleId: 1,
      canEdit: () => true,
      signOut: async () => false,
    });

    // Once logout settles, react-admin resets its store and clears its cache
    const outcome = await Promise.race([
      authProvider.logout({}).then(() => "settled"),
      new Promise((resolve) => setTimeout(() => resolve("pending"), 50)),
    ]);
    expect(outcome).toBe("pending");
  });
});
