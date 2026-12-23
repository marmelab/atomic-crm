import type { Deal } from "../types";
import { getDealsChartData } from "./DealsChart";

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
  it("uses configured percentages for open stages, including zero", () => {
    const deals = [
      buildDeal({ id: 1, stage: "opportunity", amount: 1000 }),
      buildDeal({ id: 2, stage: "qualified", amount: 2000 }),
      buildDeal({ id: 3, stage: "won", amount: 900 }),
      buildDeal({ id: 4, stage: "lost", amount: 400 }),
    ];
    const [month] = getDealsChartData(deals, [
      { value: "opportunity", label: "Opportunity", forecastProbability: 0 },
      { value: "qualified", label: "Qualified", forecastProbability: 75 },
      { value: "won", label: "Won", forecastProbability: 10 },
      { value: "lost", label: "Lost", forecastProbability: 10 },
    ]);

    expect(month).toEqual({ date: "Mar", won: 900, pending: 1500, lost: -400 });
  });

  it("uses the original defaults when a probability is cleared or invalid", () => {
    const deals = [
      buildDeal({ id: 1, stage: "opportunity" }),
      buildDeal({ id: 2, stage: "proposal-sent" }),
      buildDeal({ id: 3, stage: "constructor" }),
    ];
    const [month] = getDealsChartData(deals, [
      { value: "opportunity", label: "Opportunity", forecastProbability: null },
      {
        value: "proposal-sent",
        label: "Proposal sent",
        forecastProbability: 120,
      },
    ]);

    expect(month.pending).toBe(200 + 500 + 500);
  });
});
