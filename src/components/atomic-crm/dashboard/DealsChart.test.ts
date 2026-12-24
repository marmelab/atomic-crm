import { format, startOfMonth, subMonths } from "date-fns";
import { createElement } from "react";
import { render } from "vitest-browser-react";

import type { Deal } from "../types";
import { getDealsChartData } from "./DealsChart";
import { LastSixMonths } from "./DealsChart.stories";

const buildDeal = (deal: Partial<Deal>): Deal =>
  ({
    id: 1,
    name: "Deal",
    amount: 1000,
    stage: "opportunity",
    created_at: "2026-03-10T10:00:00.000Z",
    ...deal,
  }) as Deal;

describe("getDealsChartData", () => {
  it("sums won, weighted pending and lost amounts per month", () => {
    const deals = [
      buildDeal({ id: 1, stage: "won", amount: 1000 }),
      buildDeal({ id: 2, stage: "opportunity", amount: 1000 }),
      buildDeal({ id: 3, stage: "lost", amount: 500 }),
    ];

    expect(getDealsChartData(deals)).toEqual([
      { date: "Mar", won: 1000, pending: 200, lost: -500 },
    ]);
  });

  it("keeps the pending amount a number when a deal is in a stage added in the settings", () => {
    const deals = [
      buildDeal({ id: 1, stage: "opportunity", amount: 1000 }),
      buildDeal({ id: 2, stage: "qualified", amount: 1000 }),
    ];

    const [month] = getDealsChartData(deals);

    expect(month.pending).toBe(200 + 500);
  });

  it("returns the months in chronological order whatever the order of the deals", () => {
    const deals = [
      buildDeal({ id: 1, created_at: "2026-03-10T10:00:00.000Z" }),
      buildDeal({ id: 2, created_at: "2025-12-10T10:00:00.000Z" }),
    ];

    expect(getDealsChartData(deals).map(({ date }) => date)).toEqual([
      "Dec",
      "Mar",
    ]);
  });
});

describe("DealsChart", () => {
  it.each([25, 200])(
    "shows the last six months with %i deals per month",
    async (dealsPerMonth) => {
      const screen = await render(
        createElement(LastSixMonths, { dealsPerMonth }),
      );

      for (const monthsAgo of [5, 4, 3, 2, 1, 0]) {
        const month = subMonths(startOfMonth(new Date()), monthsAgo);
        await expect
          .element(
            screen.getByText(format(month, "MMM"), { exact: true }).first(),
          )
          .toBeInTheDocument();
      }
    },
  );
});
