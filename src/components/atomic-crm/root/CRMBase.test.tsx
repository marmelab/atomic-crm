import { useLogout } from "ra-core";
import { render } from "vitest-browser-react";

import { StoryWrapper } from "@/test/StoryWrapper";
import { useConfigurationContext } from "./ConfigurationContext";
import { defaultConfiguration } from "./defaultConfiguration";
import { useConfigurationLoader } from "./useConfigurationLoader";

const TitleAndSignOut = () => {
  // Like the CRM layout, which the test wrapper replaces
  useConfigurationLoader();
  const { title } = useConfigurationContext();
  const logout = useLogout();
  return (
    <>
      <h1>{title}</h1>
      <button onClick={() => logout()}>Sign out</button>
    </>
  );
};

describe("CRMBase", () => {
  it("keeps the settings when a sign-out doesn't go through", async () => {
    const screen = await render(
      <StoryWrapper
        data={{
          configuration: [
            { id: 1, config: { ...defaultConfiguration, title: "Acme CRM" } },
          ],
        }}
        // Like the Google Sheets edition, when the user keeps unsaved changes
        authProvider={{ logout: () => new Promise(() => {}) }}
      >
        <TitleAndSignOut />
      </StoryWrapper>,
    );
    await expect
      .element(screen.getByRole("heading", { name: "Acme CRM" }))
      .toBeVisible();

    await screen.getByRole("button", { name: "Sign out" }).click();

    await expect
      .element(screen.getByRole("heading", { name: "Atomic CRM" }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("heading", { name: "Acme CRM" }))
      .toBeVisible();
  });
});
