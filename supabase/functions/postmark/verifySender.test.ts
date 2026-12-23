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
    mockVerifyAlignedDkim.mockResolvedValue({ result: "pass" });

    const response = await verifySender(params);

    expect(response).toBeUndefined();
  });

  it("rejects an email without an aligned DKIM signature and logs why", async () => {
    mockVerifyAlignedDkim.mockResolvedValue({
      result: "fail",
      reason: "invalid DKIM signature from acme.com",
    });

    const response = await verifySender(params);

    expect(response?.status).toBe(403);
    expect(console.warn).toHaveBeenCalledWith(
      "Rejected email from alice@acme.com: invalid DKIM signature from acme.com",
    );
  });

  it("rejects an email when Postmark does not send the raw email", async () => {
    const response = await verifySender({ fromEmail: "alice@acme.com" });

    expect(response?.status).toBe(403);
  });

  it("rejects an email whose raw content cannot be parsed", async () => {
    mockVerifyAlignedDkim.mockRejectedValue(new Error("malformed"));

    const response = await verifySender(params);

    expect(response?.status).toBe(403);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("could not parse the raw email"),
    );
  });

  it("asks Postmark to retry when the DKIM key lookup fails temporarily, and logs why", async () => {
    mockVerifyAlignedDkim.mockResolvedValue({
      result: "temperror",
      reason: "could not check the DKIM signature from acme.com: DNS timeout",
    });

    const response = await verifySender(params);

    expect(response?.status).toBe(500);
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("DNS timeout"),
    );
  });
});
