import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nContextProvider } from "ra-core";
import { render } from "vitest-browser-react";

import type { GoogleSessionState } from "@/components/atomic-crm/providers/googleSheets/googleSession";
import type { WriteQueueStatus } from "@/components/atomic-crm/providers/googleSheets/writeQueue";
import { testI18nProvider } from "@/components/atomic-crm/providers/commons/i18nProvider";
import { ANN } from "@/test/fakeGoogleIdentityServices";
import { SheetsCrmContext } from "./SheetsCrmContext";
import { SyncStatus } from "./SheetsLayout";

/** A value the banners subscribe to, that the test changes */
const createObservable = <T,>(initial: T) => {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: T) => {
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

/**
 * Stands for the write queue, the access rights and the Google session, with
 * the states the banners show. Saving again saves everything.
 */
const setup = async ({
  queueStatus = "saved",
  canEdit = true,
  sessionStatus = "signed-in",
  hasPending = false,
}: {
  queueStatus?: WriteQueueStatus;
  canEdit?: boolean;
  sessionStatus?: GoogleSessionState["status"];
  hasPending?: boolean;
} = {}) => {
  const queue = createObservable(queueStatus);
  const access = createObservable(canEdit);
  const session = createObservable<GoogleSessionState>({
    status: sessionStatus,
  });
  const crm = {
    queue: {
      subscribe: queue.subscribe,
      getStatus: queue.get,
      getError: () => "Tab deals not found",
      hasPending: () => hasPending,
      resume: vi.fn(async () => queue.set("saved")),
    },
    subscribe: access.subscribe,
    canEdit: access.get,
  };
  const googleSession = {
    subscribe: session.subscribe,
    getState: session.get,
    signIn: vi.fn(async () => session.set({ status: "signed-in" })),
  };
  const screen = await render(
    <I18nContextProvider value={testI18nProvider}>
      <QueryClientProvider client={new QueryClient()}>
        <SheetsCrmContext.Provider
          value={
            {
              crm,
              session: googleSession,
              profile: ANN,
            } as unknown as React.ContextType<typeof SheetsCrmContext>
          }
        >
          <SyncStatus />
        </SheetsCrmContext.Provider>
      </QueryClientProvider>
    </I18nContextProvider>,
  );
  return { screen, crm, googleSession };
};

describe("SyncStatus", () => {
  it.each([
    [
      { sessionStatus: "expiring" as const },
      "Your Google session expires in a few minutes.",
    ],
    [{ canEdit: false }, "View only: you can browse this CRM"],
    [
      { queueStatus: "retrying" as const },
      "Some changes are not saved yet. Retrying…",
    ],
    [
      { queueStatus: "permission-denied" as const },
      "you no longer have edit access to the spreadsheet",
    ],
  ])("tells the user when %o", async (state, message) => {
    const { screen } = await setup(state);

    await expect
      .element(screen.getByText(message, { exact: false }))
      .toBeVisible();
  });

  it("saves the changes kept while the session was expired once the user signs in again", async () => {
    const { screen, crm, googleSession } = await setup({
      sessionStatus: "expired",
      queueStatus: "auth-needed",
    });
    await expect
      .element(
        screen.getByText("Your Google session expired", { exact: false }),
      )
      .toBeVisible();

    await screen.getByRole("button", { name: "Stay signed in" }).click();

    // With the same Google account, so that the changes stay theirs
    expect(googleSession.signIn).toHaveBeenCalledWith({ account: ANN });
    await vi.waitFor(() => expect(crm.queue.resume).toHaveBeenCalled());
    await expect
      .element(screen.getByText("Your Google session", { exact: false }))
      .not.toBeInTheDocument();
  });

  it("shows why changes could not be saved, and saves them again on demand", async () => {
    const { screen, crm } = await setup({ queueStatus: "error" });
    await expect
      .element(
        screen.getByText(
          "Some changes could not be saved: Tab deals not found",
        ),
      )
      .toBeVisible();

    await screen.getByRole("button", { name: "Retry" }).click();

    expect(crm.queue.resume).toHaveBeenCalled();
    await expect
      .element(screen.getByText("Some changes could not be saved"))
      .not.toBeInTheDocument();
  });

  it.each([
    [true, true],
    [false, false],
  ])(
    "asks before closing the tab when changes are not saved yet: %s",
    async (hasPending, asks) => {
      await setup({ hasPending });

      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(asks);
    },
  );
});
