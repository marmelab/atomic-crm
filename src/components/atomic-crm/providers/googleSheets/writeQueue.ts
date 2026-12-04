import type { Identifier } from "ra-core";

import type { ConfigurationContextValue } from "../../root/ConfigurationContext";
import { CONFIGURATION_TAB, type TabName } from "./schema";
import {
  serializeConfigurationTab,
  serializeRow,
  type SpreadsheetMeta,
} from "./serialization";
import {
  isAuthError,
  isPermissionError,
  isRetryable,
  type Row,
  type SheetsClient,
  type ValueRange,
} from "./sheetsClient";
import { columnLetter, quoteTab, type TabState } from "./spreadsheet";

export type WriteQueueStatus =
  /** Nothing to save */
  | "saved"
  /** Changes waiting to be saved, or being saved */
  | "saving"
  /** Saving fails for more than a minute (quota, network): still retrying */
  | "retrying"
  /** The access token expired: saving resumes once the user signs in again */
  | "auth-needed"
  /** The user lost edit access to the spreadsheet */
  | "permission-denied"
  /** The spreadsheet refused the changes: retried on the next change or reload */
  | "error";

type PendingRecord = Record<string, unknown> | null; // null: deleted

// Google advises requests under 2 MB; keep a margin for the JSON envelope
const MAX_REQUEST_SIZE = 1_500_000;
const MAX_BACKOFF_MS = 32_000;
const VISIBLE_RETRY_AFTER_MS = 60_000;

export interface WriteQueueOptions {
  client: SheetsClient;
  spreadsheetId: string;
  /** The tabs as last read: column names and the row of each record */
  getTabs: () => Record<TabName, TabState>;
  getMeta: () => SpreadsheetMeta;
  /**
   * Called before saving. Re-reads the spreadsheet when it changed since the
   * last read (or when `force` is set, after a failed save), so that rows are
   * always located from fresh data.
   */
  beforeFlush?: (options: { force: boolean }) => Promise<void>;
  /** Called after saving, e.g. to remember the new version of the file */
  afterFlush?: () => Promise<void>;
  debounceMs?: number;
  retryBaseMs?: number;
}

/**
 * Buffers the changes of the CRM and saves them to the spreadsheet in a few
 * requests: successive changes of a record are merged into a single row write,
 * then one flush sends one request for all the updated rows, one per tab for
 * the new rows, and one for all the deleted rows. Failed saves are retried with
 * a backoff, and the changes are never dropped.
 */
