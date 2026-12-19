// Forecast probability (%) of the default open deal stages
const defaultForecastProbabilities = new Map([
  ["opportunity", 20],
  ["proposal-sent", 50],
  ["in-negociation", 80],
  ["delayed", 30],
]);

// Forecast probability of an open deal in a stage missing from the table above,
// e.g. a stage added in the settings
const DEFAULT_OPEN_STAGE_PROBABILITY = 50;

/**
 * Forecast probability (%) used to weight the open deals of a stage when no
 * probability is configured for it.
 */
export const getDefaultForecastProbability = (stage: string): number =>
  defaultForecastProbabilities.get(stage) ?? DEFAULT_OPEN_STAGE_PROBABILITY;
