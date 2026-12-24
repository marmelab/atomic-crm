import type { Meta } from "@storybook/react-vite";

import { StoryWrapper, buildDeal } from "@/test/StoryWrapper";
import { DealsChart } from "./DealsChart";

const meta = {
  title: "Atomic CRM/Dashboard/Deals Chart",
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta;

export default meta;

const now = new Date();
const lastSixMonths = [5, 4, 3, 2, 1, 0].map((monthsAgo) =>
  new Date(now.getFullYear(), now.getMonth() - monthsAgo, 1).toISOString(),
);

export const LastSixMonths = ({ dealsPerMonth = 25 }) => (
  <StoryWrapper
    data={{
      deals: lastSixMonths.flatMap((created_at, month) =>
        Array.from({ length: dealsPerMonth }, (_, index) =>
          buildDeal({
            id: month * dealsPerMonth + index + 1,
            stage: "won",
            created_at,
          }),
        ),
      ),
    }}
  >
    <DealsChart />
  </StoryWrapper>
);
