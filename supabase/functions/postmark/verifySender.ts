import { verifyAlignedDkim } from "./verifyDkim.ts";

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

  const dkimResult = await verifyAlignedDkim(rawEmail, fromEmail).catch(
    (error) => {
      console.error("Could not parse the raw email for DKIM:", error);
      return "fail" as const;
    },
  );
  if (dkimResult === "pass") return;
  if (dkimResult === "temperror") {
    return new Response("Temporary DKIM verification failure", {
      status: 500,
    });
  }

  console.warn(
    `Rejected email from ${fromEmail}: no DKIM signature aligned with the sender domain`,
  );
  return new Response("Unverified sender", { status: 403 });
};
