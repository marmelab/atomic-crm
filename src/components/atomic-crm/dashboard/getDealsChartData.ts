import { format, startOfMonth } from "date-fns";

import type { Deal } from "../types";

const multiplier: Record<string, number> = {
  opportunity: 0.2,
  "proposal-sent": 0.5,
  "in-negociation": 0.8,
  delayed: 0.3,
};

// Weight of a deal in a stage missing from the table above, e.g. a stage added in the settings
const DEFAULT_PENDING_MULTIPLIER = 0.5;

export type DealsChartMonth = {
  date: string;
  won: number;
  pending: number;
  lost: number;
};

/**
 * Groups deals by creation month and sums their amounts: won deals in full,
 * lost deals as a negative amount, and other deals weighted by their stage.
 */
export const getDealsChartData = (deals: Deal[]): DealsChartMonth[] => {
  const dealsByMonth = deals.reduce(
    (acc, deal) => {
      const month = startOfMonth(deal.created_at ?? new Date()).toISOString();
      if (!acc[month]) {
        acc[month] = [];
      }
      acc[month].push(deal);
      return acc;
    },
    {} as Record<string, Deal[]>,
  );

  return Object.keys(dealsByMonth).map((month) => ({
    date: format(month, "MMM"),
    won: dealsByMonth[month]
      .filter((deal) => deal.stage === "won")
      .reduce((acc, deal) => acc + deal.amount, 0),
    pending: dealsByMonth[month]
      .filter((deal) => !["won", "lost"].includes(deal.stage))
      .reduce(
        (acc, deal) =>
          acc +
          deal.amount * (multiplier[deal.stage] ?? DEFAULT_PENDING_MULTIPLIER),
        0,
      ),
    lost: dealsByMonth[month]
      .filter((deal) => deal.stage === "lost")
      .reduce((acc, deal) => acc - deal.amount, 0),
  }));
};
