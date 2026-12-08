import { I18nContextProvider } from "ra-core";
import { render } from "vitest-browser-react";

import type { GoogleClientConfig } from "@/components/atomic-crm/providers/googleSheets/clientConfig";
import type { OpenedCrm } from "@/components/atomic-crm/providers/googleSheets/openCrm";
import { testI18nProvider } from "@/components/atomic-crm/providers/commons/i18nProvider";
import { ShareDialog } from "./ShareDialog";

const client: GoogleClientConfig = {
  clientId: "1-test.apps.googleusercontent.com",
  apiKey: "AIzaTest",
  projectNumber: "1",
  source: "default",
};

const crm = {
  spreadsheetId: "acme-sheet",
  folderLink: "https://drive.google.com/drive/folders/acme-folder",
  spreadsheetLink: "https://docs.google.com/spreadsheets/d/acme-sheet",
} as OpenedCrm;

const renderDialog = () =>
  render(
    <I18nContextProvider value={testI18nProvider}>
      <ShareDialog open onOpenChange={() => {}} crm={crm} client={client} />
    </I18nContextProvider>,
  );

const invitationLink = `${window.location.origin}${window.location.pathname}?sheet=acme-sheet`;

describe("ShareDialog", () => {
  it("gives the Drive folder to share, and the invitation link to send", async () => {
    const screen = await renderDialog();

    await expect
      .element(screen.getByRole("link", { name: "Open the folder" }))
      .toHaveAttribute("href", crm.folderLink);
    await expect
      .element(screen.getByRole("textbox", { name: "Invitation link" }))
      .toHaveValue(invitationLink);
  });

  it("copies the invitation link", async () => {
    const writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue();
    const screen = await renderDialog();

    await screen.getByRole("button", { name: "Copy" }).click();

    expect(writeText).toHaveBeenCalledWith(invitationLink);
    await expect
      .element(screen.getByRole("button", { name: "Copied!" }))
      .toBeVisible();
  });
});
