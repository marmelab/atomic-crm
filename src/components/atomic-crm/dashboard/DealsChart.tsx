import { ResponsiveBar } from "@nivo/bar";
import { format, startOfMonth } from "date-fns";
import { TrendingUp } from "lucide-react";
import { useGetList, useTranslate } from "ra-core";
import { memo, useMemo } from "react";

import { findDealLabel } from "../deals/dealUtils";
import { useConfigurationContext } from "../root/ConfigurationContext";
import type { Deal, DealStage } from "../types";

const stageDefaults = new Map([
  ["opportunity", 0.2],
  ["proposal-sent", 0.5],
  ["in-negociation", 0.8],
  ["delayed", 0.3],
]);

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
// eslint-disable-next-line react-refresh/only-export-components
export const getDealsChartData = (
  deals: Deal[],
  dealStages: DealStage[] = [],
): DealsChartMonth[] => {
  const stageWeights = new Map<string, number>();
  for (const { value, forecastProbability } of dealStages) {
    if (
      typeof forecastProbability === "number" &&
      Number.isFinite(forecastProbability) &&
      forecastProbability >= 0 &&
      forecastProbability <= 100
    ) {
      stageWeights.set(value, forecastProbability / 100);
    }
  }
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
          deal.amount *
            (stageWeights.get(deal.stage) ??
              stageDefaults.get(deal.stage) ??
              DEFAULT_PENDING_MULTIPLIER),
        0,
      ),
    lost: dealsByMonth[month]
      .filter((deal) => deal.stage === "lost")
      .reduce((acc, deal) => acc - deal.amount, 0),
  }));
};

const threeMonthsAgo = new Date(
  new Date().setMonth(new Date().getMonth() - 6),
).toISOString();

const DEFAULT_LOCALE = "en-US";

export const DealsChart = memo(() => {
  const translate = useTranslate();
  const { dealStages, currency } = useConfigurationContext();
  const acceptedLanguages = navigator
    ? navigator.languages || [navigator.language]
    : [DEFAULT_LOCALE];
  const wonLabel = findDealLabel(dealStages, "won") ?? "Won";
  const lostLabel = findDealLabel(dealStages, "lost") ?? "Lost";

  const { data, isPending } = useGetList<Deal>("deals", {
    pagination: { perPage: 100, page: 1 },
    sort: {
      field: "created_at",
      order: "ASC",
    },
    filter: {
      "created_at@gte": threeMonthsAgo,
    },
  });
  const months = useMemo(
    () => getDealsChartData(data ?? [], dealStages),
    [data, dealStages],
  );

  if (isPending) return null; // FIXME return skeleton instead
  const range = months.reduce(
    (acc, month) => {
      acc.min = Math.min(acc.min, month.lost);
      acc.max = Math.max(acc.max, month.won + month.pending);
      return acc;
    },
    { min: 0, max: 0 },
  );
  return (
    <div className="flex flex-col">
      <div className="flex items-center mb-4">
        <div className="mr-3 flex">
          <TrendingUp className="text-muted-foreground w-6 h-6" />
        </div>
        <h2 className="text-xl font-semibold text-muted-foreground">
          {translate("crm.dashboard.deals_chart")}
        </h2>
      </div>
      <div className="h-[400px]">
        <ResponsiveBar
          data={months}
          indexBy="date"
          keys={["won", "pending", "lost"]}
          colors={["#61cdbb", "#97e3d5", "#e25c3b"]}
          margin={{ top: 30, right: 50, bottom: 30, left: 0 }}
          padding={0.3}
          valueScale={{
            type: "linear",
            min: range.min * 1.2,
            max: range.max * 1.2,
          }}
          indexScale={{ type: "band", round: true }}
          enableGridX={true}
          enableGridY={false}
          enableLabel={false}
          tooltip={({ value, indexValue }) => (
            <div className="p-2 bg-secondary rounded shadow inline-flex items-center gap-1 text-secondary-foreground">
              <strong>{indexValue}: </strong>&nbsp;{value > 0 ? "+" : ""}
              {value.toLocaleString(acceptedLanguages.at(0) ?? DEFAULT_LOCALE, {
                style: "currency",
                currency,
              })}
            </div>
          )}
          axisTop={{
            tickSize: 0,
            tickPadding: 12,
            style: {
              ticks: {
                text: {
                  fill: "var(--color-muted-foreground)",
                },
              },
              legend: {
                text: {
                  fill: "var(--color-muted-foreground)",
                },
              },
            },
          }}
          axisBottom={{
            legendPosition: "middle",
            legendOffset: 50,
            tickSize: 0,
            tickPadding: 12,
            style: {
              ticks: {
                text: {
                  fill: "var(--color-muted-foreground)",
                },
              },
              legend: {
                text: {
                  fill: "var(--color-muted-foreground)",
                },
              },
            },
          }}
          axisLeft={null}
          axisRight={{
            format: (v: any) => `${Math.abs(v / 1000)}k`,
            tickValues: 8,
            style: {
              ticks: {
                text: {
                  fill: "var(--color-muted-foreground)",
                },
              },
              legend: {
                text: {
                  fill: "var(--color-muted-foreground)",
                },
              },
            },
          }}
          markers={
            [
              {
                axis: "y",
                value: 0,
                lineStyle: { strokeOpacity: 0 },
                textStyle: { fill: "#2ebca6" },
                legend: wonLabel,
                legendPosition: "top-left",
                legendOrientation: "vertical",
              },
              {
                axis: "y",
                value: 0,
                lineStyle: {
                  stroke: "#f47560",
                  strokeWidth: 1,
                },
                textStyle: { fill: "#e25c3b" },
                legend: lostLabel,
                legendPosition: "bottom-left",
                legendOrientation: "vertical",
              },
            ] as any
          }
        />
      </div>
    </div>
  );
});
