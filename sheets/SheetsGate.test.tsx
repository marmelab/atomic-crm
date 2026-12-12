import { I18nContextProvider } from "ra-core";
import { render } from "vitest-browser-react";

import { consumeInvitation } from "@/components/atomic-crm/providers/googleSheets/clientConfig";
import { testI18nProvider } from "@/components/atomic-crm/providers/commons/i18nProvider";
import { stubGoogleIdentityServices } from "@/test/fakeGoogleIdentityServices";
import { SheetsGate } from "./SheetsGate";

const INVITED_CLIENT_ID = "123-acme.apps.googleusercontent.com";

const openInvitationLink = () => {
  window.history.replaceState(
    null,
    "",
    `?client_id=${INVITED_CLIENT_ID}&api_key=AIza${"Acme".padEnd(35, "0")}&app_id=123`,
  );
  consumeInvitation();
};

const renderGate = () =>
  render(
    <I18nContextProvider value={testI18nProvider}>
      <SheetsGate />
    </I18nContextProvider>,
  );

describe("SheetsGate", () => {
  beforeEach(() => {
    sessionStorage.clear();
    stubGoogleIdentityServices();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks before signing in with the Google project of an invitation link", async () => {
    openInvitationLink();

    const screen = await renderGate();

    await expect
      .element(
        screen.getByRole("heading", { name: "Use another Google project?" }),
      )
      .toBeVisible();
    await expect.element(screen.getByText(INVITED_CLIENT_ID)).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Sign in with Google" }))
      .not.toBeInTheDocument();

    await screen
      .getByRole("button", { name: "I trust the sender, use this project" })
      .click();

    await expect
      .element(screen.getByRole("button", { name: "Sign in with Google" }))
      .toBeVisible();
  });

  it("never uses the Google project of an invitation link the user declined", async () => {
    openInvitationLink();
    const screen = await renderGate();

    await screen.getByRole("button", { name: "Don't use it" }).click();

    // Without a default project, the user must enter their own
    await expect
      .element(
        screen.getByRole("heading", { name: "Use your own Google project" }),
      )
      .toBeVisible();
    await expect.element(screen.getByRole("textbox").first()).toHaveValue("");
  });
});
