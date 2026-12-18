import { render } from "vitest-browser-react";
import { commands } from "vitest/browser";

import {
  StoryWrapper,
  buildCompany,
  buildDeal,
  buildDealWithRequiredFieldsOnly,
} from "@/test/StoryWrapper";

import type { Deal } from "../types";
import { DealCardContent } from "./DealCard";

const renderCard = async (deal: Deal) => {
  const screen = await render(
    <StoryWrapper data={{ companies: [buildCompany()], deals: [deal] }}>
      <DealCardContent deal={deal} />
    </StoryWrapper>,
  );
  await expect.element(screen.getByText(/Acme deal/)).toBeVisible();
  return screen;
};

describe("DealCard past closing date", () => {
  const originalTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  beforeEach(() => {
    vi.setSystemTime(new Date(2026, 9, 15, 9, 0));
  });

  afterEach(async () => {
    vi.useRealTimers();
    await commands.setTimezone(originalTimezone);
  });

  it("shows the closing date of an open deal that should have closed yesterday", async () => {
    const screen = await renderCard(
      buildDeal({ expected_closing_date: "2026-10-14" }),
    );

    await expect
      .element(screen.getByText("Past closing date: Oct 14, 2026"))
      .toBeVisible();
  });

  it("also flags a deal in a stage added in the settings", async () => {
    const screen = await renderCard(
      buildDeal({ expected_closing_date: "2026-10-14", stage: "qualified" }),
    );

    await expect.element(screen.getByText(/Past closing date/)).toBeVisible();
  });

  it.each<[string, Partial<Deal>]>([
    ["closing today", { expected_closing_date: "2026-10-15" }],
    ["closing tomorrow", { expected_closing_date: "2026-10-16" }],
    ["with an invalid date", { expected_closing_date: "2025-12-31 BC" }],
    ["already won", { expected_closing_date: "2026-10-14", stage: "won" }],
    ["already lost", { expected_closing_date: "2026-10-14", stage: "lost" }],
    [
      "in the archive",
      {
        archived_at: "2026-10-14T09:00:00.000Z",
        expected_closing_date: "2026-10-14",
      },
    ],
  ])("does not flag a deal %s", async (_, overrides) => {
    const screen = await renderCard(buildDeal(overrides));

    await expect
      .element(screen.getByText(/Past closing date/))
      .not.toBeInTheDocument();
  });

  it("does not flag a deal without a closing date", async () => {
    const screen = await renderCard(buildDealWithRequiredFieldsOnly());

    await expect
      .element(screen.getByText(/Past closing date/))
      .not.toBeInTheDocument();
  });

  it.each(["America/Los_Angeles", "Pacific/Auckland"])(
    "does not flag a deal during its closing day in %s",
    async (timezone) => {
      await commands.setTimezone(timezone);
      vi.setSystemTime(new Date(2026, 9, 15, 23, 59));
      const screen = await renderCard(
        buildDeal({ expected_closing_date: "2026-10-15" }),
      );

      await expect
        .element(screen.getByText(/Past closing date/))
        .not.toBeInTheDocument();
    },
  );
});
