import type { CreateParams, DataProvider } from "ra-core";
import { renderHook } from "vitest-browser-react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { StoryWrapper } from "@/test/StoryWrapper";
import { useContactImport, type ContactImportSchema } from "./useContactImport";

const contact = (first_name: string, dates: Partial<ContactImportSchema>) =>
  ({ first_name, last_name: "Lovelace", ...dates }) as ContactImportSchema;

describe("useContactImport", () => {
  it.each(["first_seen", "last_seen"] as const)(
    "fails only the row with an invalid %s",
    async (field) => {
      const create = vi.fn(async (_resource: string, params: CreateParams) => ({
        data: { ...params.data, id: 1 },
      }));
      const { result } = await renderHook(() => useContactImport(), {
        wrapper: ({ children }: { children: ReactNode }) => (
          <StoryWrapper
            dataProvider={{ create: create as DataProvider["create"] }}
          >
            {children}
          </StoryWrapper>
        ),
      });
      await expect.poll(() => result.current).toBeTruthy();

      const imported = await result.current([
        contact("Ada", { [field]: "2024-01-15" }),
        contact("Grace", { [field]: "not a date" }),
        contact("Alan", { [field]: "2024-01-16" }),
      ]);

      expect(imported).toBe(2);
      expect(create.mock.calls.map(([, { data }]) => data.first_name)).toEqual([
        "Ada",
        "Alan",
      ]);
    },
  );
});
