import type { Identifier } from "ra-core";

import type {
  Activity,
  ActivityEntity,
  Company,
  Contact,
  Deal,
} from "../../types";

/** The resources whose creations and deletions are logged, and their foreign key in the log */
export const activityResources = {
  companies: { entity: "company", foreignKey: "company_id" },
  contacts: { entity: "contact", foreignKey: "contact_id" },
  contact_notes: { entity: "contactNote", foreignKey: "contact_note_id" },
  deals: { entity: "deal", foreignKey: "deal_id" },
  deal_notes: { entity: "dealNote", foreignKey: "deal_note_id" },
} as const satisfies Record<
  string,
  { entity: ActivityEntity; foreignKey: keyof Activity }
>;

export type ActivityResource = keyof typeof activityResources;

const getContactName = (contact?: Pick<Contact, "first_name" | "last_name">) =>
  [contact?.first_name, contact?.last_name].filter(Boolean).join(" ") || null;

/**
 * Build an activity log entry, like the log_activity() trigger of the Supabase schema:
 * the names are copied, and a deleted record is not referenced anymore.
 *
 * @param related The parents of the record: the contact or the deal of a note, and their company
 */
export const toActivity = ({
  resource,
  action,
  record,
  related = {},
  salesId,
  date,
}: {
  resource: ActivityResource;
  action: "created" | "deleted";
  record: any;
  related?: {
    company?: Pick<Company, "id" | "name">;
    contact?: Pick<Contact, "id" | "first_name" | "last_name">;
    deal?: Pick<Deal, "id" | "name">;
  };
  salesId?: Identifier | null;
  date: string;
}): Omit<Activity, "id"> => {
  const { entity, foreignKey } = activityResources[resource];
  const { company, contact, deal } = related;
  return {
    type: `${entity}.${action}`,
    date,
    sales_id: salesId ?? null,
    company_id: company?.id ?? null,
    company_name:
      resource === "companies" ? record.name : (company?.name ?? null),
    contact_id: contact?.id ?? null,
    contact_name: getContactName(resource === "contacts" ? record : contact),
    deal_id: deal?.id ?? null,
    deal_name: resource === "deals" ? record.name : (deal?.name ?? null),
    contact_note_id: null,
    deal_note_id: null,
    [foreignKey]: action === "created" ? record.id : null,
  };
};
