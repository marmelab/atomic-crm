import { dkimVerify } from "npm:mailauth@7.3.0/lib/dkim/verify.js";

export type DkimResult = "pass" | "fail" | "temperror";

type DkimVerifyOptions = Parameters<typeof dkimVerify>[1];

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
): Promise<DkimResult> => {
  if (hasAmbiguousHeaders(rawEmail)) {
    return "fail";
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
    return "fail";
  }

  const fromDomain = fromEmail.split("@").pop()?.toLowerCase();
  const alignedSignatures = results.filter(
    (result) =>
      result.signingDomain?.toLowerCase() === fromDomain &&
      !result.canonBodyLengthLimited &&
      signsRequiredHeaders(result.signingHeaders?.keys),
  );
  if (alignedSignatures.some((result) => result.status.result === "pass")) {
    return "pass";
  }
  if (
    alignedSignatures.some((result) => result.status.result === "temperror")
  ) {
    return "temperror";
  }
  return "fail";
};
