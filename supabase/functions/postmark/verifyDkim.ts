import { dkimVerify } from "npm:mailauth@8.2.2/lib/dkim/verify.js";

export type DkimVerdict =
  { result: "pass" } | { result: "fail" | "temperror"; reason: string };

type DkimVerifyOptions = Parameters<typeof dkimVerify>[1];
type DkimSignatureResult = Awaited<
  ReturnType<typeof dkimVerify>
>["results"][number];

const SINGLE_HEADERS = [
  "from",
  "sender",
  "reply-to",
  "to",
  "cc",
  "subject",
  "date",
  "message-id",
  "mime-version",
  "content-type",
  "content-transfer-encoding",
];
const REQUIRED_SIGNED_HEADERS = ["from", "subject"];

const signsRequiredHeaders = (signedHeaderKeys = "") => {
  const signedHeaders = signedHeaderKeys
    .toLowerCase()
    .split(":")
    .map((key) => key.trim());
  return REQUIRED_SIGNED_HEADERS.every((header) =>
    signedHeaders.includes(header),
  );
};

const hasAmbiguousHeaders = (rawEmail: string) => {
  const headerBlock = rawEmail.split(/\r?\n\r?\n/, 1)[0];
  if (/\r(?!\n)/.test(headerBlock)) {
    return true;
  }
  const names = headerBlock
    .split(/\r?\n/)
    .filter((line) => line && !/^\s/.test(line))
    .map((line) => line.split(":", 1)[0].trim().toLowerCase());
  return SINGLE_HEADERS.some(
    (header) => names.filter((name) => name === header).length > 1,
  );
};

export const verifyAlignedDkim = async (
  rawEmail: string,
  fromEmail: string,
  options: DkimVerifyOptions = {},
): Promise<DkimVerdict> => {
  if (hasAmbiguousHeaders(rawEmail)) {
    return {
      result: "fail",
      reason:
        "duplicate or malformed headers, the email may have been tampered with",
    };
  }

  const { headerFrom, fromFields, results } = await dkimVerify(rawEmail, {
    rejectRsaSha1: true,
    ...options,
  });
  if (
    fromFields !== 1 ||
    headerFrom.length !== 1 ||
    headerFrom[0].toLowerCase() !== fromEmail.toLowerCase()
  ) {
    return {
      result: "fail",
      reason: "the From header does not match the sender address",
    };
  }

  const fromDomain = fromEmail.split("@").pop()?.toLowerCase() ?? "";
  return verdictFromSignatures(results, fromDomain);
};

const verdictFromSignatures = (
  results: DkimSignatureResult[],
  fromDomain: string,
): DkimVerdict => {
  const domainSignatures = results.filter(
    (result) => result.signingDomain?.toLowerCase() === fromDomain,
  );
  if (domainSignatures.length === 0) {
    return {
      result: "fail",
      reason: `no DKIM signature from ${fromDomain}, the domain may not sign its emails`,
    };
  }

  const alignedSignatures = domainSignatures.filter(
    (result) =>
      !result.canonBodyLengthLimited &&
      signsRequiredHeaders(result.signingHeaders?.keys),
  );
  if (alignedSignatures.length === 0) {
    return {
      result: "fail",
      reason: `the DKIM signature from ${fromDomain} does not cover the From and Subject headers and the whole body`,
    };
  }

  if (alignedSignatures.some((result) => result.status.result === "pass")) {
    return { result: "pass" };
  }
  const temporaryError = alignedSignatures.find(
    (result) => result.status.result === "temperror",
  );
  if (temporaryError) {
    return {
      result: "temperror",
      reason: `could not check the DKIM signature from ${fromDomain}: ${temporaryError.status.comment || "temporary error"}`,
    };
  }
  return {
    result: "fail",
    reason: `invalid DKIM signature from ${fromDomain} (${alignedSignatures[0].status.comment || alignedSignatures[0].status.result}), the email may have been modified after signing`,
  };
};
