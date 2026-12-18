import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ANN,
  BOB,
  stubGoogleIdentityServices,
} from "@/test/fakeGoogleIdentityServices";
import type { GoogleClientConfig } from "./clientConfig";
import {
  CACHE_KEY_PREFIX,
  clearStoredTokens,
  createGoogleSession,
  type GoogleSession,
} from "./googleSession";

const client: GoogleClientConfig = {
  clientId: "1-test.apps.googleusercontent.com",
  apiKey: "AIzaTest",
  projectNumber: "1",
  source: "default",
};

/** Lets a message between tabs arrive, to check that it changed nothing */
const waitForOtherTabs = () =>
  new Promise((resolve) => setTimeout(resolve, 100));

describe("googleSession", () => {
  const sessions: GoogleSession[] = [];
  let popup: ReturnType<typeof stubGoogleIdentityServices>;
  const openTab = async () => {
    const session = await createGoogleSession(client);
    sessions.push(session);
    return session;
  };

  beforeEach(() => {
    sessionStorage.clear();
    popup = stubGoogleIdentityServices();
  });

  afterEach(() => {
    sessions.splice(0).forEach((session) => session.dispose());
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it("keeps the user signed in when the tab reloads", async () => {
    const tab = await openTab();
    await tab.signIn();
    tab.dispose();

    const reloadedTab = await openTab();

    expect(reloadedTab.getToken()).toBe("token-1");
    expect(reloadedTab.getState().status).toBe("signed-in");
  });

  it("starts signed out after the stored tokens are cleared", async () => {
    const tab = await openTab();
    await tab.signIn();
    tab.dispose();

    clearStoredTokens();
    const reloadedTab = await openTab();

    expect(reloadedTab.getState().status).toBe("signed-out");
  });

  it("signs a new tab in with the token of an open tab", async () => {
    const firstTab = await openTab();
    await firstTab.signIn();
    // A new tab starts with an empty sessionStorage
    sessionStorage.clear();

    const newTab = await openTab();

    expect(newTab.getToken()).toBe("token-1");
  });

  it("renews the token of every tab with a single sign-in", async () => {
    const firstTab = await openTab();
    await firstTab.signIn();
    const secondTab = await openTab();

    popup.response = { access_token: "token-2", expires_in: 3600, scope: "" };
    await firstTab.signIn({ account: ANN });

    await vi.waitFor(() => expect(secondTab.getToken()).toBe("token-2"));
  });

  it("keeps its token when another tab shares one that expires sooner", async () => {
    const firstTab = await openTab();
    await firstTab.signIn();
    const secondTab = await openTab();

    popup.response = { access_token: "token-2", expires_in: 600, scope: "" };
    await secondTab.signIn({ account: ANN });
    await waitForOtherTabs();

    expect(firstTab.getToken()).toBe("token-1");
  });

  it("signs every tab out when one tab signs out", async () => {
    const firstTab = await openTab();
    await firstTab.signIn();
    const secondTab = await openTab();

    firstTab.signOut();

    await vi.waitFor(() =>
      expect(secondTab.getState().status).toBe("signed-out"),
    );
    expect(secondTab.getToken()).toBeUndefined();
  });

  it("refuses to renew the token with another Google account than the CRM's", async () => {
    const tab = await openTab();
    await tab.signIn();

    popup.account = BOB;
    popup.response = { access_token: "token-2", expires_in: 3600, scope: "" };

    await expect(tab.signIn({ account: ANN })).rejects.toMatchObject({
      type: "wrong_account",
    });
    expect(tab.getToken()).toBe("token-1");
  });

  it("never takes the token of another Google account signed in from another tab", async () => {
    // The first tab's token expired: a new tab gets none, and signs in anew
    popup.response = { access_token: "token-1", expires_in: 0.1, scope: "" };
    const firstTab = await openTab();
    await firstTab.signIn();
    await vi.waitFor(() => expect(firstTab.getState().status).toBe("expired"));
    sessionStorage.clear();
    const secondTab = await openTab();

    popup.account = BOB;
    popup.response = { access_token: "token-2", expires_in: 3600, scope: "" };
    await secondTab.signIn();
    await waitForOtherTabs();

    expect(secondTab.getToken()).toBe("token-2");
    expect(firstTab.getState().status).toBe("expired");
    expect(firstTab.getToken()).toBeUndefined();
  });

  it("forgets the cached CRM data when the user signs out", async () => {
    const tab = await openTab();
    await tab.signIn();
    localStorage.setItem(`${CACHE_KEY_PREFIX}spreadsheet-1`, "{}");
    localStorage.setItem("another-app", "kept");

    tab.signOut();

    expect(localStorage.getItem(`${CACHE_KEY_PREFIX}spreadsheet-1`)).toBeNull();
    expect(localStorage.getItem("another-app")).toBe("kept");
    localStorage.removeItem("another-app");
  });

  it("lets the user sign in with another account after signing out", async () => {
    const tab = await openTab();
    await tab.signIn();
    tab.signOut();

    popup.account = BOB;
    popup.response = { access_token: "token-2", expires_in: 3600, scope: "" };
    await tab.signIn();

    expect(tab.getToken()).toBe("token-2");
  });

  it("refuses a sign-in where the user unticked the Drive permissions", async () => {
    popup.grantedAllScopes = false;
    const tab = await openTab();

    await expect(tab.signIn()).rejects.toMatchObject({
      type: "missing_scopes",
    });
    expect(tab.getToken()).toBeUndefined();
  });

  it("reports a Google error, e.g. when the user denies access", async () => {
    popup.response = { error: "access_denied" };
    const tab = await openTab();

    await expect(tab.signIn()).rejects.toMatchObject({ type: "access_denied" });
  });

  it("explains a popup closed before the user signed in", async () => {
    popup.error = "popup_closed";
    const tab = await openTab();

    await expect(tab.signIn()).rejects.toMatchObject({
      type: "popup_closed",
      message: expect.stringContaining(window.location.origin),
    });
    expect(tab.getState().status).toBe("signed-out");
  });

  it("warns when the token expires in less than 5 minutes", async () => {
    popup.response = { access_token: "token-1", expires_in: 240, scope: "" };
    const tab = await openTab();

    await tab.signIn();

    expect(tab.getState().status).toBe("expiring");
    expect(tab.getToken()).toBe("token-1");
  });

  it("stops giving the token once it expired", async () => {
    popup.response = { access_token: "token-1", expires_in: 0.1, scope: "" };
    const tab = await openTab();

    await tab.signIn();

    await vi.waitFor(() => expect(tab.getState().status).toBe("expired"));
    expect(tab.getToken()).toBeUndefined();
  });
});
