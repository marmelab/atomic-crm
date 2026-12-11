import type { AuthProvider } from "ra-core";
import { render } from "vitest-browser-react";

import { createDataProvider } from "../providers/fakerest";
import { CRMBase } from "../root/CRMBase";
import type { Company, Contact } from "../types";

const authProvider: AuthProvider = {
  login: async () => {},
  logout: async () => {},
  checkAuth: async () => {},
  checkError: async () => {},
  getIdentity: async () => ({ id: 0, fullName: "Jane Doe" }),
  canAccess: async () => true,
};

type DataProvider = ReturnType<typeof createDataProvider>;

/** The companies of the first page of the list */
const getFirstPage = async (dataProvider: DataProvider) =>
  (
    await dataProvider.getList<Company>("companies", {
      pagination: { page: 1, perPage: 25 },
      sort: { field: "name", order: "ASC" },
      filter: {},
    })
  ).data;

const getLatestContact = async (
  dataProvider: DataProvider,
  filter: Record<string, unknown>,
) =>
  (
    await dataProvider.getList<Contact>("contacts", {
      pagination: { page: 1, perPage: 1 },
      sort: { field: "id", order: "DESC" },
      filter,
    })
  ).data[0];

const lastCompanyWithContacts = (companies: Company[]) =>
  [...companies].reverse().find((company) => company.nb_contacts)!;

const expectAvatarInList = async (
  dataProvider: DataProvider,
  contact: Contact,
) => {
  window.location.hash = "#/companies";

  const screen = await render(
    <CRMBase
      dataProvider={dataProvider}
      authProvider={authProvider}
      disableTelemetry
    />,
  );

  await expect
    .element(
      screen.getByTitle(`${contact.first_name} ${contact.last_name}`, {
        exact: true,
      }),
    )
    .toBeVisible();
  await expect
    .element(screen.getByText("Something went wrong"))
    .not.toBeInTheDocument();
};

describe("CompanyList", () => {
  it("shows the contacts of every company when the data loads instantly", async () => {
    // Like the Google Sheets edition, which reads the data from memory. Many
    // contacts without an avatar then mount at once (see AvatarImage)
    const dataProvider = createDataProvider({ latency: 0, silent: true });
    const company = lastCompanyWithContacts(await getFirstPage(dataProvider));
    const contact = await getLatestContact(dataProvider, {
      company_id: company.id,
    });

    await expectAvatarInList(dataProvider, contact);
  });
});
