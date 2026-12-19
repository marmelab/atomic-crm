import { maxValue, minValue, useSourceContext } from "ra-core";
import { useWatch } from "react-hook-form";
import { NumberInput } from "@/components/admin/number-input";
import { toSlug } from "@/lib/toSlug";

import { getDefaultForecastProbability } from "../dashboard/forecastProbability";

const validateForecastProbability = [minValue(0), maxValue(100)];

/**
 * Forecast probability of a deal stage, to use inside the deal stages iterator.
 * When the field is empty, the placeholder shows the probability that applies.
 */
export const ForecastProbabilityInput = () => {
  const sourceContext = useSourceContext();
  const [value, label] = useWatch({
    name: [sourceContext.getSource("value"), sourceContext.getSource("label")],
  });
  const stage: string = value || toSlug(label ?? "");
  // Won and lost deals use their recorded amounts, so no probability applies
  const placeholder = ["won", "lost"].includes(stage)
    ? undefined
    : String(getDefaultForecastProbability(stage));

  return (
    <NumberInput
      source="forecastProbability"
      label="crm.settings.deals.forecast_probability"
      allowEmpty
      min={0}
      max={100}
      step="any"
      helperText={false}
      placeholder={placeholder}
      validate={validateForecastProbability}
    />
  );
};
