import {
  RecordContextProvider,
  useGetList,
  useListContext,
  useRecordContext,
  useTranslate,
} from "ra-core";

import type { Company, Contact } from "../types";
import { CompanyCard, MAX_AVATARS } from "./CompanyCard";

const times = (nbChildren: number, fn: (key: number) => any) =>
  Array.from({ length: nbChildren }, (_, key) => fn(key));

const LoadingGridList = () => (
  <div className="flex flex-wrap w-[1008px] gap-1">
    {times(15, (key) => (
      <div
        className="h-[200px] w-[194px] flex flex-col bg-gray-200"
        key={key}
      />
    ))}
  </div>
);

const LoadedGridList = () => {
  const { data, error, isPending } = useListContext<Company>();
  const translate = useTranslate();
  // One query for the contacts of the whole page: a query per card loads in a
  // burst of renders that, with an instant data provider (Google Sheets),
  // exceeds React's limit of nested updates
  const nbContacts = (data ?? []).reduce(
    (sum, company) => sum + (company.nb_contacts ?? 0),
    0,
  );
  const { data: contacts, total } = useGetList<Contact>(
    "contacts",
    {
      filter: {
        "company_id@in": `(${(data ?? []).map((company) => company.id).join(",")})`,
      },
      pagination: { page: 1, perPage: nbContacts },
      sort: { field: "id", order: "DESC" },
    },
    { enabled: nbContacts > 0 },
  );
  // A server may return fewer contacts than asked (PostgREST max_rows)
  const isTruncated =
    contacts != null && total != null && contacts.length < total;

  if (isPending || error) return null;

  return (
    <div
      className="w-full gap-2 grid"
      style={{
        gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
      }}
    >
      {data.map((record) => {
        const companyContacts = contacts?.filter(
          (contact) => contact.company_id === record.id,
        );
        const isLeftOut =
          isTruncated &&
          (companyContacts?.length ?? 0) <
            Math.min(record.nb_contacts ?? 0, MAX_AVATARS);
        return (
          <RecordContextProvider key={record.id} value={record}>
            {isLeftOut ? (
              <CompanyCardWithOwnContacts />
            ) : (
              <CompanyCard contacts={companyContacts} />
            )}
          </RecordContextProvider>
        );
      })}

      {data.length === 0 && (
        <div className="p-2">
          {translate("resources.companies.empty.title", {
            _: "No companies found",
          })}
        </div>
      )}
    </div>
  );
};

/** A company left out of a truncated page of contacts loads its own */
const CompanyCardWithOwnContacts = () => {
  const record = useRecordContext<Company>();
  const { data } = useGetList<Contact>("contacts", {
    filter: { "company_id@eq": record?.id },
    pagination: { page: 1, perPage: MAX_AVATARS },
    sort: { field: "id", order: "DESC" },
  });
  return <CompanyCard contacts={data} />;
};

export const ImageList = () => {
  const { isPending } = useListContext();
  return isPending ? <LoadingGridList /> : <LoadedGridList />;
};
