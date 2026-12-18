import type { Identifier, RaRecord } from "ra-core";

import type { ConfigurationContextValue } from "../../root/ConfigurationContext";
import {
  CONFIGURATION_TAB,
  SCHEMA_VERSION,
  TAB_NAMES,
  TABS,
  type TabName,
} from "./schema";
import {
  computeDerivedFields,
  parseConfigurationTab,
  parseTab,
  serializeConfigurationTab,
  type SpreadsheetMeta,
} from "./serialization";
import type { RowUpdate, SheetsClient } from "./sheetsClient";

export class NotACrmSpreadsheetError extends Error {
  constructor() {
    super("This spreadsheet is not an Atomic CRM");
    this.name = "NotACrmSpreadsheetError";
  }
}

/** The user can only view the spreadsheet, and the CRM needs edit access */
export class ViewOnlyCrmError extends Error {
  constructor() {
    super("Atomic CRM needs edit access to this spreadsheet");
    this.name = "ViewOnlyCrmError";
  }
}

/**
 * The user has access through a group, a domain or a link, which Drive doesn't
 * tell apart from a removed teammate: the CRM needs them shared by email
 */
export class IndirectAccessCrmError extends Error {
  constructor() {
    super("Atomic CRM needs this spreadsheet shared with you by email");
    this.name = "IndirectAccessCrmError";
  }
}

export interface TabState {
  /** The numeric id of the tab, needed to delete rows */
  sheetId: number;
  headers: string[];
  rowById: Map<Identifier, number>;
}

/** Everything read from a CRM spreadsheet */
export interface Snapshot {
  /** One list of records per resource, ready for the in-memory engine */
  data: Record<TabName | "configuration", RaRecord[]>;
  tabs: Record<TabName, TabState>;
  config: Partial<ConfigurationContextValue>;
  meta: SpreadsheetMeta;
}

export const quoteTab = (tab: string) => `'${tab}'`;

/** 1 → A, 27 → AA */
export const columnLetter = (column: number): string => {
  let letters = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
};

/**
 * Reads the list of tabs, then every tab in a single request. The list is read
 * each time, as a teammate may add, delete or recreate a tab.
 */
export const readSpreadsheet = async (
  client: SheetsClient,
  spreadsheetId: string,
): Promise<Snapshot> => {
  const sheets = await client.getSheets(spreadsheetId);
  const titles = new Set(sheets.map((sheet) => sheet.title));
  if (!titles.has(CONFIGURATION_TAB)) throw new NotACrmSpreadsheetError();
  const tabs = TAB_NAMES.filter((tab) => titles.has(tab));
  const valueRanges = await client.batchGet(
    spreadsheetId,
    [CONFIGURATION_TAB, ...tabs].map(quoteTab),
  );
  const [configurationRange, ...tabRanges] = valueRanges;
  const { config, meta } = parseConfigurationTab(configurationRange?.values);
  if (meta.schemaVersion === undefined || Number.isNaN(meta.schemaVersion)) {
    throw new NotACrmSpreadsheetError();
  }

  const parsed = Object.fromEntries(
    TAB_NAMES.map((tab) => {
      const index = tabs.indexOf(tab);
      // A missing tab reads as empty, upgradeSpreadsheet adds it back
      return [
        tab,
        index === -1
          ? { headers: [], records: [], rowById: new Map() }
          : parseTab(tab, tabRanges[index]?.values),
      ];
    }),
  ) as Record<TabName, ReturnType<typeof parseTab>>;

  const data = computeDerivedFields(
    Object.fromEntries(
      TAB_NAMES.map((tab) => [tab, parsed[tab].records]),
    ) as Record<TabName, RaRecord[]>,
  );

  return {
    data: { ...data, configuration: [{ id: 1, config }] },
    tabs: Object.fromEntries(
      TAB_NAMES.map((tab) => [
        tab,
        {
          sheetId: sheets.find((sheet) => sheet.title === tab)?.sheetId ?? -1,
          headers: parsed[tab].headers,
          rowById: parsed[tab].rowById,
        },
      ]),
    ) as Record<TabName, TabState>,
    config,
    meta,
  };
};

/**
 * Opens a CRM spreadsheet: checks it is one, reads it, and upgrades its layout
 * if it comes from an older version of the app (never removing anything).
 */
export const openSpreadsheet = async (
  client: SheetsClient,
  spreadsheetId: string,
): Promise<Snapshot> => {
  const snapshot = await readSpreadsheet(client, spreadsheetId);
  if (!needsUpgrade(snapshot)) return snapshot;
  await upgradeSpreadsheet(client, spreadsheetId, snapshot);
  return readSpreadsheet(client, spreadsheetId);
};