export const createWriteQueue = ({
  client,
  spreadsheetId,
  getTabs,
  getMeta,
  beforeFlush,
  afterFlush,
  debounceMs = 1000,
  retryBaseMs = 1000,
}: WriteQueueOptions) => {
  let pending = new Map<TabName, Map<Identifier, PendingRecord>>();
  let pendingConfig: Partial<ConfigurationContextValue> | undefined;
  let configurationRowCount = 0;
  let status: WriteQueueStatus = "saved";
  let errorMessage: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let flushing: Promise<void> | undefined;
  let failingSince: number | undefined;
  let attempt = 0;
  let mustReload = false;
  const listeners = new Set<() => void>();

  const setStatus = (next: WriteQueueStatus, message?: string) => {
    if (next === status && message === errorMessage) return;
    status = next;
    errorMessage = message;
    listeners.forEach((listener) => listener());
  };

  const hasPending = () =>
    pendingConfig !== undefined ||
    [...pending.values()].some((records) => records.size > 0);

  const schedule = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), delay);
  };

  const takePending = () => {
    const taken = { records: pending, config: pendingConfig };
    pending = new Map();
    pendingConfig = undefined;
    return taken;
  };

  /** Puts back changes that failed to save, behind the ones made since */
  const restore = (taken: ReturnType<typeof takePending>) => {
    taken.records.forEach((records, tab) => {
      const current = pending.get(tab) ?? new Map();
      pending.set(tab, new Map([...records, ...current]));
    });
    pendingConfig ??= taken.config;
  };

  const flush = async (): Promise<void> => {
    if (flushing) {
      await flushing;
      if (hasPending() && status === "saving") return flush();
      return;
    }
    clearTimeout(timer);
    if (!hasPending()) return;
    flushing = save().finally(() => {
      flushing = undefined;
    });
    return flushing;
  };

  const save = async () => {
    setStatus("saving");
    try {
      await beforeFlush?.({ force: mustReload });
      mustReload = false;
    } catch (error) {
      return handleError(error);
    }
    const taken = takePending();
    try {
      await send(taken);
      attempt = 0;
      failingSince = undefined;
      await afterFlush?.();
      if (hasPending()) {
        schedule(debounceMs);
      } else {
        setStatus("saved");
      }
    } catch (error) {
      restore(taken);
      // The request may have been applied before failing: read the
      // spreadsheet again before retrying, to locate rows from fresh data
      mustReload = true;
      handleError(error);
    }
  };

  const handleError = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    if (isAuthError(error)) return setStatus("auth-needed", message);
    if (isPermissionError(error))
      return setStatus("permission-denied", message);
    if (!isRetryable(error)) return setStatus("error", message);
    failingSince ??= Date.now();
    const backoff = Math.min(retryBaseMs * 2 ** attempt++, MAX_BACKOFF_MS);
    schedule(backoff + Math.random() * retryBaseMs);
    setStatus(
      Date.now() - failingSince > VISIBLE_RETRY_AFTER_MS
        ? "retrying"
        : "saving",
      message,
    );
  };

  const send = async ({ records, config }: ReturnType<typeof takePending>) => {
    const tabs = getTabs();
    const updates: ValueRange[] = [];
    const creates = new Map<TabName, { ids: Identifier[]; rows: Row[] }>();
    const deletes: { tab: TabName; row: number }[] = [];

    records.forEach((tabRecords, tab) => {
      const { headers, rowById } = tabs[tab];
      tabRecords.forEach((record, id) => {
        const row = rowById.get(id);
        if (record === null) {
          if (row !== undefined) deletes.push({ tab, row });
        } else if (row !== undefined) {
          updates.push({
            range: `${quoteTab(tab)}!A${row}:${columnLetter(headers.length)}${row}`,
            values: [serializeRow(tab, headers, record)],
          });
        } else {
          const tabCreates = creates.get(tab) ?? { ids: [], rows: [] };
          tabCreates.ids.push(id);
          tabCreates.rows.push(serializeRow(tab, headers, record));
          creates.set(tab, tabCreates);
        }
      });
    });

    if (config) {
      const rows = serializeConfigurationTab(config, getMeta());
      const height = Math.max(rows.length, configurationRowCount);
      configurationRowCount = rows.length;
      updates.push({
        range: `${quoteTab(CONFIGURATION_TAB)}!A1:B${height}`,
        values: [
          ...rows,
          ...Array.from({ length: height - rows.length }, () => ["", ""]),
        ],
      });
    }

    for (const chunk of chunkBySize(updates, (update) => update.values ?? [])) {
      await client.batchUpdateValues(spreadsheetId, chunk);
    }

    for (const [tab, { ids, rows }] of creates) {
      let index = 0;
      for (const chunk of chunkBySize(rows, (row) => [row])) {
        const range = await client.append(spreadsheetId, tab, chunk);
        const firstRow = firstRowOf(range);
        chunk.forEach((_row, offset) =>
          tabs[tab].rowById.set(ids[index + offset], firstRow + offset),
        );
        index += chunk.length;
      }
    }

    if (deletes.length > 0) {
      // From the bottom up, so that each deletion leaves the next rows in place
      deletes.sort((a, b) => b.row - a.row);
      await client.batchUpdate(
        spreadsheetId,
        deletes.map(({ tab, row }) => ({
          deleteDimension: {
            range: {
              sheetId: tabs[tab].sheetId,
              dimension: "ROWS",
              startIndex: row - 1,
              endIndex: row,
            },
          },
        })),
      );
      deletes.forEach(({ tab, row }) => {
        const { rowById } = tabs[tab];
        rowById.forEach((otherRow, id) => {
          if (otherRow === row) rowById.delete(id);
          else if (otherRow > row) rowById.set(id, otherRow - 1);
        });
      });
    }
  };

  return {
    /** Saves the record (or deletes it, with null) on the next flush */
    enqueue: (tab: TabName, id: Identifier, record: PendingRecord) => {
      const tabRecords = pending.get(tab) ?? new Map();
      tabRecords.set(id, record);
      pending.set(tab, tabRecords);
      if (status === "saved") setStatus("saving");
      schedule(debounceMs);
    },
    enqueueConfiguration: (config: Partial<ConfigurationContextValue>) => {
      pendingConfig = config;
      if (status === "saved") setStatus("saving");
      schedule(debounceMs);
    },
    /** The changes not saved yet, to apply them again over a fresh read */
    getPending: () => ({ records: pending, config: pendingConfig }),
    setConfigurationRowCount: (count: number) => {
      configurationRowCount = count;
    },
    flush,
    hasPending,
    /** Retries now, e.g. after the user signed in again */
    resume: () => {
      attempt = 0;
      return flush();
    },
    getStatus: () => status,
    getError: () => errorMessage,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose: () => clearTimeout(timer),
  };
};

export type WriteQueue = ReturnType<typeof createWriteQueue>;

/** 'contacts'!A12:R14 → 12 */
const firstRowOf = (range: string) => {
  const match = /![A-Z]+(\d+)/.exec(range);
  if (!match)
    throw new Error(`Unexpected range in the append response: ${range}`);
  return Number(match[1]);
};

/** Splits a list so that each request stays under the size advised by Google */
const chunkBySize = <T>(items: T[], getRows: (item: T) => Row[]): T[][] => {
  const chunks: T[][] = [];
  let chunk: T[] = [];
  let size = 0;
  for (const item of items) {
    const itemSize = JSON.stringify(getRows(item)).length;
    if (chunk.length > 0 && size + itemSize > MAX_REQUEST_SIZE) {
      chunks.push(chunk);
      chunk = [];
      size = 0;
    }
    chunk.push(item);
    size += itemSize;
  }
  if (chunk.length > 0) chunks.push(chunk);
  return chunks;
};
