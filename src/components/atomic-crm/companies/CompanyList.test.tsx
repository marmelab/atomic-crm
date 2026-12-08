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

describe("CompanyList", () => {
  it("shows the contacts of every company when the data loads instantly", async () => {
    // Like the Google Sheets edition, which reads the data from memory
    const dataProvider = createDataProvider({ latency: 0, silent: true });
    const { data: companies } = await dataProvider.getList<Company>(
      "companies",
      {
        pagination: { page: 1, perPage: 25 },
        sort: { field: "name", order: "ASC" },
        filter: {},
      },
    );
    const lastCompany = [...companies]
      .reverse()
      .find((company: Company) => company.nb_contacts);
    const {
      data: [contact],
    } = await dataProvider.getList<Contact>("contacts", {
      pagination: { page: 1, perPage: 1 },
      sort: { field: "id", order: "DESC" },
      filter: { company_id: lastCompany!.id },
    });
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
  });
});
