import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSheetsClient } from "@/test/fakeSheetsClient";
import {
  createSyncEngine,
  POLL_INTERVALS,
  type SyncEngine,
} from "./syncEngine";

describe("syncEngine", () => {
  let engines: SyncEngine[];
  let visibility: DocumentVisibilityState;

  const setup = async ({
    whenIdle,
  }: { whenIdle?: () => Promise<void> } = {}) => {
    const fake = createFakeSheetsClient();
    await fake.client.batchUpdate("spreadsheet-1", [
      { addSheet: { properties: { title: "tags" } } },
    ]);
    const { version } = await fake.client.getFile("spreadsheet-1", "version");
    fake.calls.length = 0;
    const reload = vi.fn(async () => {});
    const engine = createSyncEngine({
      client: fake.client,
      spreadsheetId: "spreadsheet-1",
      version,
      reload,
      whenIdle,
    });
    engines.push(engine);
    return { fake, reload, engine };
  };

  const setVisibility = (state: DocumentVisibilityState) => {
    visibility = state;
    document.dispatchEvent(new Event("visibilitychange"));
  };

  beforeEach(() => {
    engines = [];
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(
      () => visibility,
    );
    vi.useFakeTimers();
  });

  afterEach(() => {
    engines.forEach((engine) => engine.dispose());
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("only checks the file version while nothing changes", async () => {
    const { fake, reload } = await setup();

    await vi.advanceTimersByTimeAsync(POLL_INTERVALS.active * 3);

    expect(fake.countCalls("getFile")).toBe(3);
    expect(fake.countCalls("batchGet")).toBe(0);
    expect(reload).not.toHaveBeenCalled();
  });

  it("reads the spreadsheet again when a teammate changed it", async () => {
    const { fake, reload } = await setup();

    fake.editByTeammate("tags", [["id", "name"]]);
    await vi.advanceTimersByTimeAsync(POLL_INTERVALS.active);
    await vi.advanceTimersByTimeAsync(POLL_INTERVALS.active);

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("waits for the save in progress before reading the spreadsheet again", async () => {
    let finishSave = () => {};
    const saving = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    const { fake, reload } = await setup({ whenIdle: () => saving });

    fake.editByTeammate("tags", [["id", "name"]]);
    await vi.advanceTimersByTimeAsync(POLL_INTERVALS.active);

    expect(fake.countCalls("getFile")).toBe(1);
    expect(reload).not.toHaveBeenCalled();

    finishSave();
    await vi.advanceTimersByTimeAsync(0);

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reads the spreadsheet again when forced while a check is in progress", async () => {
    const { engine, reload } = await setup();

    // Nothing changed: the check in progress doesn't read the spreadsheet
    const inProgress = engine.check();
    await engine.check({ force: true });
    await inProgress;

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("makes no call at all while the tab is hidden", async () => {
    const { fake } = await setup();

    setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(POLL_INTERVALS.away * 3);

    expect(fake.calls).toEqual([]);
  });

  it("checks right away when the tab becomes visible again", async () => {
    const { fake, reload } = await setup();
    setVisibility("hidden");
    fake.editByTeammate("tags", [["id", "name"]]);

    setVisibility("visible");
    await vi.advanceTimersByTimeAsync(0);

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("polls less often while the user is idle, and again at once when they come back", async () => {
    const { fake } = await setup();

    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const callsWhileIdle = fake.countCalls("getFile");
    await vi.advanceTimersByTimeAsync(POLL_INTERVALS.idle);
    expect(fake.countCalls("getFile")).toBe(callsWhileIdle + 1);

    window.dispatchEvent(new Event("pointerdown"));
    await vi.advanceTimersByTimeAsync(POLL_INTERVALS.active);
    expect(fake.countCalls("getFile")).toBe(callsWhileIdle + 2);
  });

  it("doesn't read back its own saves", async () => {
    const { fake, reload, engine } = await setup();

    await fake.client.batchUpdateValues("spreadsheet-1", [
      { range: "'tags'!A1", values: [["id"]] },
    ]);
    engine.markFlushed();
    await engine.check();
    await vi.advanceTimersByTimeAsync(POLL_INTERVALS.active);

    expect(reload).not.toHaveBeenCalled();
  });

  it("reads the spreadsheet again when a teammate saved after our own save", async () => {
    const { fake, reload, engine } = await setup();

    await fake.client.batchUpdateValues("spreadsheet-1", [
      { range: "'tags'!A1", values: [["id"]] },
    ]);
    engine.markFlushed();
    fake.editByTeammate("tags", [["id", "name"]]);
    await engine.check();

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reads the changes saved by another tab of the same CRM", async () => {
    const { reload } = await setup();
    const otherTab = await setup();

    otherTab.engine.markFlushed();
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVALS.active);
      expect(reload).toHaveBeenCalled();
    });
  });
});
