import {
  RecordContextProvider,
  useGetList,
  useListContext,
  useTranslate,
} from "ra-core";

import type { Company, Contact } from "../types";
import { CompanyCard } from "./CompanyCard";

// ponytail: one query for the contacts of the whole page, capped at this many
// per company on average, so a company with far more contacts than the others
// can leave them without avatars. A per-company limit needs a database view.
const CONTACTS_PER_COMPANY = 25;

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
  // A query per card loads in a burst of renders that, with an instant data
  // provider (Google Sheets), exceeds React's limit of nested updates
  const { data: contacts } = useGetList<Contact>(
    "contacts",
    {
      filter: {
        "company_id@in": `(${(data ?? []).map((company) => company.id).join(",")})`,
      },
      pagination: {
        page: 1,
        perPage: (data?.length ?? 0) * CONTACTS_PER_COMPANY,
      },
      sort: { field: "id", order: "DESC" },
    },
    { enabled: !!data?.length },
  );

  if (isPending || error) return null;

  return (
    <div
      className="w-full gap-2 grid"
      style={{
        gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
      }}
    >
      {data.map((record) => (
        <RecordContextProvider key={record.id} value={record}>
          <CompanyCard
            contacts={contacts?.filter(
              (contact) => contact.company_id === record.id,
            )}
          />
        </RecordContextProvider>
      ))}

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

export const ImageList = () => {
  const { isPending } = useListContext();
  return isPending ? <LoadingGridList /> : <LoadedGridList />;
};
