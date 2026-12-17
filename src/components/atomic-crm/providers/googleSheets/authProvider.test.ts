import { describe, expect, it, vi } from "vitest";

import { createDataProvider } from "../fakerest/dataProvider";
import type { Db } from "../fakerest/dataGenerator/types";
import { createSheetsAuthProvider } from "./authProvider";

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
        signOut: vi.fn(),
      });

    const user = authProviderFor(2);
    expect(await user.canAccess!({ action: "create", resource: "sales" })).toBe(
      false,
    );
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

  it("lets administrators add teammates, but not change or remove them", async () => {
    const authProvider = createSheetsAuthProvider({
      dataProvider: setup([admin]),
      profile,
      saleId: 1,
      signOut: vi.fn(),
    });

    // The team is the sharing of the CRM folder: adding a teammate shares it,
    // the rest happens in Google Drive
    for (const action of ["list", "create"]) {
      expect(await authProvider.canAccess!({ action, resource: "sales" })).toBe(
        true,
      );
    }
    for (const action of ["edit", "delete"]) {
      expect(await authProvider.canAccess!({ action, resource: "sales" })).toBe(
        false,
      );
    }
  });

  it("never lets users edit their profile, which is their Google account", async () => {
    const authProvider = createSheetsAuthProvider({
      dataProvider: setup([admin]),
      profile,
      saleId: 1,
      signOut: vi.fn(),
    });

    expect(
      await authProvider.canAccess!({ action: "edit", resource: "profile" }),
    ).toBe(false);
  });

  it("identifies the user as their team member, whose id records are saved with", async () => {
    const authProvider = createSheetsAuthProvider({
      dataProvider: setup([admin]),
      profile,
      saleId: 1,
      signOut: vi.fn(),
    });

    expect(await authProvider.getIdentity!()).toMatchObject({
      id: 1,
      fullName: "Ann Smith",
    });
  });

  it("signs out without redirecting: the sign-in screen replaces the CRM", async () => {
    const signOut = vi.fn().mockResolvedValue(true);
    const authProvider = createSheetsAuthProvider({
      dataProvider: setup([admin]),
      profile,
      saleId: 1,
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
