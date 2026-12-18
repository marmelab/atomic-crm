import { I18nContextProvider } from "ra-core";
import { render } from "vitest-browser-react";

import type { GoogleClientConfig } from "@/components/atomic-crm/providers/googleSheets/clientConfig";
import {
  createGoogleSession,
  type GoogleSession,
} from "@/components/atomic-crm/providers/googleSheets/googleSession";
import type { OpenedCrm } from "@/components/atomic-crm/providers/googleSheets/openCrm";
import { testI18nProvider } from "@/components/atomic-crm/providers/commons/i18nProvider";
import { stubGoogleIdentityServices } from "@/test/fakeGoogleIdentityServices";
import { SessionGate } from "./SessionGate";

// Stands for the CRM gate: an open CRM (with unsaved changes or not), or the
// CRM chooser when none is open
const mockCrm = vi.hoisted(() => ({ open: false, hasPending: false }));
vi.mock("./CrmGate", async () => {
  const { useEffect } = await import("react");
  return {
    CrmGate: ({
      onCrmChange,
    }: {
      onCrmChange: (crm: OpenedCrm | undefined) => void;
    }) => {
      useEffect(() => {
        if (!mockCrm.open) return;
        onCrmChange({
          queue: { hasPending: () => mockCrm.hasPending },
        } as unknown as OpenedCrm);
        return () => onCrmChange(undefined);
      }, [onCrmChange]);
      return <p>{mockCrm.open ? "The CRM" : "The CRM chooser"}</p>;
    },
  };
});

const client: GoogleClientConfig = {
  clientId: "1-test.apps.googleusercontent.com",
  apiKey: "AIzaTest",
  projectNumber: "1",
  source: "default",
};

/** Lets the session change (expiry, message from another tab) reach the gate */
const waitForSession = () => new Promise((resolve) => setTimeout(resolve, 700));

describe("SessionGate", () => {
  let popup: ReturnType<typeof stubGoogleIdentityServices>;
  const otherTabs: GoogleSession[] = [];

  beforeEach(() => {
    sessionStorage.clear();
    popup = stubGoogleIdentityServices();
    Object.assign(mockCrm, { open: false, hasPending: false });
  });

  afterEach(() => {
    otherTabs.splice(0).forEach((tab) => tab.dispose());
    vi.unstubAllGlobals();
  });

  const signIn = async () => {
    const screen = await render(
      <I18nContextProvider value={testI18nProvider}>
        <SessionGate client={client} onChangeClient={() => {}} />
      </I18nContextProvider>,
    );
    await screen.getByRole("button", { name: "Sign in with Google" }).click();
    return screen;
  };

  const signOutInAnotherTab = async () => {
    const otherTab = await createGoogleSession(client);
    otherTabs.push(otherTab);
    otherTab.signOut();
  };

  it("asks to sign in again when the session expires while no CRM is open", async () => {
    popup.response = { access_token: "token-1", expires_in: 0.5, scope: "" };

    const screen = await signIn();

    await expect.element(screen.getByText("The CRM chooser")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Sign in with Google" }))
      .toBeVisible();
  });

  it("keeps the CRM open when the session expires, for its banner to renew it", async () => {
    mockCrm.open = true;
    popup.response = { access_token: "token-1", expires_in: 0.5, scope: "" };

    const screen = await signIn();
    await waitForSession();

    await expect.element(screen.getByText("The CRM")).toBeVisible();
  });

  it("shows the sign-in screen when another tab signs out", async () => {
    mockCrm.open = true;
    const screen = await signIn();
    await expect.element(screen.getByText("The CRM")).toBeVisible();

    await signOutInAnotherTab();

    await expect
      .element(screen.getByRole("button", { name: "Sign in with Google" }))
      .toBeVisible();
  });

  it("keeps a CRM with unsaved changes open when another tab signs out", async () => {
    Object.assign(mockCrm, { open: true, hasPending: true });
    const screen = await signIn();
    await expect.element(screen.getByText("The CRM")).toBeVisible();

    await signOutInAnotherTab();
    await waitForSession();

    await expect.element(screen.getByText("The CRM")).toBeVisible();
  });
});
