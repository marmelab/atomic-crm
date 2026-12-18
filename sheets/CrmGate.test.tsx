import { I18nContextProvider } from "ra-core";
import { render } from "vitest-browser-react";

import type { GoogleClientConfig } from "@/components/atomic-crm/providers/googleSheets/clientConfig";
import {
  consumeInvitation,
  getInvitedSpreadsheetId,
} from "@/components/atomic-crm/providers/googleSheets/clientConfig";
import type { GoogleSession } from "@/components/atomic-crm/providers/googleSheets/googleSession";
import {
  getLastSpreadsheet,
  setLastSpreadsheet,
} from "@/components/atomic-crm/providers/googleSheets/lastSpreadsheet";
import {
  openCrm,
  type OpenedCrm,
} from "@/components/atomic-crm/providers/googleSheets/openCrm";
import { GoogleApiError } from "@/components/atomic-crm/providers/googleSheets/sheetsClient";
import {
  IndirectAccessCrmError,
  NotACrmSpreadsheetError,
  ViewOnlyCrmError,
} from "@/components/atomic-crm/providers/googleSheets/spreadsheet";
import { testI18nProvider } from "@/components/atomic-crm/providers/commons/i18nProvider";
import {
  ANN,
  stubGoogleIdentityServices,
} from "@/test/fakeGoogleIdentityServices";
import { CrmGate } from "./CrmGate";

vi.mock("@/components/atomic-crm/providers/googleSheets/openCrm", () => ({
  openCrm: vi.fn(),
}));
// Stands for the whole CRM app
vi.mock("./SheetsCrm", () => ({
  SheetsCrm: ({ crm }: { crm: OpenedCrm }) => <p>CRM {crm.spreadsheetId}</p>,
}));

const client: GoogleClientConfig = {
  clientId: "1-test.apps.googleusercontent.com",
  apiKey: "AIzaTest",
  projectNumber: "1",
  source: "default",
};

const session = {
  getToken: () => "token-1",
  signOut: () => {},
} as unknown as GoogleSession;

/** The CRM the user opened last */
const rememberCrm = (id: string) =>
  setLastSpreadsheet(client.clientId, ANN.sub, { id, name: "Acme CRM" });

const renderGate = () =>
  render(
    <I18nContextProvider value={testI18nProvider}>
      <CrmGate session={session} client={client} onCrmChange={() => {}} />
    </I18nContextProvider>,
  );

