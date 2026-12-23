import { type DkimVerdict, verifyAlignedDkim } from "./verifyDkim.ts";

export const verifySender = async ({
  fromEmail,
  rawEmail,
}: {
  fromEmail: string;
  rawEmail?: string;
}) => {
  if (!rawEmail) {
    console.warn(
      `Rejected email from ${fromEmail}: no RawEmail to check DKIM (enable "Include raw email content in JSON payload" in Postmark)`,
    );
    return new Response("Unverified sender", { status: 403 });
  }

  const verdict = await verifyAlignedDkim(rawEmail, fromEmail).catch(
    (error): DkimVerdict => ({
      result: "fail",
      reason: `could not parse the raw email: ${error}`,
    }),
  );
  if (verdict.result === "pass") return;
  if (verdict.result === "temperror") {
    console.error(
      `Temporary DKIM failure for email from ${fromEmail}, Postmark will retry: ${verdict.reason}`,
    );
    return new Response("Temporary DKIM verification failure", {
      status: 500,
    });
  }

  console.warn(`Rejected email from ${fromEmail}: ${verdict.reason}`);
  return new Response("Unverified sender", { status: 403 });
};
