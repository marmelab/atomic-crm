import { supabaseAdmin } from "../_shared/supabaseAdmin.ts";
import type { Attachment } from "./extractAndUploadAttachments.ts";
import { MAIL_PROVIDERS } from "./mailProvider.const.ts";

const escapeMarkdown = (text: string) => text.replace(/[\\`*_[\]<>]/g, "\\$&");

const linkList = (
  resource: "contacts" | "companies",
  records: { id: number; label?: string }[],
) =>
  records
    .map(
      ({ id, label }) =>
        `[${escapeMarkdown(label || `#${id}`)}](#/${resource}/${id}/show)`,
    )
    .join(", ");

export const getOrCreateCompanyFromDomain = async ({
  domain,
  salesId,
  companyName,
  website,
  warnings = [],
}: {
  domain: string;
  salesId: number;
  companyName: string;
  website: string;
  warnings?: string[];
}) => {
  if (MAIL_PROVIDERS.includes(domain)) {
    // We don't want to create companies for generic mail providers, as they are not really companies and it would pollute the database with useless entries.
    return null;
  }

  // Check if the company already exists
  // One eq() per value, which encodes it: the domain comes from the email, so it
  // must not be interpolated into an or() filter.
  const lookups = await Promise.all(
    (
      [
        ["website", website],
        ["name", companyName],
        ["name", domain],
      ] as const
    ).map(([column, value]) =>
      supabaseAdmin.from("companies").select("*").eq(column, value),
    ),
  );
  const fetchCompanyError = lookups.find(({ error }) => error)?.error;
  if (fetchCompanyError) {
    throw new Error(
      `Could not fetch companies from database, name: ${domain}, error: ${fetchCompanyError.message}`,
    );
  }

  // A company can match several lookups
  const companiesById = new Map(
    lookups
      .flatMap(({ data }) => data ?? [])
      .map((company) => [company.id, company]),
  );
  const matchingCompanies = [...companiesById.values()].sort(
    (a, b) => a.id - b.id,
  );

  const [existingCompany, ...otherCompanies] = matchingCompanies;
  if (existingCompany) {
    if (otherCompanies.length > 0) {
      const others = linkList(
        "companies",
        otherCompanies.map((company: { id: number; name: string }) => ({
          id: company.id,
          label: company.name,
        })),
      );
      warnings.push(
        `When this email arrived, it matched ${matchingCompanies.length} companies. The new contact was linked to ${linkList("companies", [{ id: existingCompany.id, label: existingCompany.name }])}. Other matches: ${others}. You can change the company by editing the contact.`,
      );
    }
    return existingCompany;
  }

  const { data: newCompanies, error: createCompanyError } = await supabaseAdmin
    .from("companies")
    .insert({ name: companyName, sales_id: salesId, website })
    .select();
  if (createCompanyError) {
    throw new Error(
      `Could not create company in database, domain: ${domain}, error: ${createCompanyError.message}`,
    );
  }
  return newCompanies[0];
};

export const getOrCreateContactFromEmailInfo = async ({
  email,
  firstName,
  lastName,
  salesId,
  domain,
  companyName,
  website,
  warnings = [],
}: {
  email: string;
  firstName: string;
  lastName: string;
  salesId: number;
  domain: string;
  companyName: string;
  website: string;
  warnings?: string[];
}) => {
  // Check if the contact already exists
  const { data: matchingContacts, error: fetchContactError } =
    await supabaseAdmin
      .from("contacts")
      .select("*")
      .contains("email_jsonb", JSON.stringify([{ email }]))
      .order("id", { ascending: true });
  if (fetchContactError) {
    throw new Error(
      `Could not fetch contact from database, email: ${email}, error: ${fetchContactError.message}`,
    );
  }

  const [existingContact, ...otherContacts] = matchingContacts ?? [];
  if (existingContact) {
    if (otherContacts.length > 0) {
      const others = linkList(
        "contacts",
        otherContacts.map(
          (contact: {
            id: number;
            first_name: string | null;
            last_name: string | null;
          }) => ({
            id: contact.id,
            label: [contact.first_name, contact.last_name]
              .filter(Boolean)
              .join(" "),
          }),
        ),
      );
      warnings.push(
        `When this email arrived, its address matched ${matchingContacts.length} contacts. It was added to this one. Other matches: ${others}. You can merge them with the Merge button on the contact page.`,
      );
    }
    return existingContact;
  }

  const company = await getOrCreateCompanyFromDomain({
    domain,
    salesId,
    companyName,
    website,
    warnings,
  });

  // Create the contact
  const { data: newContacts, error: createContactError } = await supabaseAdmin
    .from("contacts")
    .insert({
      first_name: firstName,
      last_name: lastName,
      email_jsonb: [{ email, type: "Work" }],
      company_id: company ? company.id : null,
      sales_id: salesId,
      first_seen: new Date(),
      last_seen: new Date(),
      tags: [],
    })
    .select();
  if (createContactError || !newContacts[0]) {
    throw new Error(
      `Could not create contact in database, email: ${email}, error: ${createContactError?.message}`,
    );
  }
  return newContacts[0];
};

export const findActiveSaleByEmail = async (salesEmail: string) => {
  const normalizedEmail = salesEmail.trim().toLowerCase();

  const byPrimaryEmail = await supabaseAdmin
    .from("sales")
    .select("*")
    .eq("email", normalizedEmail)
    .neq("disabled", true)
    .maybeSingle();

  if (byPrimaryEmail.error || byPrimaryEmail.data) {
    return byPrimaryEmail;
  }

  const bySecondaryEmail = await supabaseAdmin
    .from("sales")
    .select("*")
    .contains("secondary_emails", JSON.stringify([normalizedEmail]))
    .neq("disabled", true)
    .order("id", { ascending: true })
    .limit(2);

  if (bySecondaryEmail.error) {
    return { data: null, error: bySecondaryEmail.error };
  }

  const matches = bySecondaryEmail.data ?? [];

  if (matches.length > 1) {
    console.error(
      `Ambiguous sender ${normalizedEmail}: registered as a secondary email by sales ${matches
        .map((sale: { id: number }) => sale.id)
        .join(", ")}. Refusing to attribute the note.`,
    );
    return { data: null, error: null };
  }

  return { data: matches[0] ?? null, error: null };
};

export const addNoteToContact = async ({
  sales,
  salesEmail,
  email,
  domain,
  firstName,
  lastName,
  noteContent,
  attachments,
  companyName,
  website,
}: {
  sales: { id: number };
  salesEmail: string;
  email: string;
  domain: string;
  firstName: string;
  lastName: string;
  noteContent: string;
  attachments: Attachment[];
  companyName: string;
  website: string;
}) => {
  const warnings: string[] = [];
  const { contact, error } = await getOrCreateContactFromEmailInfo({
    email,
    firstName,
    lastName,
    salesId: sales.id,
    domain,
    companyName,
    website,
    warnings,
  })
    .then((contact) => ({
      contact,
    }))
    .catch((error) => {
      return {
        error,
      };
    });

  if (error) {
    console.error(
      "Error in getOrCreateContactFromEmailInfo for email:",
      email,
      "sales:",
      salesEmail,
      "error:",
      error,
    );
    return new Response(
      `Could not get or create contact from database, email: ${email}, sales: ${salesEmail}`,
      { status: 500 },
    );
  }

  // Add note to contact
  const { error: createNoteError } = await supabaseAdmin
    .from("contact_notes")
    .insert({
      contact_id: contact.id,
      text: [...warnings.map((warning) => `> ⚠️ ${warning}`), noteContent].join(
        "\n\n",
      ),
      sales_id: sales.id,
      attachments,
    });
  if (createNoteError) {
    return new Response(
      `Could not add note to contact ${email}, sales ${salesEmail}`,
      { status: 500 },
    );
  }

  await supabaseAdmin
    .from("contacts")
    .update({ last_seen: new Date() })
    .eq("id", contact.id);
};
