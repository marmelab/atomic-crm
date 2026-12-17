/**
 * Writes the FakeRest demo data (tags, companies, contacts, notes, deals,
 * tasks) as an .xlsx file laid out like a Google Sheets CRM, one sheet per tab,
 * to test that edition with a realistic volume of records.
 *
 *   node scripts/generate-google-sheets-fixtures.mjs [attachments-folder-id]
 *   make generate-sheets-fixtures ATTACHMENTS_FOLDER=<attachments-folder-id>
 *
 * The team is the people the CRM is shared with in Google Drive, so the records
 * have no account manager: the fake sales match no Google account.
 *
 * Then, in a CRM created by the app, File > Import > Upload the file and choose
 * "Replace spreadsheet". That replaces the configuration tab too: pass the id
 * of the CRM's Attachments folder (the end of its Drive URL) to keep it. Reload
 * the app afterwards. Without that id, the attachments land at the root of your
 * Drive. The new configuration tab isn't protected: any teammate can edit it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { createServer } from "vite";

const OUTPUT_FILE = "test-data/google-sheets-fixtures.xlsx";

const server = await createServer({
  configFile: false,
  logLevel: "warn",
  appType: "custom",
  server: { middlewareMode: true, hmr: false, ws: false },
  // faker is CommonJS: bundle it so that its named exports resolve
  ssr: {
    noExternal: ["faker"],
    optimizeDeps: { include: ["faker/locale/en_US", "faker/locale/en"] },
  },
});
let modules;
try {
  modules = await Promise.all(
    [
      "fakerest/dataGenerator/index.ts",
      "googleSheets/schema.ts",
      "googleSheets/serialization.ts",
      "googleSheets/spreadsheet.ts",
    ].map((file) =>
      server.ssrLoadModule(`/src/components/atomic-crm/providers/${file}`),
    ),
  );
} finally {
  await server.close();
}
const [
  { default: generateData },
  { CONFIGURATION_TAB, SCHEMA_VERSION, TABS, TAB_NAMES },
  { serializeConfigurationTab, serializeRow },
  { columnLetter },
] = modules;

// The generator mixes Date objects and ISO strings: make them all ISO strings
const data = JSON.parse(JSON.stringify(generateData()));
const [attachmentsFolderId] = process.argv.slice(2);
TAB_NAMES.forEach((tab) =>
  data[tab].forEach((record) => {
    if ("sales_id" in record) record.sales_id = null;
  }),
);

/** [tab name, rows] in the layout of createSpreadsheet */
const sheets = [
  [
    CONFIGURATION_TAB,
    serializeConfigurationTab(
      {},
      { schemaVersion: SCHEMA_VERSION, attachmentsFolderId },
    ),
  ],
  ...TAB_NAMES.map((tab) => {
    const headers = Object.keys(TABS[tab]);
    return [
      tab,
      [
        headers,
        // The team is the sharing of the CRM: the fake sales stay out of it
        ...(tab === "sales" ? [] : data[tab]).map((record) =>
          serializeRow(tab, headers, record),
        ),
      ],
    ];
  }),
];

// Typed cells: Google Sheets keeps the text as text (ISO dates, phone numbers)
const strings = new Map();
const escapeXml = (text) =>
  text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);
const cellXml = (value, ref) => {
  if (value === "" || value == null) return "";
  if (typeof value === "number") return `<c r="${ref}"><v>${value}</v></c>`;
  if (typeof value === "boolean") {
    return `<c r="${ref}" t="b"><v>${Number(value)}</v></c>`;
  }
  if (!strings.has(value)) strings.set(value, strings.size);
  return `<c r="${ref}" t="s"><v>${strings.get(value)}</v></c>`;
};

const NS = "http://schemas.openxmlformats.org";
const MAIN_NS = `${NS}/spreadsheetml/2006/main`;
const REL_NS = `${NS}/officeDocument/2006/relationships`;
const CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml";
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const sheetPath = (index) => `worksheets/sheet${index + 1}.xml`;
const relationships = (targets) =>
  `${XML}<Relationships xmlns="${NS}/package/2006/relationships">${targets
    .map(
      ([type, target], index) =>
        `<Relationship Id="rId${index + 1}" Type="${REL_NS}/${type}" Target="${target}"/>`,
    )
    .join("")}</Relationships>`;

const worksheets = Object.fromEntries(
  sheets.map(([, rows], index) => [
    `xl/${sheetPath(index)}`,
    `${XML}<worksheet xmlns="${MAIN_NS}"><sheetData>${rows
      .map(
        (row, rowIndex) =>
          `<row r="${rowIndex + 1}">${row
            .map((cell, column) =>
              cellXml(cell, `${columnLetter(column + 1)}${rowIndex + 1}`),
            )
            .join("")}</row>`,
      )
      .join("")}</sheetData></worksheet>`,
  ]),
);

const files = {
  "[Content_Types].xml": `${XML}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${CONTENT_TYPE}.sheet.main+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="${CONTENT_TYPE}.sharedStrings+xml"/>${sheets
    .map(
      (_, index) =>
        `<Override PartName="/xl/${sheetPath(index)}" ContentType="${CONTENT_TYPE}.worksheet+xml"/>`,
    )
    .join("")}</Types>`,
  "_rels/.rels": relationships([["officeDocument", "xl/workbook.xml"]]),
  "xl/workbook.xml": `${XML}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets>${sheets
    .map(
      ([name], index) =>
        `<sheet name="${name}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
    )
    .join("")}</sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": relationships([
    ...sheets.map((_, index) => ["worksheet", sheetPath(index)]),
    ["sharedStrings", "sharedStrings.xml"],
  ]),
  ...worksheets,
  // After the worksheets, which collect the strings
  "xl/sharedStrings.xml": `${XML}<sst xmlns="${MAIN_NS}" uniqueCount="${strings.size}">${[
    ...strings.keys(),
  ]
    .map((text) => `<si><t xml:space="preserve">${escapeXml(text)}</t></si>`)
    .join("")}</sst>`,
};

/** A zip archive (the container of an .xlsx file), deflating each file */
const zip = (entries) => {
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const data = Buffer.from(content);
    const compressed = deflateRawSync(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4); // zip version
    header.writeUInt16LE(8, 8); // deflate
    header.writeUInt16LE(0x21, 12); // 1980-01-01
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    header.copy(entry, 6, 4, 30); // the fields both headers share
    entry.writeUInt32LE(offset, 42);
    parts.push(header, Buffer.from(name), compressed);
    directory.push(entry, Buffer.from(name));
    offset += header.length + name.length + compressed.length;
  }
  const count = Object.keys(entries).length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
};

mkdirSync(dirname(OUTPUT_FILE), { recursive: true });
writeFileSync(OUTPUT_FILE, zip(files));
// eslint-disable-next-line no-console
console.log(
  `${OUTPUT_FILE}: ${sheets.map(([name, rows]) => `${name} ${rows.length - 1}`).join(", ")}`,
);
