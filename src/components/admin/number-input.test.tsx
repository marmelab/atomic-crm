import { CoreAdminContext, Form } from "ra-core";
import { useWatch } from "react-hook-form";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";

import { testI18nProvider } from "@/components/atomic-crm/providers/commons/i18nProvider";

import { NumberInput } from "./number-input";

const ProbabilityValue = () => {
  const value = useWatch({ name: "forecastProbability" });
  return <output aria-label="Saved value">{JSON.stringify(value)}</output>;
};

it("can distinguish a cleared optional number from an explicit zero", async () => {
  const screen = await render(
    <CoreAdminContext i18nProvider={testI18nProvider}>
      <Form defaultValues={{ forecastProbability: 25 }}>
        <NumberInput
          source="forecastProbability"
          label="Forecast probability"
          allowEmpty
        />
        <ProbabilityValue />
      </Form>
    </CoreAdminContext>,
  );

  const input = screen.getByRole("spinbutton", {
    name: "Forecast probability",
  });
  const saved = screen.getByLabelText("Saved value");
  await expect.element(saved).toHaveTextContent("25");

  await input.fill("0");
  await expect.element(saved).toHaveTextContent("0");

  await input.fill("");
  await expect.element(saved).toHaveTextContent("null");
});
