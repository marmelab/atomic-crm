import type { Identifier } from "ra-core";

import type { ConfigurationContextValue } from "../../root/ConfigurationContext";
import { i18nProvider } from "../commons/i18nProvider";
import { CONFIGURATION_TAB, TABS, type TabName } from "./schema";
import {
  serializeConfigurationTab,
  serializeRow,
  type SpreadsheetMeta,
} from "./serialization";
import {
  GoogleApiError,
  isAuthError,
  isPermissionError,
  isRetryable,
  type RowUpdate,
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
  /** The spreadsheet refused some changes: they are kept, and sent again on resume */
  | "error";

type PendingRecord = Record<string, unknown> | null; // null: deleted

/** A change to save: a record (null when deleted), or the settings */
export type Change =
  | { tab: TabName; id: Identifier; record: PendingRecord }
  | { config: Partial<ConfigurationContextValue> };

const changeKey = (change: Change) =>
  "config" in change ? CONFIGURATION_TAB : `${change.tab}:${change.id}`;

// Google advises requests under 2 MB; keep a margin for the JSON envelope
const MAX_REQUEST_SIZE = 1_500_000;
const MAX_BACKOFF_MS = 32_000;
const VISIBLE_RETRY_AFTER_MS = 60_000;

const noop = () => {};

export interface WriteQueueOptions {
  client: SheetsClient;
  spreadsheetId: string;
  /** The tabs as last read: column names and the row of each record */
  getTabs: () => Record<TabName, TabState>;
  getMeta: () => SpreadsheetMeta;
  /**
   * Called before saving. Re-reads the spreadsheet when it changed since the
   * last read (or when `force` is set, after a failed save), so that the
   * changes apply over fresh data.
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
 * the new rows, and one for all the deleted rows. Rows are located by id right
 * before writing. Failed saves are retried with a backoff, and the changes are
 * never dropped: the ones the spreadsheet refuses are set aside until resume().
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
  /** The changes not sent yet: a newer change of a record replaces the older one */
  let pending = new Map<string, Change>();
  /** The changes the spreadsheet refused, kept apart so that they block nothing */
  const refused = new Map<string, Change>();
  let refusal: string | undefined;
  let configurationRowCount = 0;
  let status: WriteQueueStatus = "saved";
  let errorMessage: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let flushing: Promise<void> | undefined;
  let sending: Promise<void> | undefined;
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

  const schedule = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), delay);
  };

  const add = (change: Change) => {
    const key = changeKey(change);
    pending.set(key, change);
    // A newer version replaces a refused one
    refused.delete(key);
    if (status === "saved") setStatus("saving");
    schedule(debounceMs);
  };

  /** Puts back changes that failed to save, behind the ones made since */
  const restore = (changes: Change[]) => {
    pending = new Map([
      ...changes.map((change): [string, Change] => [changeKey(change), change]),
      ...pending,
    ]);
  };

  const hasPending = () =>
    pending.size > 0 || refused.size > 0 || sending !== undefined;

  const flush = async (): Promise<void> => {
    if (flushing) {
      await flushing;
      if (pending.size > 0 && status === "saving") return flush();
      return;
    }
    clearTimeout(timer);
    if (pending.size === 0) return;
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
    const changes = [...pending.values()];
    pending = new Map();
    // Restores the changes before idle() resolves, so that a read waiting
    // for the save keeps them
    sending = sendIsolating(changes).catch((error) => {
      restore(changes);
      throw error;
    });
    try {
      await sending;
    } catch (error) {
      // The request may have been applied before failing: read the
      // spreadsheet again before retrying
      mustReload = true;
      return handleError(error);
    } finally {
      sending = undefined;
    }
    attempt = 0;
    failingSince = undefined;
    // The changes are saved: a failed check only delays the next read
    await afterFlush?.().catch((error) =>
      console.warn("[Google Sheets] Could not check for changes", error),
    );
    if (pending.size > 0) {
      schedule(debounceMs);
    } else if (refused.size > 0) {
      setStatus("error", refusal);
    } else {
      setStatus("saved");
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

  /**
   * Sends the changes. When the spreadsheet refuses them, sends the changes of
   * each tab (and the settings) on their own, and sets aside those it still
   * refuses, so that they never block the others. Sending changes again is
   * safe: rows are located by id before each write.
   */
  const sendIsolating = async (changes: Change[]): Promise<void> => {
    try {
      await send(changes);
    } catch (error) {
      if (isRetryable(error) || isAuthError(error) || isPermissionError(error))
        throw error;
      const groups = groupByTab(changes);
      if (groups.length > 1) {
        for (const group of groups) await sendIsolating(group);
        return;
      }
      // ponytail: a refused tab is set aside whole. The spreadsheet refuses a
      // tab (deleted, renamed) rather than a value, as values are checked
      // before being accepted (see checkRow). Bisect the tab's changes if
      // single values ever get refused, e.g. by a data validation rule.
      changes.forEach((change) => refused.set(changeKey(change), change));
      refusal = error instanceof Error ? error.message : String(error);
    }
  };

  /**
   * Reads the header row and the id column of the tabs right before writing
   * to them, to locate the rows from fresh data: a teammate may have added or
   * deleted rows since the last read.
   * ponytail: edit conflicts are out of scope. Rows are located, not locked:
   * rows a teammate inserts or deletes during the save shift ours, so a write
   * (or a deletion, sent last) may hit another record. Anchor the rows with
   * developer metadata if that ever matters.
   */
  const locateRows = async (
    tabs: Record<TabName, TabState>,
    tabNames: TabName[],
  ) => {
    if (tabNames.length === 0) return;
    const ranges = tabNames.flatMap((tab) => {
      const column = columnLetter(tabs[tab].headers.indexOf("id") + 1);
      if (!column) {
        throw new GoogleApiError(
          i18nProvider.translate("crm.google_sheets.errors.no_id_column", {
            tab,
          }),
          400,
        );
      }
      return [`${quoteTab(tab)}!1:1`, `${quoteTab(tab)}!${column}:${column}`];
    });
    const valueRanges = await client.batchGet(spreadsheetId, ranges);
    tabNames.forEach((tab, index) => {
      const [headerRow = []] = valueRanges[2 * index]?.values ?? [];
      const headers = headerRow.map((header) => String(header).trim());
      if (headers.join("\t") !== tabs[tab].headers.join("\t")) {
        // Retried after a full read, which gives the new columns
        throw new GoogleApiError(
          i18nProvider.translate("crm.google_sheets.errors.columns_changed", {
            tab,
          }),
          409,
        );
      }
      const { rowById } = tabs[tab];
      rowById.clear();
      valueRanges[2 * index + 1]?.values?.forEach(([cell], row) => {
        // A sale id is a Drive permission id, too long for a number
        const id = TABS[tab].id === "string" ? String(cell) : Number(cell);
        // Same rules as parseTab: no header, no empty id, first row wins
        if (row === 0 || cell === undefined || cell === "") return;
        if (Number.isNaN(id) || rowById.has(id)) return;
        rowById.set(id, row + 1);
      });
    });
  };

  const send = async (changes: Change[]) => {
    const tabs = getTabs();
    await locateRows(tabs, [
      ...new Set(
        changes.flatMap((change) => ("tab" in change ? [change.tab] : [])),
      ),
    ]);
    const updates: ValueRange<RowUpdate>[] = [];
    const creates = new Map<
      TabName,
      { ids: Identifier[]; rows: RowUpdate[] }
    >();
    const deletedIds: { tab: TabName; id: Identifier }[] = [];

    changes.forEach((change) => {
      if ("config" in change) {
        const rows = serializeConfigurationTab(change.config, getMeta());
        const height = Math.max(rows.length, configurationRowCount);
        configurationRowCount = rows.length;
        updates.push({
          range: `${quoteTab(CONFIGURATION_TAB)}!A1:B${height}`,
          values: [
            ...rows,
            ...Array.from({ length: height - rows.length }, () => ["", ""]),
          ],
        });
        return;
      }
      const { tab, id, record } = change;
      const { headers, rowById } = tabs[tab];
      const row = rowById.get(id);
      if (record === null) {
        // Located after the inserts below, which may move the row
        if (row !== undefined) deletedIds.push({ tab, id });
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

    for (const chunk of chunkBySize(updates, (update) => update.values ?? [])) {
      await client.batchUpdateValues(spreadsheetId, chunk);
    }

    for (const [tab, { ids, rows }] of creates) {
      const { rowById } = tabs[tab];
      let index = 0;
      for (const chunk of chunkBySize(rows, (row) => [row])) {
        const range = await client.append(spreadsheetId, tab, chunk);
        const firstRow = firstRowOf(range);
        // The new rows are inserted: the rows below them move down
        rowById.forEach((row, id) => {
          if (row >= firstRow) rowById.set(id, row + chunk.length);
        });
        chunk.forEach((_row, offset) =>
          rowById.set(ids[index + offset], firstRow + offset),
        );
        index += chunk.length;
      }
    }

    const deletes = deletedIds.map(({ tab, id }) => ({
      tab,
      row: tabs[tab].rowById.get(id)!,
    }));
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
    enqueue: (tab: TabName, id: Identifier, record: PendingRecord) =>
      add({ tab, id, record }),
    enqueueConfiguration: (config: Partial<ConfigurationContextValue>) =>
      add({ config }),
    /**
     * The changes not saved yet (refused ones first, so that newer ones win),
     * to apply them again over a fresh read
     */
    getPending: (): Change[] => [...refused.values(), ...pending.values()],
    setConfigurationRowCount: (count: number) => {
      configurationRowCount = count;
    },
    flush,
    /** True while some changes are not saved, including refused ones */
    hasPending,
    /**
     * Saves the changes before leaving the CRM (signing out, switching CRM).
     * When some can't be saved (expired token, network, refused changes),
     * drops them only if `confirmDiscard` agrees. Resolves to false otherwise:
     * the user stays, and the changes are kept.
     */
    saveBeforeLeaving: async (confirmDiscard: () => boolean) => {
      await flush().catch(noop);
      if (hasPending() && !confirmDiscard()) return false;
      clearTimeout(timer);
      pending = new Map();
      refused.clear();
      setStatus("saved");
      return true;
    },
    /** Resolves once no save is in progress, e.g. to read the spreadsheet again */
    idle: () => sending?.then(noop, noop) ?? Promise.resolve(),
    /** Retries now, including the refused changes, e.g. after the user signed in again */
    resume: () => {
      attempt = 0;
      restore([...refused.values()]);
      refused.clear();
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

/** The settings in a group of their own, then the changes of each tab */
const groupByTab = (changes: Change[]): Change[][] => {
  const groups = new Map<string, Change[]>();
  changes.forEach((change) => {
    const key = "config" in change ? CONFIGURATION_TAB : change.tab;
    const group = groups.get(key) ?? [];
    group.push(change);
    groups.set(key, group);
  });
  return [...groups.values()];
};

/** Splits a list so that each request stays under the size advised by Google */
const chunkBySize = <T>(
  items: T[],
  getRows: (item: T) => RowUpdate[],
): T[][] => {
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
