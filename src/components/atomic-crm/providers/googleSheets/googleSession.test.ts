import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GoogleClientConfig } from "./clientConfig";
import {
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

// Stub of Google Identity Services: the popup answers with `nextResponse`
let nextResponse: Partial<google.accounts.oauth2.TokenResponse>;
let grantedAllScopes: boolean;

const stubGoogleIdentityServices = () => {
  vi.stubGlobal("google", {
    accounts: {
      oauth2: {
        initTokenClient: (
          config: google.accounts.oauth2.TokenClientConfig,
        ) => ({
          requestAccessToken: () =>
            config.callback(
              nextResponse as google.accounts.oauth2.TokenResponse,
            ),
        }),
        hasGrantedAllScopes: () => grantedAllScopes,
      },
    },
  });
};

describe("googleSession", () => {
  const sessions: GoogleSession[] = [];
  const openTab = async () => {
    const session = await createGoogleSession(client);
    sessions.push(session);
    return session;
  };

  beforeEach(() => {
    sessionStorage.clear();
    stubGoogleIdentityServices();
    nextResponse = { access_token: "token-1", expires_in: 3600, scope: "" };
    grantedAllScopes = true;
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

    nextResponse = { access_token: "token-2", expires_in: 3600, scope: "" };
    await firstTab.signIn();

    await vi.waitFor(() => expect(secondTab.getToken()).toBe("token-2"));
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

  it("refuses a sign-in where the user unticked the Drive permissions", async () => {
    grantedAllScopes = false;
    const tab = await openTab();

    await expect(tab.signIn()).rejects.toMatchObject({
      type: "missing_scopes",
    });
    expect(tab.getToken()).toBeUndefined();
  });

  it("reports a Google error, e.g. when the user denies access", async () => {
    nextResponse = { error: "access_denied" };
    const tab = await openTab();

    await expect(tab.signIn()).rejects.toMatchObject({ type: "access_denied" });
  });

  it("warns when the token expires in less than 5 minutes", async () => {
    nextResponse = { access_token: "token-1", expires_in: 240, scope: "" };
    const tab = await openTab();

    await tab.signIn();

    expect(tab.getState().status).toBe("expiring");
    expect(tab.getToken()).toBe("token-1");
  });
});
