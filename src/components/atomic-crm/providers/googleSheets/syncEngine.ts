import type { SheetsClient } from "./sheetsClient";

export const POLL_INTERVALS = {
  /** While the user interacts with the page */
  active: 30_000,
  /** After 5 minutes without interaction */
  idle: 2 * 60_000,
  /** After 30 minutes without interaction */
  away: 5 * 60_000,
};
const IDLE_AFTER = 5 * 60_000;
const AWAY_AFTER = 30 * 60_000;

const FILE_FIELDS = "version,capabilities(canEdit),lastModifyingUser(me)";

export interface SyncEngineOptions {
  client: SheetsClient;
  spreadsheetId: string;
  /** The Drive version of the file when it was read */
  version: string | undefined;
  /** Reads the spreadsheet again and replaces the data in memory */
  reload: () => Promise<void>;
  /**
   * Resolves once no save is in progress. A read made in the middle of a save
   * could miss some of its rows, and replace the data with a stale copy.
   */
  whenIdle?: () => Promise<void>;
  onCanEditChange?: (canEdit: boolean) => void;
}

/**
 * Detects the changes made by teammates (or directly in the spreadsheet) at a
 * minimal API cost: it polls the Drive version of the file, a tiny metadata
 * call, and reads the spreadsheet again only when the version changed. Polling
 * stops while the tab is hidden, and slows down while the user is idle.
 *
 * Tabs of the same CRM tell each other when they saved changes, so that each
 * reads them, as their own writes don't count as foreign changes.
 */
export const createSyncEngine = ({
  client,
  spreadsheetId,
  version,
  reload,
  whenIdle,
  onCanEditChange,
}: SyncEngineOptions) => {
  let knownVersion = version;
  let flushedSinceCheck = false;
  let changedByOtherTab = false;
  let lastInteraction = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let scheduledDelay = 0;
  let checking: Promise<void> | undefined;
  let stopped = false;
  const channel = new BroadcastChannel(
    `atomic-crm-sheets.sync.${spreadsheetId}`,
  );

  const interval = () => {
    const inactivity = Date.now() - lastInteraction;
    if (inactivity > AWAY_AFTER) return POLL_INTERVALS.away;
    if (inactivity > IDLE_AFTER) return POLL_INTERVALS.idle;
    return POLL_INTERVALS.active;
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = undefined;
    if (stopped || document.visibilityState !== "visible") return;
    scheduledDelay = interval();
    timer = setTimeout(async () => {
      try {
        await check();
      } catch (error) {
        // Errors are surfaced by the session and the write queue; keep polling
        console.warn("[Google Sheets] Could not check for changes", error);
      }
      schedule();
    }, scheduledDelay);
  };

  /**
   * Reads the spreadsheet again if it changed since the last read, or always
   * with `force`. Concurrent calls share the same check, except a forced one,
   * which runs after it: the check in progress may not read the spreadsheet.
   */
  const check = ({
    force = false,
  }: { force?: boolean } = {}): Promise<void> => {
    if (checking && force) {
      const forced = () => check({ force });
      return checking.then(forced, forced);
    }
    if (checking) return checking;
    checking = (async () => {
      const file = await client.getFile(spreadsheetId, FILE_FIELDS);
      onCanEditChange?.(file.capabilities?.canEdit ?? false);
      // Our own saves change the version too: they need no reload, unless
      // another tab saved, or someone else wrote last.
      // ponytail: edit conflicts are out of scope. A teammate's save landing
      // in the middle of ours passes for ours, and shows at the next change
      // of someone else. Reload at the next poll after our saves if it matters.
      const ownChange = flushedSinceCheck && file.lastModifyingUser?.me;
      const changed = file.version !== knownVersion && !ownChange;
      flushedSinceCheck = false;
      if (force || changed || changedByOtherTab) {
        changedByOtherTab = false;
        await whenIdle?.();
        await reload();
      }
      knownVersion = file.version;
    })().finally(() => {
      checking = undefined;
    });
    return checking;
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") {
      void check().catch(() => {});
    }
    schedule();
  };

  const onInteraction = () => {
    lastInteraction = Date.now();
    // Back from a long pause: poll at the active pace again
    if (scheduledDelay > POLL_INTERVALS.active) schedule();
  };

  channel.onmessage = ({ data }: MessageEvent<{ type: string }>) => {
    if (data.type === "flushed") changedByOtherTab = true;
  };

  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pointerdown", onInteraction, { passive: true });
  window.addEventListener("keydown", onInteraction, { passive: true });
  schedule();

  return {
    check,
    /** To call after the write queue saved changes */
    markFlushed: () => {
      flushedSinceCheck = true;
      channel.postMessage({ type: "flushed" });
    },
    dispose: () => {
      stopped = true;
      clearTimeout(timer);
      channel.close();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pointerdown", onInteraction);
      window.removeEventListener("keydown", onInteraction);
    },
  };
};

export type SyncEngine = ReturnType<typeof createSyncEngine>;
