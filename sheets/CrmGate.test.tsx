import { I18nContextProvider } from "ra-core";
import { render } from "vitest-browser-react";

import type { GoogleClientConfig } from "@/components/atomic-crm/providers/googleSheets/clientConfig";
import { consumeInvitation } from "@/components/atomic-crm/providers/googleSheets/clientConfig";
import type { GoogleSession } from "@/components/atomic-crm/providers/googleSheets/googleSession";
import { getLastSpreadsheetId } from "@/components/atomic-crm/providers/googleSheets/lastSpreadsheet";
import { openCrm } from "@/components/atomic-crm/providers/googleSheets/openCrm";
import { GoogleApiError } from "@/components/atomic-crm/providers/googleSheets/sheetsClient";
import { NotACrmSpreadsheetError } from "@/components/atomic-crm/providers/googleSheets/spreadsheet";
import { testI18nProvider } from "@/components/atomic-crm/providers/commons/i18nProvider";
import { stubGoogleIdentityServices } from "@/test/fakeGoogleIdentityServices";
import { CrmGate } from "./CrmGate";

vi.mock("@/components/atomic-crm/providers/googleSheets/openCrm", () => ({
  openCrm: vi.fn(),
}));
vi.mock(
  "@/components/atomic-crm/providers/googleSheets/lastSpreadsheet",
  () => ({
    getLastSpreadsheetId: vi.fn(),
    setLastSpreadsheetId: vi.fn(),
    forgetLastSpreadsheetId: vi.fn(),
  }),
);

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

const renderGate = () =>
  render(
    <I18nContextProvider value={testI18nProvider}>
      <CrmGate session={session} client={client} onCrmChange={() => {}} />
    </I18nContextProvider>,
  );

describe("CrmGate", () => {
  beforeEach(() => {
    stubGoogleIdentityServices();
    vi.mocked(getLastSpreadsheetId).mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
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
    await expect
      .element(screen.getByText("This CRM can't be opened", { exact: false }))
      .not.toBeInTheDocument();
  });

  it("still lets the user open another CRM when the CRM of an invitation link isn't one", async () => {
    window.history.replaceState(null, "", "?sheet=budget-sheet");
    consumeInvitation();
    vi.mocked(openCrm).mockRejectedValue(new NotACrmSpreadsheetError());

    const screen = await renderGate();

    await expect
      .element(screen.getByRole("button", { name: "Open an existing CRM" }))
      .toBeVisible();
    await expect
      .element(
        screen.getByText("This spreadsheet is not an Atomic CRM", {
          exact: false,
        }),
      )
      .toBeVisible();
  });

  it("goes back to the CRM chooser when the last CRM can't be opened, and says why", async () => {
    vi.mocked(getLastSpreadsheetId).mockResolvedValue("deleted-sheet");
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
    vi.mocked(getLastSpreadsheetId).mockResolvedValue("budget-sheet");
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
});
