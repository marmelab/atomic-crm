import { toActivity } from "../activityLog";
import type { Db } from "./types";

export const finalize = (db: Db) => {
  // set contact status according to the latest note
  db.contact_notes
    .sort((a, b) => new Date(a.date).valueOf() - new Date(b.date).valueOf())
    .forEach((note) => {
      db.contacts[note.contact_id as number].status = note.status;
    });

  // log the creation of every record, as if it had been created in the app
  const getCompany = (record: { company_id?: number | string | null }) =>
    record.company_id == null
      ? undefined
      : db.companies[record.company_id as number];
  db.activity_log = [
    ...db.companies.map((record) =>
      toActivity({
        resource: "companies",
        action: "created",
        record,
        salesId: record.sales_id,
        date: record.created_at,
      }),
    ),
    ...db.contacts.map((record) =>
      toActivity({
        resource: "contacts",
        action: "created",
        record,
        related: { company: getCompany(record) },
        salesId: record.sales_id,
        date: record.first_seen,
      }),
    ),
    ...db.contact_notes.map((record) => {
      const contact = db.contacts[record.contact_id as number];
      return toActivity({
        resource: "contact_notes",
        action: "created",
        record,
        related: { contact, company: getCompany(contact) },
        salesId: record.sales_id,
        date: record.date,
      });
    }),
    ...db.deals.map((record) =>
      toActivity({
        resource: "deals",
        action: "created",
        record,
        related: { company: getCompany(record) },
        salesId: record.sales_id,
        date: record.created_at,
      }),
    ),
    ...db.deal_notes.map((record) => {
      const deal = db.deals[record.deal_id as number];
      return toActivity({
        resource: "deal_notes",
        action: "created",
        record,
        related: { deal, company: getCompany(deal) },
        salesId: record.sales_id,
        date: record.date,
      });
    }),
  ]
    // ids are chronological, like in the database
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((activity, id) => ({ ...activity, id }));
};
