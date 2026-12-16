import { I18nContextProvider } from "ra-core";
import { render } from "vitest-browser-react";

import { testI18nProvider } from "@/components/atomic-crm/providers/commons/i18nProvider";
import { CustomClientForm } from "./screens";

const VALID_CLIENT = {
  clientId: "123-acme.apps.googleusercontent.com",
  apiKey: `AIza${"Acme".padEnd(35, "0")}`,
  projectNumber: "123",
};

const renderForm = async (
  initialValues?: Parameters<typeof CustomClientForm>[0]["initialValues"],
) => {
  const onSave = vi.fn();
  const screen = await render(
    <I18nContextProvider value={testI18nProvider}>
      <CustomClientForm initialValues={initialValues} onSave={onSave} />
    </I18nContextProvider>,
  );
  return { screen, onSave };
};

describe("CustomClientForm", () => {
  it("explains the expected format of an invalid identifier instead of saving", async () => {
    const { screen, onSave } = await renderForm(VALID_CLIENT);

    await screen.getByLabelText("OAuth client ID").fill("my-client");
    await screen.getByRole("button", { name: "Save and sign in" }).click();

    await expect
      .element(
        screen.getByText(
          "Expected something like 1234-abcd.apps.googleusercontent.com",
        ),
      )
      .toBeVisible();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("saves the identifiers without the source of the current client", async () => {
    const { screen, onSave } = await renderForm({
      ...VALID_CLIENT,
      source: "custom",
    });

    await screen.getByRole("button", { name: "Save and sign in" }).click();

    await expect.poll(() => onSave).toHaveBeenCalledWith(VALID_CLIENT);
  });
});