const missingHeaders = (tab: TabName, headers: string[]) =>
  Object.keys(TABS[tab]).filter((field) => !headers.includes(field));

const needsUpgrade = (snapshot: Snapshot) =>
  (snapshot.meta.schemaVersion ?? 0) < SCHEMA_VERSION ||
  TAB_NAMES.some(
    (tab) => missingHeaders(tab, snapshot.tabs[tab].headers).length > 0,
  );

/** Adds the missing tabs and columns, at the end so that nothing moves */
const upgradeSpreadsheet = async (
  client: SheetsClient,
  spreadsheetId: string,
  snapshot: Snapshot,
): Promise<void> => {
  const missingTabs = TAB_NAMES.filter(
    (tab) => snapshot.tabs[tab].sheetId === -1,
  );
  if (missingTabs.length > 0) {
    await client.batchUpdate(
      spreadsheetId,
      missingTabs.map((title) => ({ addSheet: { properties: { title } } })),
    );
  }
  await client.batchUpdateValues(spreadsheetId, [
    ...TAB_NAMES.flatMap((tab) => {
      const { headers } = snapshot.tabs[tab];
      const missing = missingHeaders(tab, headers);
      return missing.length === 0
        ? []
        : [
            {
              range: `${quoteTab(tab)}!${columnLetter(headers.length + 1)}1`,
              values: [missing],
            },
          ];
    }),
    // Only for a new layout: rewriting the settings would also replace the
    // ones a user broke by hand, which read as empty.
    // ponytail: unreachable until SCHEMA_VERSION is bumped. The configuration
    // tab is protected (see createSpreadsheet), so this write then fails for a
    // teammate opening the CRM first: skip it for them (requestingUserCanEdit
    // of its protected range), and let the administrator record the version.
    ...((snapshot.meta.schemaVersion ?? 0) < SCHEMA_VERSION
      ? [
          {
            range: quoteTab(CONFIGURATION_TAB),
            values: serializeConfigurationTab(snapshot.config, {
              ...snapshot.meta,
              schemaVersion: SCHEMA_VERSION,
            }),
          },
        ]
      : []),
  ]);
};

const headerRow = (fields: string[]) => ({
  values: fields.map((field) => ({ userEnteredValue: { stringValue: field } })),
});

const toRowData = (rows: RowUpdate[]) =>
  rows.map((row) => ({
    values: row.map((cell) => ({
      userEnteredValue:
        typeof cell === "number"
          ? { numberValue: cell }
          : typeof cell === "boolean"
            ? { boolValue: cell }
            : { stringValue: cell ?? "" },
    })),
  }));

/**
 * Creates a new CRM in the user's Drive: a folder holding the spreadsheet and
 * an Attachments folder (sharing the folder shares the whole CRM). The user
 * owns it, which makes them the administrator of the CRM (see team.ts).
 */
export const createSpreadsheet = async (
  client: SheetsClient,
  name: string,
): Promise<{ spreadsheetId: string; folderId: string }> => {
  const [folder, me] = await Promise.all([
    client.createFolder(name),
    client.getAbout(),
  ]);
  const attachments = await client.createFolder("Attachments", folder.id);
  const { spreadsheetId, sheets } = await client.createSpreadsheet({
    properties: { title: name },
    sheets: [
      {
        properties: { title: CONFIGURATION_TAB },
        data: [
          {
            rowData: toRowData(
              serializeConfigurationTab(
                { title: name },
                {
                  schemaVersion: SCHEMA_VERSION,
                  attachmentsFolderId: attachments.id,
                },
              ),
            ),
          },
        ],
      },
      ...TAB_NAMES.map((tab) => ({
        properties: { title: tab },
        data: [{ rowData: [headerRow(Object.keys(TABS[tab]))] }],
      })),
    ],
  });
  // Like in the Supabase edition, only the administrator changes the settings:
  // the configuration tab is protected, only its creator (and the Drive owner)
  // can edit it
  const { properties: configuration } = sheets.find(
    ({ properties }) => properties.title === CONFIGURATION_TAB,
  )!;
  await client.batchUpdate(spreadsheetId, [
    {
      addProtectedRange: {
        protectedRange: {
          range: { sheetId: configuration.sheetId },
          description: "Atomic CRM settings: only the administrator edits them",
          editors: { users: [me.emailAddress] },
        },
      },
    },
  ]);
  const { parents = [] } = await client.getFile(spreadsheetId, "parents");
  await client.moveFile(spreadsheetId, folder.id, parents);
  return { spreadsheetId, folderId: folder.id };
};
