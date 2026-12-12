import type { Identifier, RaRecord } from "ra-core";

import type { ConfigurationContextValue } from "../../root/ConfigurationContext";
import { defaultConfiguration } from "../../root/defaultConfiguration";
import { i18nProvider } from "../commons/i18nProvider";
import {
  ATTACHMENTS_FOLDER_KEY,
  SCHEMA_VERSION_KEY,
  TABS,
  type FieldType,
  type TabName,
} from "./schema";
import type { CellValue, Row, RowUpdate } from "./sheetsClient";

/** Google Sheets refuses cells longer than this */
export const MAX_CELL_LENGTH = 50_000;

export interface ParsedTab {
  /** The column names, in the sheet order (users may reorder or add columns) */
  headers: string[];
  records: RaRecord[];
  /** The sheet row number (1-based, the header is row 1) of each record */
  rowById: Map<Identifier, number>;
}

const warn = (where: string, message: string) =>
  console.warn(`[Google Sheets] ${where}: ${message}`);

const emptyValue = (type: FieldType) => (type === "array" ? [] : null);

/**
 * Reads a cell. A cell broken by a manual edit is logged and read as empty:
 * it must never crash a list.
 */
export const parseCell = (
  value: CellValue | undefined,
  type: FieldType,
  where: string,
): unknown => {
  if (value === undefined || value === "") return emptyValue(type);
  switch (type) {
    case "string":
      return String(value);
    case "number": {
      const number = typeof value === "number" ? value : Number(value);
      if (Number.isNaN(number)) {
        warn(where, `"${value}" is not a number`);
        return null;
      }
      return number;
    }
    case "boolean": {
      if (typeof value === "boolean") return value;
      const text = String(value).trim().toLowerCase();
      if (["true", "1", "yes"].includes(text)) return true;
      if (["false", "0", "no"].includes(text)) return false;
      warn(where, `"${value}" is not a boolean`);
      return null;
    }
    case "json":
    case "array": {
      try {
        const parsed = JSON.parse(String(value));
        if (type === "array" && !Array.isArray(parsed)) {
          throw new Error("not a list");
        }
        return parsed;
      } catch {
        warn(where, `invalid ${type === "array" ? "list" : "JSON"} value`);
        return emptyValue(type);
      }
    }
  }
};

export const serializeCell = (value: unknown, type: FieldType): CellValue => {
  if (value === null || value === undefined) return "";
  let cell: CellValue;
  if (type === "json" || type === "array") {
    cell = JSON.stringify(value);
  } else if (typeof value === "number" || typeof value === "boolean") {
    cell = value;
  } else {
    cell = String(value);
  }
  if (typeof cell === "string" && cell.length > MAX_CELL_LENGTH) {
    throw new Error(
      i18nProvider.translate("crm.google_sheets.errors.cell_too_large", {
        length: cell.length,
        max: MAX_CELL_LENGTH,
      }),
    );
  }
  return cell;
};

/**
 * Reads a resource tab. Columns are matched by their header, so their order
 * doesn't matter, and extra columns added by users are kept on the records.
 * Rows without an id, and rows repeating an id, are skipped with a warning.
 */
export const parseTab = (tab: TabName, rows: Row[] = []): ParsedTab => {
  const [headerRow = [], ...dataRows] = rows;
  const headers = headerRow.map((header) => String(header).trim());
  const fields: Record<string, FieldType> = TABS[tab];
  const records: RaRecord[] = [];
  const rowById = new Map<Identifier, number>();

  dataRows.forEach((row, index) => {
    const rowNumber = index + 2;
    if (row.every((cell) => cell === "" || cell === undefined)) return;
    const record: Record<string, unknown> = Object.fromEntries(
      Object.entries(fields).map(([field, type]) => [field, emptyValue(type)]),
    );
    headers.forEach((header, column) => {
      if (!header) return;
      const type = fields[header];
      record[header] = type
        ? parseCell(row[column], type, `${tab}!${header}${rowNumber}`)
        : (row[column] ?? null);
    });
    const id = record.id as Identifier | null;
    if (id == null) {
      warn(`${tab}!${rowNumber}`, "row skipped, it has no id");
      return;
    }
    if (rowById.has(id)) {
      warn(`${tab}!${rowNumber}`, `row skipped, id ${id} is already used`);
      return;
    }
    rowById.set(id, rowNumber);
    records.push(record as RaRecord);
  });

  return { headers, records, rowById };
};

