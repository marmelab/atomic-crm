import type { Company, Contact } from "../types";
import { exportToVCard } from "./contactModel";

const contact = {
  first_name: "Jane",
  last_name: "Doe",
  title: "VP, Sales",
  email_jsonb: [{ email: "jane@example.com", type: "Work" }],
  phone_jsonb: [],
  background: "Met at the conference.\r\nFollow up in May; send the deck",
} as unknown as Contact;

const company = { name: "Smith; Partners" } as Company;

describe("exportToVCard", () => {
  it("escapes commas and semicolons in text values", () => {
    const lines = exportToVCard(contact, company).split("\r\n");

    expect(lines).toContain("TITLE:VP\\, Sales");
    expect(lines).toContain("ORG:Smith\\; Partners");
  });

  it("keeps the note on a single line whatever the line endings", () => {
    const lines = exportToVCard(contact, company).split("\r\n");

    expect(lines).toContain(
      "NOTE:Met at the conference.\\nFollow up in May\\; send the deck",
    );
    expect(lines.every((line) => !line.includes("\r"))).toBe(true);
    expect(lines[lines.length - 1]).toBe("END:VCARD");
  });

  it("escapes the name components", () => {
    const lines = exportToVCard(
      { ...contact, first_name: "Mary;Ann", last_name: "O\\Brien" },
      company,
    ).split("\r\n");

    expect(lines).toContain("N:O\\\\Brien;Mary\\;Ann;;;");
    expect(lines).toContain("FN:Mary\\;Ann O\\\\Brien");
  });
});
