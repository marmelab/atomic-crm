import { CoreAdminContext, Form } from "ra-core";
import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";

import { testI18nProvider } from "@/components/atomic-crm/providers/commons/i18nProvider";

import { AutocompleteInput } from "./autocomplete-input";

describe("AutocompleteInput", () => {
  it("moves the caret of the search box with the Home and End keys", async () => {
    const screen = await render(
      <CoreAdminContext i18nProvider={testI18nProvider}>
        <Form>
          <AutocompleteInput
            source="country"
            label="Country"
            choices={[{ id: "es", name: "Spain" }]}
          />
        </Form>
      </CoreAdminContext>,
    );
    await screen.getByRole("combobox", { name: "Country" }).click();
    const search = screen.getByPlaceholder("Search...");
    const getCaret = () =>
      (search.element() as HTMLInputElement).selectionStart;

    await search.fill("spa");
    await userEvent.keyboard("{Home}");
    expect(getCaret()).toBe(0);

    await userEvent.keyboard("{End}");
    expect(getCaret()).toBe(3);
  });

  it("does not draw the clear button over the dropdown arrow", async () => {
    const screen = await render(
      <CoreAdminContext i18nProvider={testI18nProvider}>
        <Form defaultValues={{ country: "es" }}>
          <AutocompleteInput
            source="country"
            label="Country"
            choices={[{ id: "es", name: "Spain" }]}
            clearable
          />
        </Form>
      </CoreAdminContext>,
    );

    const clearButton = screen
      .getByRole("button", { name: "Clear value" })
      .element()
      .getBoundingClientRect();
    const arrow = screen
      .getByRole("combobox", { name: "Country" })
      .element()
      .querySelector("svg")!
      .getBoundingClientRect();

    expect(clearButton.width).toBeGreaterThan(0);
    expect(clearButton.right).toBeLessThanOrEqual(arrow.left);
  });
});
