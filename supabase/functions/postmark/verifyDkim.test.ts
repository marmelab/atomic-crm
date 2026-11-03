// @vitest-environment node
import { generateKeyPairSync } from "node:crypto";
import { describe, it, expect } from "vitest";
import { dkimSign } from "npm:mailauth@8.0.4";
import { verifyAlignedDkim } from "./verifyDkim";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" });
const publicKeyBase64 = publicKey
  .export({ type: "spki", format: "der" })
  .toString("base64");

const publishedKeys = new Set([
  "s1._domainkey.acme.com",
  "s1._domainkey.evil.com",
  "s1._domainkey.mail.acme.com",
]);

const resolver = async (name: string) => {
  if (publishedKeys.has(name)) {
    return [[`v=DKIM1; k=rsa; p=${publicKeyBase64}`]];
  }
  throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
};

const failingResolver = async () => {
  throw Object.assign(new Error("timeout"), { code: "ETIMEOUT" });
};

const buildEmail = ({
  from = "Alice <alice@acme.com>",
  extraHeaders = "",
  body = "Client confirmed the meeting.",
} = {}) =>
  [
    `From: ${from}`,
    "To: Bob <bob@client.com>",
    "Subject: Call notes",
    "Date: Fri, 30 Oct 2026 13:49:29 +0000",
    "Message-ID: <test@acme.com>",
    ...(extraHeaders ? [extraHeaders] : []),
    "",
    body,
    "",
  ].join("\r\n");

const sign = async (
  rawEmail: string,
  {
    signingDomain = "acme.com",
    headerList = undefined as string[] | undefined,
    maxBodyLength = undefined as number | undefined,
  } = {},
) => {
  const { signatures } = await dkimSign(rawEmail, {
    headerList,
    signatureData: [
      {
        signingDomain,
        selector: "s1",
        privateKey: privateKeyPem,
        maxBodyLength,
      },
    ],
  });
  return signatures + rawEmail;
};

describe("verifyAlignedDkim", () => {
  it("passes an email signed by the sender's own domain", async () => {
    const signed = await sign(buildEmail());

    const result = await verifyAlignedDkim(signed, "alice@acme.com", {
      resolver,
    });

    expect(result).toEqual({ result: "pass" });
  });

  it("passes an email signed with the headers Microsoft 365 signs, which exclude To", async () => {
    const signed = await sign(buildEmail(), {
      headerList: [
        "from",
        "date",
        "subject",
        "message-id",
        "content-type",
        "mime-version",
      ],
    });

    const result = await verifyAlignedDkim(signed, "alice@acme.com", {
      resolver,
    });

    expect(result).toEqual({ result: "pass" });
  });

  it("fails an email without any DKIM signature, blaming the sender's domain", async () => {
    const result = await verifyAlignedDkim(buildEmail(), "alice@acme.com", {
      resolver,
    });

    expect(result).toEqual({
      result: "fail",
      reason: expect.stringContaining("no DKIM signature from acme.com"),
    });
  });

  it("fails an email whose body was changed after signing, reporting a tampered email", async () => {
    const signed = await sign(buildEmail());
    const tampered = signed.replace("meeting", "new IBAN");

    const result = await verifyAlignedDkim(tampered, "alice@acme.com", {
      resolver,
    });

    expect(result).toEqual({
      result: "fail",
      reason: expect.stringContaining("modified after signing"),
    });
  });

  it("fails an email whose subject was changed after signing, reporting a tampered email", async () => {
    const signed = await sign(buildEmail());
    const tampered = signed.replace(
      "Subject: Call notes",
      "Subject: New IBAN FR76 ATTACKER",
    );

    const result = await verifyAlignedDkim(tampered, "alice@acme.com", {
      resolver,
    });

    expect(result).toEqual({
      result: "fail",
      reason: expect.stringContaining("modified after signing"),
    });
  });

  it("fails a valid signature from a domain other than the sender's", async () => {
    const signed = await sign(buildEmail(), { signingDomain: "evil.com" });

    const result = await verifyAlignedDkim(signed, "alice@acme.com", {
      resolver,
    });

    expect(result).toMatchObject({ result: "fail" });
  });

  it("fails a signature from a subdomain of the sender's domain", async () => {
    const signed = await sign(buildEmail(), {
      signingDomain: "mail.acme.com",
    });

    const result = await verifyAlignedDkim(signed, "alice@acme.com", {
      resolver,
    });

    expect(result).toMatchObject({ result: "fail" });
  });

  it("fails when the signed From is not the address Postmark parsed", async () => {
    const signed = await sign(buildEmail());

    const result = await verifyAlignedDkim(signed, "boss@acme.com", {
      resolver,
    });

    expect(result).toMatchObject({ result: "fail" });
  });

  it("fails an email with an extra unsigned To header prepended", async () => {
    const signed = await sign(buildEmail());

    const result = await verifyAlignedDkim(
      `To: victim@other.com\r\n${signed}`,
      "alice@acme.com",
      { resolver },
    );

    expect(result).toMatchObject({ result: "fail" });
  });

  it("fails an email with an extra Content-Type that could change how the body is parsed", async () => {
    const signed = await sign(
      buildEmail({ extraHeaders: "Content-Type: text/plain; charset=utf-8" }),
    );

    const result = await verifyAlignedDkim(
      `Content-Type: multipart/mixed; boundary="x"\r\n${signed}`,
      "alice@acme.com",
      { resolver },
    );

    expect(result).toMatchObject({ result: "fail" });
  });

  it("fails an email hiding a header behind a bare carriage return", async () => {
    const signed = await sign(buildEmail());

    const result = await verifyAlignedDkim(
      `X-Note: a\rTo: victim@other.com\r\n${signed}`,
      "alice@acme.com",
      { resolver },
    );

    expect(result).toMatchObject({ result: "fail" });
  });

  it("fails a signature that does not cover the Subject, which is copied into the note", async () => {
    const signed = await sign(buildEmail(), {
      headerList: ["from", "to", "date", "message-id"],
    });
    const replayed = signed.replace(
      "Subject: Call notes",
      "Subject: New IBAN FR76 ATTACKER",
    );

    const result = await verifyAlignedDkim(replayed, "alice@acme.com", {
      resolver,
    });

    expect(result).toMatchObject({ result: "fail" });
  });

  it("fails a signature that only covers the beginning of the body", async () => {
    const signed = await sign(buildEmail(), { maxBodyLength: 10 });

    const result = await verifyAlignedDkim(
      `${signed}Appended by an attacker\r\n`,
      "alice@acme.com",
      { resolver },
    );

    expect(result).toMatchObject({ result: "fail" });
  });

  it("reports a temporary error when the signing key cannot be resolved", async () => {
    const signed = await sign(buildEmail());

    const result = await verifyAlignedDkim(signed, "alice@acme.com", {
      resolver: failingResolver,
    });

    expect(result).toMatchObject({ result: "temperror" });
  });
});