describe("CrmGate", () => {
  beforeEach(() => {
    stubGoogleIdentityServices();
    // Only the calls of the current test
    vi.mocked(openCrm).mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens the CRM of an invitation link, and reopens it at the next visit", async () => {
    rememberCrm("acme-sheet");
    window.history.replaceState(null, "", "?sheet=shared-sheet");
    consumeInvitation();
    vi.mocked(openCrm).mockResolvedValue({
      spreadsheetId: "shared-sheet",
      dispose: () => {},
    } as unknown as OpenedCrm);

    const screen = await renderGate();

    await expect.element(screen.getByText("CRM shared-sheet")).toBeVisible();
    expect(getInvitedSpreadsheetId()).toBeNull();
    expect(getLastSpreadsheet(client.clientId, ANN.sub)?.id).toBe(
      "shared-sheet",
    );
  });

  it("keeps the last CRM when it can't be reached, and lets the user try again", async () => {
    rememberCrm("acme-sheet");
    vi.mocked(openCrm).mockRejectedValue(
      new GoogleApiError("Failed to fetch", 0),
    );

    const screen = await renderGate();
    await expect.element(screen.getByText("Failed to fetch")).toBeVisible();
    expect(getLastSpreadsheet(client.clientId, ANN.sub)?.id).toBe("acme-sheet");
    vi.mocked(openCrm).mockResolvedValue({
      spreadsheetId: "acme-sheet",
      dispose: () => {},
    } as unknown as OpenedCrm);
    await screen.getByRole("button", { name: "Retry" }).click();

    await expect.element(screen.getByText("CRM acme-sheet")).toBeVisible();
  });

  it("closes a CRM that finishes opening after the user left", async () => {
    rememberCrm("acme-sheet");
    let finishOpening!: (crm: OpenedCrm) => void;
    vi.mocked(openCrm).mockReturnValue(
      new Promise((resolve) => {
        finishOpening = resolve;
      }),
    );
    // Stops polling the spreadsheet
    const dispose = vi.fn();

    const screen = await renderGate();
    await vi.waitFor(() => expect(openCrm).toHaveBeenCalled());
    await screen.unmount();
    finishOpening({
      spreadsheetId: "acme-sheet",
      dispose,
    } as unknown as OpenedCrm);

    await vi.waitFor(() => expect(dispose).toHaveBeenCalled());
  });

  it("lets the user open the CRM of an invitation link with the Picker when they can't open it yet", async () => {
    window.history.replaceState(null, "", "?sheet=shared-sheet");
    consumeInvitation();
    // With the drive.file scope, a CRM someone else created must be picked once
    vi.mocked(openCrm).mockRejectedValue(new GoogleApiError("Not found", 404));

    const screen = await renderGate();

    await expect
      .element(screen.getByRole("button", { name: "Open the shared CRM" }))
      .toBeVisible();
    expect(screen.getByRole("button", { name: "Create" }).query()).toBeNull();
    expect(
      screen.getByRole("button", { name: "Open an existing CRM" }).query(),
    ).toBeNull();
    await expect
      .element(screen.getByText("This CRM can't be opened", { exact: false }))
      .not.toBeInTheDocument();
  });

  it("lets the user drop an invitation whose CRM they can't open, to choose another one", async () => {
    window.history.replaceState(null, "", "?sheet=gone-sheet");
    consumeInvitation();
    vi.mocked(openCrm).mockRejectedValue(new GoogleApiError("Not found", 404));
    const screen = await renderGate();

    await screen.getByRole("button", { name: "Choose another CRM" }).click();

    await expect
      .element(screen.getByRole("button", { name: "Open an existing CRM" }))
      .toBeVisible();
    expect(getInvitedSpreadsheetId()).toBeNull();
  });

  it("drops an invitation link to a spreadsheet that isn't a CRM, so the next visit reopens the last CRM", async () => {
    rememberCrm("acme-sheet");
    window.history.replaceState(null, "", "?sheet=budget-sheet");
    consumeInvitation();
    vi.mocked(openCrm).mockRejectedValue(new NotACrmSpreadsheetError());

    const screen = await renderGate();
    await expect
      .element(
        screen.getByText("This spreadsheet is not an Atomic CRM", {
          exact: false,
        }),
      )
      .toBeVisible();
    await screen.unmount();
    await renderGate();

    await vi.waitFor(() =>
      expect(openCrm).toHaveBeenLastCalledWith(
        expect.objectContaining({ spreadsheetId: "acme-sheet" }),
      ),
    );
  });

  it("goes back to the CRM chooser when the last CRM can't be opened, and says why", async () => {
    rememberCrm("deleted-sheet");
    vi.mocked(openCrm).mockRejectedValue(new GoogleApiError("Not found", 404));

    const screen = await renderGate();

    await expect
      .element(screen.getByRole("heading", { name: "Choose your CRM" }))
      .toBeVisible();
    await expect
      .element(screen.getByText("This CRM can't be opened", { exact: false }))
      .toBeVisible();
  });

  it("explains that the picked spreadsheet is not a CRM", async () => {
    rememberCrm("budget-sheet");
    vi.mocked(openCrm).mockRejectedValue(new NotACrmSpreadsheetError());

    const screen = await renderGate();

    await expect
      .element(
        screen.getByText("This spreadsheet is not an Atomic CRM", {
          exact: false,
        }),
      )
      .toBeVisible();
  });

  it("asks a user who can only view the CRM for edit access, and lets them retry once they have it", async () => {
    rememberCrm("acme-sheet");
    vi.mocked(openCrm).mockRejectedValue(new ViewOnlyCrmError());

    const screen = await renderGate();
    await expect
      .element(
        screen.getByText("Atomic CRM needs edit access", { exact: false }),
      )
      .toBeVisible();
    vi.mocked(openCrm).mockResolvedValue({
      spreadsheetId: "acme-sheet",
      dispose: () => {},
    } as unknown as OpenedCrm);
    await screen.getByRole("button", { name: "Retry" }).click();

    await expect.element(screen.getByText("CRM acme-sheet")).toBeVisible();
  });

  it("asks a user with access through a group or a link to be shared with by email", async () => {
    rememberCrm("acme-sheet");
    vi.mocked(openCrm).mockRejectedValue(new IndirectAccessCrmError());

    const screen = await renderGate();

    await expect
      .element(screen.getByText("through a group or a link", { exact: false }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Retry" }))
      .toBeVisible();
  });

  it("lets the user choose their CRM at the next sign-in after signing out, the last one first", async () => {
    rememberCrm("acme-sheet");
    // Stays open: the sign-out comes from the CRM's user menu
    vi.mocked(openCrm).mockReturnValue(new Promise(() => {}));
    const first = await renderGate();
    await vi.waitFor(() => expect(openCrm).toHaveBeenCalledTimes(1));
    vi.mocked(openCrm).mock.lastCall![0].signOut();
    await first.unmount();

    const screen = await renderGate();
    await screen.getByRole("button", { name: "Open Acme CRM" }).click();

    await vi.waitFor(() =>
      expect(openCrm).toHaveBeenLastCalledWith(
        expect.objectContaining({ spreadsheetId: "acme-sheet" }),
      ),
    );
    expect(openCrm).toHaveBeenCalledTimes(2);
  });
});