/**
 * Writes a row. The columns the app doesn't know (added by users, maybe holding
 * formulas) are null, so the spreadsheet keeps what they hold.
 */
export const serializeRow = (
  tab: TabName,
  headers: string[],
  record: Record<string, unknown>,
): RowUpdate => {
  const fields: Record<string, FieldType | undefined> = TABS[tab];
  return headers.map((header) => {
    const type = fields[header];
    return type ? serializeCell(record[header], type) : null;
  });
};

export interface SpreadsheetMeta {
  schemaVersion?: number;
  attachmentsFolderId?: string;
}

const TECHNICAL_KEYS = [SCHEMA_VERSION_KEY, ATTACHMENTS_FOLDER_KEY];

/**
 * Reads the configuration tab: key/value rows. Lists and objects are stored as
 * JSON, plain strings as they are, so that a title stays readable in the sheet.
 */
export const parseConfigurationTab = (
  rows: Row[] = [],
): { config: Partial<ConfigurationContextValue>; meta: SpreadsheetMeta } => {
  const config: Record<string, unknown> = {};
  const meta: SpreadsheetMeta = {};
  rows.slice(1).forEach(([key, value], index) => {
    if (key === undefined || key === "") return;
    const name = String(key).trim();
    if (name === SCHEMA_VERSION_KEY) {
      meta.schemaVersion = Number(value);
    } else if (name === ATTACHMENTS_FOLDER_KEY) {
      meta.attachmentsFolderId = value ? String(value) : undefined;
    } else if (
      typeof value === "string" &&
      // A text setting stays text, even "[Acme] CRM"
      typeof defaultConfiguration[name as keyof ConfigurationContextValue] !==
        "string" &&
      /^\s*[[{]/.test(value)
    ) {
      config[name] = parseCell(value, "json", `configuration!B${index + 2}`);
    } else {
      config[name] = value === "" ? undefined : value;
    }
  });
  return { config: config as Partial<ConfigurationContextValue>, meta };
};

export const serializeConfigurationTab = (
  config: Partial<ConfigurationContextValue>,
  meta: SpreadsheetMeta,
): Row[] => [
  ["key", "value"],
  [SCHEMA_VERSION_KEY, meta.schemaVersion ?? ""],
  [ATTACHMENTS_FOLDER_KEY, meta.attachmentsFolderId ?? ""],
  ...Object.entries(config)
    .filter(([key]) => !TECHNICAL_KEYS.includes(key))
    .map(([key, value]): Row => [
      key,
      serializeCell(value, typeof value === "string" ? "string" : "json"),
    ]),
];

type Data = Partial<Record<TabName, RaRecord[]>>;

/**
 * Computes the fields that the Supabase views (companies_summary,
 * contacts_summary) compute in SQL, and which the spreadsheet doesn't store.
 */
export const computeDerivedFields = <T extends Data>(data: T): T => {
  const countBy = (records: RaRecord[] = [], field: string) =>
    records.reduce((counts, record) => {
      const key = record[field];
      if (key != null) counts.set(key, (counts.get(key) ?? 0) + 1);
      return counts;
    }, new Map<Identifier, number>());

  const contactsByCompany = countBy(data.contacts, "company_id");
  const dealsByCompany = countBy(data.deals, "company_id");
  const openTasksByContact = countBy(
    data.tasks?.filter((task) => !task.done_date),
    "contact_id",
  );
  const companyNames = new Map(
    (data.companies ?? []).map((company) => [company.id, company.name]),
  );

  return {
    ...data,
    companies: data.companies?.map((company) => ({
      ...company,
      nb_contacts: contactsByCompany.get(company.id) ?? 0,
      nb_deals: dealsByCompany.get(company.id) ?? 0,
    })),
    contacts: data.contacts?.map((contact) => ({
      ...contact,
      company_name: companyNames.get(contact.company_id) ?? null,
      nb_tasks: openTasksByContact.get(contact.id) ?? 0,
    })),
  };
};
