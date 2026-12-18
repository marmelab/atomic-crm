import { CoreAdminContext, type AuthProvider } from "ra-core";
import fakeDataProvider from "ra-data-fakerest";
import { render } from "vitest-browser-react";

import { testI18nProvider } from "../providers/commons/i18nProvider";
import { HotContacts } from "./HotContacts";

const renderAs = (saleId: string | number) => {
  const authProvider: AuthProvider = {
    login: async () => {},
    logout: async () => {},
    checkAuth: async () => {},
    checkError: async () => {},
    getIdentity: async () => ({ id: saleId, fullName: "Jane Doe" }),
  };
  const contact = {
    first_name: "Ann",
    last_name: "Smith",
    status: "hot",
    sales_id: saleId,
    last_seen: "2026-12-01T10:00:00.000Z",
  };
  return render(
    <CoreAdminContext
      dataProvider={fakeDataProvider(
        {
          contacts: [
            { ...contact, id: 1 },
            { ...contact, id: 2, first_name: "Bob", status: "cold" },
          ],
        },
        false,
        0,
      )}
      authProvider={authProvider}
      i18nProvider={testI18nProvider}
    >
      <HotContacts />
    </CoreAdminContext>,
  );
};

describe("HotContacts", () => {
  // Supabase sale ids are numbers, the FakeRest demo user's is 0, and Google
  // Sheets ones are Drive permission ids
  it.each([1, 0, "06512338104926271537"])(
    "lists the hot contacts of the user whose sale id is %o",
    async (saleId) => {
      const screen = await renderAs(saleId);

      await expect.element(screen.getByText("Ann Smith")).toBeVisible();
      expect(screen.getByText("Bob Smith").query()).toBeNull();
    },
  );
});
