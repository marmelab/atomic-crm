import { vi } from "vitest";

import type { GoogleProfile } from "@/components/atomic-crm/providers/googleSheets/googleSession";

const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

export const ANN: GoogleProfile = {
  sub: "google-ann",
  email: "ann@acme.com",
  name: "Ann Smith",
  given_name: "Ann",
  family_name: "Smith",
};

export const BOB: GoogleProfile = {
  sub: "google-bob",
  email: "bob@acme.com",
  name: "Bob Doe",
  given_name: "Bob",
  family_name: "Doe",
};

/**
 * Stubs Google Identity Services and Google's userinfo endpoint. The sign-in
 * popup answers at once with `popup.response` (or fails with `popup.error`),
 * for the Google account `popup.account`. Change them before a sign-in.
 */
export const stubGoogleIdentityServices = () => {
  const popup: {
    response: Partial<google.accounts.oauth2.TokenResponse>;
    /** A popup error, e.g. "popup_closed", instead of a response */
    error?: string;
    grantedAllScopes: boolean;
    account: GoogleProfile;
  } = {
    response: { access_token: "token-1", expires_in: 3600, scope: "" },
    grantedAllScopes: true,
    account: ANN,
  };

  vi.stubGlobal("google", {
    accounts: {
      oauth2: {
        initTokenClient: (
          config: google.accounts.oauth2.TokenClientConfig,
        ) => ({
          requestAccessToken: () =>
            popup.error
              ? config.error_callback?.({ type: popup.error })
              : config.callback(
                  popup.response as google.accounts.oauth2.TokenResponse,
                ),
        }),
        hasGrantedAllScopes: () => popup.grantedAllScopes,
      },
    },
  });

  const realFetch = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input) === USERINFO_URL
        ? Response.json(popup.account)
        : realFetch(input, init),
  );

  return popup;
};
