// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { verifySender } from "./verifySender";

const mockVerifyAlignedDkim = vi.hoisted(() => vi.fn());

vi.mock("./verifyDkim.ts", () => ({
  verifyAlignedDkim: (...args: unknown[]) => mockVerifyAlignedDkim(...args),
}));

const params = { fromEmail: "alice@acme.com", rawEmail: "raw" };

describe("verifySender", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("accepts an email with a DKIM signature aligned with the sender", async () => {
    mockVerifyAlignedDkim.mockResolvedValue("pass");

    const response = await verifySender(params);

    expect(response).toBeUndefined();
  });

  it("rejects an email without an aligned DKIM signature", async () => {
    mockVerifyAlignedDkim.mockResolvedValue("fail");

    const response = await verifySender(params);

    expect(response?.status).toBe(403);
  });

  it("rejects an email when Postmark does not send the raw email", async () => {
    const response = await verifySender({ fromEmail: "alice@acme.com" });

    expect(response?.status).toBe(403);
  });

  it("rejects an email whose raw content cannot be parsed", async () => {
    mockVerifyAlignedDkim.mockRejectedValue(new Error("malformed"));

    const response = await verifySender(params);

    expect(response?.status).toBe(403);
  });

  it("asks Postmark to retry when the DKIM key lookup fails temporarily", async () => {
    mockVerifyAlignedDkim.mockResolvedValue("temperror");

    const response = await verifySender(params);

    expect(response?.status).toBe(500);
  });
});
