import { i18nProvider } from "../commons/i18nProvider";
import type { GoogleClientConfig } from "./clientConfig";

const GIS_URL = "https://accounts.google.com/gsi/client";

export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
// Non-sensitive scopes only: access to the files this app created or the user
// opened with it. Never the whole Drive.
const SCOPES = [DRIVE_FILE_SCOPE, "openid", "email", "profile"].join(" ");

/** How long before expiry the user is asked to stay signed in */
export const EXPIRY_WARNING_MS = 5 * 60 * 1000;

const TOKEN_KEY_PREFIX = "atomic-crm-sheets.token.";

/** The localStorage keys of the offline cache of each CRM, cleared on sign-out */
export const CACHE_KEY_PREFIX = "atomic-crm-sheets.cache.";

/** Forgets the tokens of every Google client, so none is reused after a client change */
export const clearStoredTokens = () =>
  Object.keys(sessionStorage)
    .filter((key) => key.startsWith(TOKEN_KEY_PREFIX))
    .forEach((key) => sessionStorage.removeItem(key));

const scripts = new Map<string, Promise<void>>();

export const loadScript = (src: string): Promise<void> => {
  let promise = scripts.get(src);
  if (!promise) {
    promise = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        scripts.delete(src);
        reject(
          new Error(
            i18nProvider.translate("crm.google_sheets.errors.script_load", {
              src,
            }),
          ),
        );
      };
      document.head.appendChild(script);
    });
    scripts.set(src, promise);
  }
  return promise;
};

/** The sign-in errors with a translated message of our own, more helpful than Google's */
const EXPLAINED_SIGN_IN_ERRORS = [
  "popup_closed",
  "popup_failed_to_open",
  "access_denied",
  "missing_scopes",
  "wrong_account",
];

export class GoogleSignInError extends Error {
  /**
   * @param type a GIS error (e.g. "access_denied") or popup error ("popup_closed",
   * "popup_failed_to_open"), "missing_scopes" when the user unticked a permission,
   * or "wrong_account" when they chose another account than the open CRM's
   * @param googleMessage the message of Google, shown for the other errors
   */
  constructor(
    readonly type: string,
    googleMessage?: string,
  ) {
    super(
      EXPLAINED_SIGN_IN_ERRORS.includes(type)
        ? i18nProvider.translate(`crm.google_sheets.sign_in.${type}`, {
            origin: window.location.origin,
          })
        : (googleMessage ?? type),
    );
    this.name = "GoogleSignInError";
  }
}

interface StoredToken {
  accessToken: string;
  expiresAt: number;
  /** The Google account of the token */
  sub: string;
}

export interface GoogleSessionState {
  accessToken?: string;
  expiresAt?: number;
  status: "signed-out" | "signed-in" | "expiring" | "expired";
}

type Message =
  | { type: "token-request" }
  | { type: "token"; token: StoredToken }
  | { type: "sign-out" };

const computeState = (token: StoredToken | undefined): GoogleSessionState => {
  if (!token) return { status: "signed-out" };
  const remaining = token.expiresAt - Date.now();
  const status =
    remaining <= 0
      ? "expired"
      : remaining <= EXPIRY_WARNING_MS
        ? "expiring"
        : "signed-in";
  return {
    status,
    expiresAt: token.expiresAt,
    accessToken: status === "expired" ? undefined : token.accessToken,
  };
};

/**
 * The Google sign-in of one browser tab, for one Google client.
 *
 * Google Identity Services gives a 1-hour access token and no refresh token
 * without a backend, and requires a user click for each new token. So:
 * - the token is kept in sessionStorage, to survive a reload of the tab;
 * - tabs share it over a BroadcastChannel: a new tab asks the others, and a
 *   renewal or sign-out in one tab applies to all of them;
 * - state becomes "expiring" 5 minutes before expiry, for the UI to ask the
 *   user to stay signed in;
 * - a tab only takes the tokens of its own Google account, so that a CRM
 *   never runs with the token of another account.
 */
