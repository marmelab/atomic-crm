import { config } from "../../root/config";

/**
 * The Google client used for sign-in, Sheets, Drive and the Picker.
 * These are public identifiers, not secrets.
 */
export interface GoogleClientConfig {
  clientId: string;
  apiKey: string;
  /** The Cloud project number, used as the Picker app id */
  projectNumber: string;
  /** "default": ours, from the runtime config. "custom": the organization's own project */
  source: "default" | "custom";
}

const CUSTOM_CLIENT_KEY = "atomic-crm-sheets.client";
const INVITED_CLIENT_KEY = "atomic-crm-sheets.invited-client";
const INVITED_SPREADSHEET_KEY = "atomic-crm-sheets.invited-spreadsheet";

// Query parameters of an invitation link
const PARAMS = {
  spreadsheetId: "sheet",
  clientId: "client_id",
  apiKey: "api_key",
  projectNumber: "app_id",
} as const;

const CLIENT_ID_PATTERN = /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/;
const API_KEY_PATTERN = /^AIza[\w-]{35}$/;
const PROJECT_NUMBER_PATTERN = /^\d+$/;
const FILE_ID_PATTERN = /^[\w-]+$/;

/** Returns the message key of each invalid field */
export const validateClientConfig = (values: ClientIdentifiers) => ({
  clientId: CLIENT_ID_PATTERN.test(values.clientId)
    ? undefined
    : "crm.google_sheets.client.invalid_client_id",
  apiKey: API_KEY_PATTERN.test(values.apiKey)
    ? undefined
    : "crm.google_sheets.client.invalid_api_key",
  projectNumber: PROJECT_NUMBER_PATTERN.test(values.projectNumber)
    ? undefined
    : "crm.google_sheets.client.invalid_project_number",
});

const isValidClientConfig = (values: ClientIdentifiers) =>
  !Object.values(validateClientConfig(values)).some(Boolean);

/**
 * Saves the parameters of an invitation link (the spreadsheet to open, and the
 * client of an organization using its own Google project), then removes them
 * from the URL so they are neither bookmarked nor shared again by mistake.
 *
 * The client is never used as is: the user must confirm it first (see
 * acceptInvitedClient), as a link from an untrusted sender would make them
 * grant their CRM files to someone else's Google project.
 */
export const consumeInvitation = (): void => {
  const url = new URL(window.location.href);
  const params = url.searchParams;
  const spreadsheetId = params.get(PARAMS.spreadsheetId);
  const clientId = params.get(PARAMS.clientId);
  const apiKey = params.get(PARAMS.apiKey);
  const projectNumber = params.get(PARAMS.projectNumber);

  // Anyone can craft a link: values that don't look like Google identifiers
  // are dropped, so they never reach an API URL or the confirmation screen
  if (spreadsheetId && FILE_ID_PATTERN.test(spreadsheetId)) {
    localStorage.setItem(INVITED_SPREADSHEET_KEY, spreadsheetId);
  }
  const current = resolveClientConfig();
  if (
    clientId &&
    apiKey &&
    projectNumber &&
    isValidClientConfig({ clientId, apiKey, projectNumber }) &&
    (clientId !== current?.clientId ||
      apiKey !== current.apiKey ||
      projectNumber !== current.projectNumber)
  ) {
    localStorage.setItem(
      INVITED_CLIENT_KEY,
      JSON.stringify({ clientId, apiKey, projectNumber }),
    );
  }
  if (Object.values(PARAMS).some((param) => params.has(param))) {
    Object.values(PARAMS).forEach((param) => params.delete(param));
    window.history.replaceState(window.history.state, "", url.toString());
  }
};

/**
 * Returns the custom client if the organization set one, or our default client.
 * Returns undefined when neither exists (the user must enter their own).
 */
export const resolveClientConfig = (): GoogleClientConfig | undefined => {
  const custom = readClient(CUSTOM_CLIENT_KEY);
  if (custom) return { ...custom, source: "custom" };
  const { googleClientId, googleApiKey, googleProjectNumber } = config;
  if (googleClientId && googleApiKey && googleProjectNumber) {
    return {
      clientId: googleClientId,
      apiKey: googleApiKey,
      projectNumber: googleProjectNumber,
      source: "default",
    };
  }
  return undefined;
};

export type ClientIdentifiers = Omit<GoogleClientConfig, "source">;

export const saveCustomClientConfig = (client: ClientIdentifiers): void =>
  localStorage.setItem(CUSTOM_CLIENT_KEY, JSON.stringify(client));

export const clearCustomClientConfig = (): void =>
  localStorage.removeItem(CUSTOM_CLIENT_KEY);

/** The Google project of an invitation link, until the user accepts or declines it */
export const getInvitedClientConfig = (): ClientIdentifiers | undefined =>
  readClient(INVITED_CLIENT_KEY);

export const acceptInvitedClient = (): void => {
  const invited = getInvitedClientConfig();
  if (invited) saveCustomClientConfig(invited);
  declineInvitedClient();
};

export const declineInvitedClient = (): void =>
  localStorage.removeItem(INVITED_CLIENT_KEY);

const readClient = (key: string): ClientIdentifiers | undefined => {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (value?.clientId && value?.apiKey && value?.projectNumber) {
      return {
        clientId: String(value.clientId),
        apiKey: String(value.apiKey),
        projectNumber: String(value.projectNumber),
      };
    }
  } catch {
    // A corrupted value reads as no client (the default one, if any)
  }
  return undefined;
};

export const getInvitedSpreadsheetId = (): string | null =>
  localStorage.getItem(INVITED_SPREADSHEET_KEY);

export const clearInvitedSpreadsheetId = (): void =>
  localStorage.removeItem(INVITED_SPREADSHEET_KEY);

/**
 * The link a user shares with teammates. With a custom client, it also carries
 * the client identifiers, so teammates never have to type them.
 */
export const buildInvitationLink = (
  spreadsheetId: string,
  client: GoogleClientConfig,
): string => {
  const url = new URL(window.location.origin + window.location.pathname);
  url.searchParams.set(PARAMS.spreadsheetId, spreadsheetId);
  if (client.source === "custom") {
    url.searchParams.set(PARAMS.clientId, client.clientId);
    url.searchParams.set(PARAMS.apiKey, client.apiKey);
    url.searchParams.set(PARAMS.projectNumber, client.projectNumber);
  }
  return url.toString();
};
