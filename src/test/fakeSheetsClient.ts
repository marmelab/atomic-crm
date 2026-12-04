import {
  GoogleApiError,
  type CellValue,
  type Row,
  type SheetsClient,
} from "@/components/atomic-crm/providers/googleSheets/sheetsClient";

/**
 * In-memory fake of the Google Sheets and Drive APIs used by the Google Sheets
 * edition, for tests. It mimics what the code relies on: trailing empty cells
 * and rows are omitted on read, append writes after the last row, the Drive
 * version increases on every change, and every call is logged in `calls`.
 */
export const createFakeSheetsClient = ({
  canEdit = true,
}: { canEdit?: boolean } = {}) => {
  const tabs = new Map<string, { sheetId: number; rows: CellValue[][] }>();
  const files = new Map<
    string,
    { name: string; content?: Blob; parents?: string[] }
  >();
  const calls: string[] = [];
  const failures: GoogleApiError[] = [];
  let nextId = 1;
  let version = 1;
  let lastModifiedByMe = true;

  const log = (method: string) => {
    calls.push(method);
    const failure = failures.shift();
    if (failure) throw failure;
  };
  const changed = () => {
    version++;
    lastModifiedByMe = true;
  };
  const getTab = (title: string) => {
    const tab = tabs.get(title);
    if (!tab) {
      throw new GoogleApiError(`Unable to parse range: ${title}`, 400);
    }
    return tab;
  };
  const trimmed = (rows: CellValue[][]) => {
    const result = rows.map((row) => {
      const copy = [...row];
      while (copy.length && (copy.at(-1) === "" || copy.at(-1) === undefined))
        copy.pop();
      return copy.map((cell) => cell ?? "");
    });
    while (result.length && result.at(-1)!.length === 0) result.pop();
    return result;
  };
  const writeCells = (
    title: string,
    startRow: number,
    startColumn: number,
    values: Row[],
  ) => {
    const { rows } = getTab(title);
    values.forEach((row, rowOffset) => {
      const target = (rows[startRow + rowOffset] ??= []);
      row.forEach((cell, columnOffset) => {
        target[startColumn + columnOffset] = cell;
      });
    });
    for (let index = 0; index < rows.length; index++) rows[index] ??= [];
  };

  const client: SheetsClient = {
    getSheets: async () => {
      log("getSheets");
      return [...tabs].map(([title, { sheetId }]) => ({ sheetId, title }));
    },
    batchGet: async (_id, ranges) => {
      log("batchGet");
      return ranges.map((range) => {
        const { title } = parseRange(range);
        return { range, values: trimmed(getTab(title).rows) as Row[] };
      });
    },
    batchUpdateValues: async (_id, data) => {
      log("batchUpdateValues");
      data.forEach(({ range, values = [] }) => {
        const { title, row, column } = parseRange(range);
        writeCells(title, row, column, values);
      });
      changed();
      return {};
    },
    append: async (_id, title, values) => {
      log("append");
      const start = trimmed(getTab(title).rows).length;
      writeCells(title, start, 0, values);
      changed();
      const width = Math.max(1, ...values.map((row) => row.length));
      return `${title}!A${start + 1}:${columnName(width)}${start + values.length}`;
    },
    batchUpdate: async (_id, requests) => {
      log("batchUpdate");
      for (const request of requests as SheetRequest[]) {
        if (request.addSheet) {
          tabs.set(request.addSheet.properties.title, {
            sheetId: nextId++,
            rows: [],
          });
        } else if (request.deleteDimension) {
          const { sheetId, startIndex, endIndex } =
            request.deleteDimension.range;
          const tab = [...tabs.values()].find(
            (candidate) => candidate.sheetId === sheetId,
          );
          if (!tab) throw new GoogleApiError("No grid with id", 400);
          tab.rows.splice(startIndex, endIndex - startIndex);
        }
      }
      changed();
      return {};
    },
    createSpreadsheet: async (body) => {
      log("createSpreadsheet");
      const { sheets = [] } = body as CreateBody;
      sheets.forEach(({ properties, data = [] }) => {
        tabs.set(properties.title, {
          sheetId: nextId++,
          rows: (data[0]?.rowData ?? []).map(({ values = [] }) =>
            values.map(
              ({ userEnteredValue: value }) =>
                value.stringValue ?? value.numberValue ?? value.boolValue ?? "",
            ),
          ),
        });
      });
      changed();
      return { spreadsheetId: "spreadsheet-1" };
    },
    getFile: async (fileId) => {
      log("getFile");
      return {
        id: fileId,
        version: String(version),
        capabilities: { canEdit },
        lastModifyingUser: { me: lastModifiedByMe },
        parents: files.get(fileId)?.parents ?? ["root"],
      };
    },
    createFolder: async (name) => {
      log("createFolder");
      const id = `folder-${nextId++}`;
      files.set(id, { name });
      return {
        id,
        webViewLink: `https://drive.google.com/drive/folders/${id}`,
      };
    },
    moveFile: async () => {
      log("moveFile");
      return {};
    },
    uploadFile: async (metadata, content) => {
      log("uploadFile");
      const id = `file-${nextId++}`;
      files.set(id, {
        name: metadata.name,
        content,
        parents: metadata.parents,
      });
      return { id, webViewLink: `https://drive.google.com/file/d/${id}/view` };
    },
    updateFileContent: async (fileId, content) => {
      log("updateFileContent");
      files.set(fileId, { ...files.get(fileId)!, content });
      return { id: fileId };
    },
    downloadFile: async (fileId) => {
      log("downloadFile");
      const file = files.get(fileId);
      if (!file?.content) throw new GoogleApiError("File not found", 404);
      return file.content;
    },
    findAppDataFile: async (name) => {
      log("findAppDataFile");
      return [...files].find(([, file]) => file.name === name)?.[0];
    },
  };

  return {
    client,
    calls,
    /** The rows of a tab, as the Sheets API would return them */
    read: (title: string) => trimmed(getTab(title).rows),
    /** Simulates an edit by a teammate, or directly in the spreadsheet */
    editByTeammate: (title: string, rows: CellValue[][]) => {
      getTab(title).rows = rows.map((row) => [...row]);
      version++;
      lastModifiedByMe = false;
    },
    /** The next calls fail with these errors, in order */
    failNext: (...errors: GoogleApiError[]) => failures.push(...errors),
    countCalls: (method: string) =>
      calls.filter((call) => call === method).length,
  };
};