export const createGoogleSession = async (client: GoogleClientConfig) => {
  if (typeof google === "undefined" || !google.accounts?.oauth2) {
    await loadScript(GIS_URL);
  }
  const storageKey = `${TOKEN_KEY_PREFIX}${client.clientId}`;
  const channel = new BroadcastChannel(
    `atomic-crm-sheets.session.${client.clientId}`,
  );
  const listeners = new Set<() => void>();
  const timers: ReturnType<typeof setTimeout>[] = [];
  let token = readToken(storageKey);
  let state = computeState(token);
  // The account of the last token, kept after a sign-out from another tab, as
  // a CRM with unsaved changes stays open (see SessionGate)
  let account = token?.sub;
  let pending:
    | {
        resolve: () => void;
        reject: (error: Error) => void;
        /** The account the token must be for, if any */
        account?: string;
      }
    | undefined;

  const notify = () => {
    state = computeState(token);
    listeners.forEach((listener) => listener());
  };

  const setToken = (next: StoredToken | undefined, broadcast: boolean) => {
    token = next;
    if (next) {
      account = next.sub;
      sessionStorage.setItem(storageKey, JSON.stringify(next));
    } else {
      sessionStorage.removeItem(storageKey);
    }
    if (broadcast) {
      channel.postMessage(
        next ? { type: "token", token: next } : { type: "sign-out" },
      );
    }
    timers.splice(0).forEach(clearTimeout);
    if (next) {
      const remaining = next.expiresAt - Date.now();
      timers.push(setTimeout(notify, remaining - EXPIRY_WARNING_MS));
      timers.push(setTimeout(notify, remaining));
    }
    notify();
  };

  channel.onmessage = ({ data }: MessageEvent<Message>) => {
    if (data.type === "token-request" && state.accessToken && token) {
      channel.postMessage({ type: "token", token });
    } else if (
      data.type === "token" &&
      data.token.accessToken !== token?.accessToken &&
      data.token.expiresAt >= (token?.expiresAt ?? 0) &&
      (account === undefined || data.token.sub === account)
    ) {
      setToken(data.token, false);
    } else if (data.type === "sign-out") {
      setToken(undefined, false);
    }
  };

  const tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: client.clientId,
    scope: SCOPES,
    callback: (response) => {
      const request = pending;
      pending = undefined;
      if (response.error) {
        request?.reject(
          new GoogleSignInError(response.error, response.error_description),
        );
        return;
      }
      if (
        !google.accounts.oauth2.hasGrantedAllScopes(response, DRIVE_FILE_SCOPE)
      ) {
        request?.reject(new GoogleSignInError("missing_scopes"));
        return;
      }
      const expiresAt = Date.now() + Number(response.expires_in) * 1000;
      // The token response doesn't tell the account: ask Google
      fetchGoogleProfile(response.access_token)
        .then(({ sub }) => {
          if (request?.account !== undefined && sub !== request.account) {
            throw new GoogleSignInError("wrong_account");
          }
          setToken(
            { accessToken: response.access_token, expiresAt, sub },
            true,
          );
          request?.resolve();
        })
        .catch((error: Error) => request?.reject(error));
    },
    error_callback: (error) => {
      pending?.reject(new GoogleSignInError(error.type, error.message));
      pending = undefined;
    },
  });

  if (!state.accessToken) {
    // A sibling tab may hold a valid token: ask for it before showing the sign-in screen
    channel.postMessage({ type: "token-request" });
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  // Schedules the expiry notifications of a token read from sessionStorage
  if (token) setToken(token, false);

  return {
    client,
    getState: () => state,
    /** The access token, or undefined when signed out or expired */
    getToken: () => state.accessToken,
    /**
     * Opens Google's popup. Must be called from a click: browsers block popups otherwise.
     * With an account (the one of the open CRM), an already-consented user just
     * sees the popup close, and a sign-in with another account is refused.
     */
    signIn: ({
      account,
      prompt = "",
    }: {
      account?: Pick<GoogleProfile, "sub" | "email">;
      prompt?: string;
    } = {}) =>
      new Promise<void>((resolve, reject) => {
        pending = { resolve, reject, account: account?.sub };
        tokenClient.requestAccessToken({ prompt, login_hint: account?.email });
      }),
    signOut: () => {
      account = undefined;
      setToken(undefined, true);
      // On a shared computer, the CRM data must not outlive the session
      Object.keys(localStorage)
        .filter((key) => key.startsWith(CACHE_KEY_PREFIX))
        .forEach((key) => localStorage.removeItem(key));
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose: () => {
      timers.splice(0).forEach(clearTimeout);
      channel.close();
    },
  };
};

export type GoogleSession = Awaited<ReturnType<typeof createGoogleSession>>;

const readToken = (storageKey: string): StoredToken | undefined => {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (
      typeof value?.accessToken === "string" &&
      value.expiresAt > 0 &&
      typeof value.sub === "string"
    ) {
      return value;
    }
  } catch {
    // A corrupted value means signed out
  }
  return undefined;
};

export interface GoogleProfile {
  /** Stable Google account id */
  sub: string;
  email: string;
  name: string;
  given_name?: string;
  family_name?: string;
  picture?: string;
}

export const fetchGoogleProfile = async (
  accessToken: string,
): Promise<GoogleProfile> => {
  const response = await fetch(
    "https://openidconnect.googleapis.com/v1/userinfo",
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!response.ok) {
    throw new Error(
      i18nProvider.translate("crm.google_sheets.errors.profile_load", {
        status: response.status,
      }),
    );
  }
  return response.json();
};
