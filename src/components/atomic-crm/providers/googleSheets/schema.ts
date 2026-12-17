/**
 * Layout of a CRM spreadsheet: one tab per resource, row 1 holds the column
 * names, then one row per record. Columns mirror the tables of
 * supabase/schemas/01_tables.sql. The fields computed by the database views
 * (nb_contacts, nb_deals, nb_tasks, company_name) are not stored: they are
 * recomputed after each load (see serialization.ts). The team is the people
 * the spreadsheet is shared with (see team.ts): the sales tab only keeps the
 * name of everyone who was in it, and sale ids (in sales_id columns too) are
 * Drive permission ids.
 *
 * When adding a field to a resource, add its column here too.
 */

/** Bump it when the layout changes, and handle the upgrade in upgradeSpreadsheet */
export const SCHEMA_VERSION = 1;

/**
 * How a cell is stored. "json" holds an object, "array" a JSON array (an empty
 * cell reads as []). Dates are ISO 8601 strings.
 */
export type FieldType = "string" | "number" | "boolean" | "json" | "array";

export const TABS = {
  companies: {
    id: "number",
    created_at: "string",
    name: "string",
    sector: "string",
    size: "number",
    linkedin_url: "string",
    website: "string",
    phone_number: "string",
    address: "string",
    zipcode: "string",
    city: "string",
    state_abbr: "string",
    country: "string",
    sales_id: "string",
    context_links: "array",
    description: "string",
    revenue: "string",
    tax_identifier: "string",
    logo: "json",
  },
  contacts: {
    id: "number",
    first_name: "string",
    last_name: "string",
    gender: "string",
    title: "string",
    background: "string",
    avatar: "json",
    first_seen: "string",
    last_seen: "string",
    has_newsletter: "boolean",
    status: "string",
    tags: "array",
    company_id: "number",
    sales_id: "string",
    linkedin_url: "string",
    email_jsonb: "array",
    phone_jsonb: "array",
  },
  contact_notes: {
    id: "number",
    contact_id: "number",
    text: "string",
    date: "string",
    sales_id: "string",
    status: "string",
    attachments: "array",
  },
  deals: {
    id: "number",
    name: "string",
    company_id: "number",
    contact_ids: "array",
    categories: "array",
    stage: "string",
    description: "string",
    amount: "number",
    created_at: "string",
    updated_at: "string",
    archived_at: "string",
    expected_closing_date: "string",
    sales_id: "string",
    index: "number",
  },
  deal_notes: {
    id: "number",
    deal_id: "number",
    type: "string",
    text: "string",
    date: "string",
    sales_id: "string",
    attachments: "array",
  },
  /** No administrator or disabled column: they come from Drive (see team.ts) */
  sales: {
    id: "string",
    first_name: "string",
    last_name: "string",
    email: "string",
    avatar: "json",
  },
  tags: {
    id: "number",
    name: "string",
    color: "string",
  },
  tasks: {
    id: "number",
    contact_id: "number",
    type: "string",
    text: "string",
    due_date: "string",
    done_date: "string",
    sales_id: "string",
    created_at: "string",
  },
} as const satisfies Record<string, Record<string, FieldType>>;

export type TabName = keyof typeof TABS;

export const TAB_NAMES = Object.keys(TABS) as TabName[];

export const isTabName = (resource: string): resource is TabName =>
  Object.hasOwn(TABS, resource);

/**
 * The configuration tab holds key/value rows: one row per setting of the
 * Settings page (title, deal stages...), plus the technical keys below.
 */
export const CONFIGURATION_TAB = "configuration";
export const SCHEMA_VERSION_KEY = "schema_version";
export const ATTACHMENTS_FOLDER_KEY = "attachments_folder_id";
