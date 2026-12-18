import { CoreAdminContext, type AuthProvider } from "ra-core";
import fakeDataProvider from "ra-data-fakerest";
import { render } from "vitest-browser-react";

import { testI18nProvider } from "../providers/commons/i18nProvider";
import { ProfilePage } from "./ProfilePage";
import { SettingsPageMobile } from "./SettingsPageMobile";

const ann = {
  id: 1,
  first_name: "Ann",
  last_name: "Smith",
  email: "ann@acme.com",
  administrator: true,
  secondary_emails: [],
};

/** canEditProfile is false in an edition where the profile is the sign-in account */
const renderPage = (page: React.ReactNode, canEditProfile: boolean) => {
  const authProvider: AuthProvider = {
    login: async () => {},
    logout: async () => {},
    checkAuth: async () => {},
    checkError: async () => {},
    getIdentity: async () => ({ id: ann.id, fullName: "Ann Smith" }),
    canAccess: async ({ resource }) => resource !== "profile" || canEditProfile,
  };
  return render(
    <CoreAdminContext
      dataProvider={fakeDataProvider({ sales: [ann] }, false, 0)}
      authProvider={authProvider}
      i18nProvider={testI18nProvider}
    >
      {page}
    </CoreAdminContext>,
  );
};

const READ_ONLY_MESSAGE =
  "Your profile comes from the account you sign in with";

describe("ProfilePage", () => {
  it("lets the user edit their profile", async () => {
    const screen = await renderPage(<ProfilePage />, true);

    await expect
      .element(screen.getByRole("button", { name: "Edit" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Change" }))
      .toBeVisible();
  });

  it("shows the profile without letting the user change it when the edition can't save it", async () => {
    const screen = await renderPage(<ProfilePage />, false);

    await expect
      .element(screen.getByText(READ_ONLY_MESSAGE, { exact: false }))
      .toBeVisible();
    await expect.element(screen.getByText("ann@acme.com")).toBeVisible();
    expect(screen.getByRole("button", { name: "Edit" }).query()).toBeNull();
    expect(screen.getByRole("button", { name: "Change" }).query()).toBeNull();
  });
});

describe("SettingsPageMobile", () => {
  it("shows the profile without letting the user change it when the edition can't save it", async () => {
    const screen = await renderPage(<SettingsPageMobile />, false);

    await expect
      .element(screen.getByText(READ_ONLY_MESSAGE, { exact: false }))
      .toBeVisible();
    await screen.getByText("ann@acme.com").click();

    expect(screen.getByRole("textbox").query()).toBeNull();
    expect(screen.getByRole("button", { name: "Change" }).query()).toBeNull();
  });
});
