/* eslint-disable react-refresh/only-export-components */
import { useGetIdentity, useTranslate } from "ra-core";
import type { Identifier } from "ra-core";
import { Link } from "react-router";

import { ReferenceField } from "@/components/admin/reference-field";
import { CompanyAvatar } from "../companies/CompanyAvatar";
import { Avatar } from "../contacts/Avatar";
import { useGetSalesName } from "../sales/useGetSalesName";
import type { Activity, Company, Contact } from "../types";

/**
 * The beginning of an entry, e.g. "You added company" or "Jane Doe deleted company",
 * depending on the author and the action of the activity.
 */
export const useActivityMessage = (
  activity: Activity,
  subject: "company" | "contact" | "deal" | "note" | "note_about_deal",
) => {
  const translate = useTranslate();
  const { identity, isPending } = useGetIdentity();
  const hasAuthor = activity.sales_id != null;
  const isCurrentUser = !isPending && identity?.id === activity.sales_id;
  const salesName = useGetSalesName(activity.sales_id ?? undefined, {
    enabled: hasAuthor && !isCurrentUser,
  });
  const action = activity.type.endsWith(".deleted") ? "deleted" : "added";
  return translate(
    `crm.activity.${isCurrentUser ? "you_" : ""}${action}_${subject}`,
    { name: hasAuthor ? salesName : translate("crm.activity.someone") },
  );
};

/** The name copied in the activity, linked to the record as long as it exists. */
export const ActivityLink = ({
  resource,
  id,
  name,
  link = true,
}: {
  resource: "companies" | "contacts" | "deals";
  id: Identifier | null;
  name: string | null;
  link?: boolean;
}) =>
  link && id != null ? (
    <Link to={`/${resource}/${id}/show`}>{name}</Link>
  ) : (
    <>{name}</>
  );

/** The company logo, or its initial while it loads and once the company is deleted. */
export const ActivityCompanyAvatar = ({ activity }: { activity: Activity }) => {
  const initial = (
    <CompanyAvatar
      width={20}
      height={20}
      record={{ name: activity.company_name } as Company}
    />
  );
  return (
    <ReferenceField
      source="company_id"
      reference="companies"
      record={activity}
      link={false}
      empty={initial}
      loading={initial}
      error={initial}
    >
      <CompanyAvatar width={20} height={20} />
    </ReferenceField>
  );
};

/** The contact avatar, or its initial while it loads and once the contact is deleted. */
export const ActivityContactAvatar = ({ activity }: { activity: Activity }) => {
  const initial = (
    <Avatar
      width={20}
      height={20}
      record={{ first_name: activity.contact_name } as Contact}
    />
  );
  return (
    <ReferenceField
      source="contact_id"
      reference="contacts"
      record={activity}
      link={false}
      empty={initial}
      loading={initial}
      error={initial}
    >
      <Avatar width={20} height={20} />
    </ReferenceField>
  );
};