export type FakeSheetsClient = ReturnType<typeof createFakeSheetsClient>;

const columnIndex = (letters: string) =>
  [...letters].reduce(
    (index, letter) => index * 26 + letter.charCodeAt(0) - 64,
    0,
  ) - 1;

const columnName = (column: number): string => {
  let letters = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
};

/** 'contacts'!B3:F3 → { title: "contacts", row: 2, column: 1 } (0-based) */
const parseRange = (range: string) => {
  const match = /^'?(.+?)'?(?:!([A-Z]+)(\d+)(?::[A-Z]+\d+)?)?$/.exec(range);
  if (!match) throw new GoogleApiError(`Unable to parse range: ${range}`, 400);
  const [, title, letters = "A", row = "1"] = match;
  return { title, row: Number(row) - 1, column: columnIndex(letters) };
};

interface SheetRequest {
  addSheet?: { properties: { title: string } };
  deleteDimension?: {
    range: { sheetId: number; startIndex: number; endIndex: number };
  };
}

interface CreateBody {
  sheets?: {
    properties: { title: string };
    data?: {
      rowData?: {
        values?: {
          userEnteredValue: {
            stringValue?: string;
            numberValue?: number;
            boolValue?: boolean;
          };
        }[];
      }[];
    }[];
  }[];
}
