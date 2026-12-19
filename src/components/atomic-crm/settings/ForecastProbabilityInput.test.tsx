import { CoreAdminContext, Form, ResourceContextProvider } from "ra-core";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";

import { ArrayInput } from "@/components/admin/array-input";
import { SimpleFormIterator } from "@/components/admin/simple-form-iterator";
import { TextInput } from "@/components/admin/text-input";
import { testI18nProvider } from "@/components/atomic-crm/providers/commons/i18nProvider";

import { ForecastProbabilityInput } from "./ForecastProbabilityInput";

it("shows the probability that applies to each stage as a placeholder", async () => {
  const screen = await render(
    <CoreAdminContext i18nProvider={testI18nProvider}>
      <ResourceContextProvider value="configuration">
        <Form
          defaultValues={{
            dealStages: [
              // A stage added in the form has no value until saved
              { label: "Opportunity" },
              {
                value: "in-negociation",
                label: "In Negotiation",
                forecastProbability: 60,
              },
              { value: "delayed", label: "Delayed", forecastProbability: null },
              { value: "qualified", label: "Qualified" },
              { value: "won", label: "Won" },
            ],
          }}
        >
          <ArrayInput source="dealStages" label={false}>
            <SimpleFormIterator disableClear>
              <TextInput source="label" label={false} />
              <ForecastProbabilityInput />
            </SimpleFormIterator>
          </ArrayInput>
        </Form>
      </ResourceContextProvider>
    </CoreAdminContext>,
  );

  const spinbuttons = screen.getByRole("spinbutton");
  await expect.element(spinbuttons.nth(4)).toBeInTheDocument();
  const inputs = spinbuttons.elements();
  expect(inputs.map((input) => input.getAttribute("placeholder"))).toEqual([
    "20",
    "80",
    "30",
    "50",
    null,
  ]);
  expect(inputs.map((input) => (input as HTMLInputElement).value)).toEqual([
    "",
    "60",
    "",
    "",
    "",
  ]);
});
