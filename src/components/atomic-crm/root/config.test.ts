import { describe, expect, it } from "vitest";

import { withDefaults } from "./config";

describe("withDefaults", () => {
  it("serves the MCP server from the Supabase backend by default", () => {
    expect(withDefaults({ supabaseUrl: "https://acme.supabase.co" })).toEqual({
      supabaseUrl: "https://acme.supabase.co",
      mcpUrl: "https://acme.supabase.co/functions/v1/mcp",
    });
  });

  it("keeps the MCP server set by the deployment", () => {
    expect(
      withDefaults({
        supabaseUrl: "https://acme.supabase.co",
        mcpUrl: "https://mcp.acme.com",
      }).mcpUrl,
    ).toBe("https://mcp.acme.com");
  });

  it("has no MCP server without a backend that serves one", () => {
    expect(withDefaults({ googleClientId: "1-acme" }).mcpUrl).toBeUndefined();
  });
});
