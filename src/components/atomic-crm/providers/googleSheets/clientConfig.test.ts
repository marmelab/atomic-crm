import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  acceptInvitedClient,
  buildInvitationLink,
  clearInvitedSpreadsheetId,
  consumeInvitation,
  declineInvitedClient,
  getInvitedClientConfig,
  getInvitedSpreadsheetId,
  resolveClientConfig,
  saveCustomClientConfig,
} from "./clientConfig";

// Hoisted: config is read once, when the imports above load.
vi.hoisted(() => {
  window._atomicCrmConfig = {
    googleClientId: "1-default.apps.googleusercontent.com",
    googleApiKey: "AIzaDefault",
    googleProjectNumber: "1",
  };
});

const customClient = {
  clientId: "2-acme.apps.googleusercontent.com",
  apiKey: `AIza${"Acme".padEnd(35, "0")}`,
  projectNumber: "2",
};

describe("clientConfig", () => {
  let initialUrl: string;

  beforeEach(() => {
    initialUrl = window.location.href;
    localStorage.clear();
  });

  afterEach(() => {
    window.history.replaceState(null, "", initialUrl);
    localStorage.clear();
  });

  it("uses our default client when the organization has none", () => {
    expect(resolveClientConfig()).toEqual({
      clientId: "1-default.apps.googleusercontent.com",
      apiKey: "AIzaDefault",
      projectNumber: "1",
      source: "default",
    });
  });

  it("prefers the organization's own client over the default one", () => {
    saveCustomClientConfig(customClient);

    expect(resolveClientConfig()).toEqual({
      ...customClient,
      source: "custom",
    });
  });

  it("falls back to the default client when the saved one is corrupted", () => {
    localStorage.setItem("atomic-crm-sheets.client", "{not json");

    expect(resolveClientConfig()?.source).toBe("default");
  });

  it("saves an invitation, then removes its parameters from the URL", () => {
    window.history.replaceState(
      null,
      "",
      `?sheet=abc&client_id=2-acme.apps.googleusercontent.com&api_key=${customClient.apiKey}&app_id=2&lang=fr`,
    );

    consumeInvitation();

    expect(getInvitedSpreadsheetId()).toBe("abc");
    expect(getInvitedClientConfig()).toEqual(customClient);
    expect(window.location.search).toBe("?lang=fr");
  });

  it("uses the Google project of an invitation only once the user accepts it", () => {
    window.history.replaceState(
      null,
      "",
      `?sheet=abc&client_id=2-acme.apps.googleusercontent.com&api_key=${customClient.apiKey}&app_id=2`,
    );

    consumeInvitation();
    expect(resolveClientConfig()?.source).toBe("default");

    acceptInvitedClient();
    expect(resolveClientConfig()).toEqual({
      ...customClient,
      source: "custom",
    });
    expect(getInvitedClientConfig()).toBeUndefined();
  });

  it("keeps the current client when the user declines the invitation's project", () => {
    window.history.replaceState(
      null,
      "",
      `?client_id=2-acme.apps.googleusercontent.com&api_key=${customClient.apiKey}&app_id=2`,
    );

    consumeInvitation();
    declineInvitedClient();

    expect(resolveClientConfig()?.source).toBe("default");
    expect(getInvitedClientConfig()).toBeUndefined();
  });

  it("doesn't ask again about the Google project already in use", () => {
    saveCustomClientConfig(customClient);
    window.history.replaceState(
      null,
      "",
      `?sheet=abc&client_id=2-acme.apps.googleusercontent.com&api_key=${customClient.apiKey}&app_id=2`,
    );

    consumeInvitation();

    expect(getInvitedClientConfig()).toBeUndefined();
  });

  it("ignores the parameters of an invitation link that are not Google identifiers", () => {
    window.history.replaceState(
      null,
      "",
      `?sheet=abc%2Fpermissions%3F&client_id=2-acme.apps.googleusercontent.com&api_key=${customClient.apiKey}&app_id=Acme%20IT%20(verified)`,
    );

    consumeInvitation();

    expect(getInvitedSpreadsheetId()).toBeNull();
    expect(getInvitedClientConfig()).toBeUndefined();
    expect(window.location.search).toBe("");
  });

  it("keeps the current client when the invitation carries none", () => {
    window.history.replaceState(null, "", "?sheet=abc");

    consumeInvitation();

    expect(getInvitedSpreadsheetId()).toBe("abc");
    expect(resolveClientConfig()?.source).toBe("default");
    clearInvitedSpreadsheetId();
    expect(getInvitedSpreadsheetId()).toBeNull();
  });

  it("puts the client in the invitation link only for a custom client", () => {
    const defaultLink = new URL(
      buildInvitationLink("abc", resolveClientConfig()!),
    );
    expect([...defaultLink.searchParams.keys()]).toEqual(["sheet"]);

    const customLink = new URL(
      buildInvitationLink("abc", { ...customClient, source: "custom" }),
    );
    expect(Object.fromEntries(customLink.searchParams)).toEqual({
      sheet: "abc",
      client_id: customClient.clientId,
      api_key: customClient.apiKey,
      app_id: customClient.projectNumber,
    });
  });
});
