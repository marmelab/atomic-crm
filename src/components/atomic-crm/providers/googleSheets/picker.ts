import { i18nProvider } from "../commons/i18nProvider";
import type { GoogleClientConfig } from "./clientConfig";
import { loadScript } from "./googleSession";

const loadPicker = async () => {
  if (typeof google !== "undefined" && google.picker) return;
  await loadScript("https://apis.google.com/js/api.js");
  await new Promise<void>((resolve, reject) =>
    gapi.load("picker", {
      callback: resolve,
      onerror: () =>
        reject(
          new Error(
            i18nProvider.translate("crm.google_sheets.errors.picker_load"),
          ),
        ),
    }),
  );
};

/**
 * Opens the Google Picker on the user's spreadsheets. Picking a file is what
 * grants this app access to it (drive.file scope): a teammate must pick a shared
 * CRM once. Resolves with undefined when the user cancels.
 *
 * @param fileId pre-selects a spreadsheet, e.g. the one of an invitation link
 */
export const pickSpreadsheet = async ({
  accessToken,
  client,
  title,
  fileId,
}: {
  accessToken: string;
  client: GoogleClientConfig;
  title: string;
  fileId?: string | null;
}): Promise<google.picker.PickedDocument | undefined> => {
  await loadPicker();
  return new Promise((resolve) => {
    const view = new google.picker.DocsView(
      google.picker.ViewId.SPREADSHEETS,
    ).setMode(google.picker.DocsViewMode.LIST);
    if (fileId) view.setFileIds(fileId);
    const picker = new google.picker.PickerBuilder()
      .addView(view)
      .setOAuthToken(accessToken)
      .setDeveloperKey(client.apiKey)
      .setAppId(client.projectNumber)
      .setTitle(title)
      .setCallback((data) => {
        if (data.action === google.picker.Action.PICKED) {
          resolve(data.docs?.[0]);
          picker.dispose();
        } else if (data.action === google.picker.Action.CANCEL) {
          resolve(undefined);
          picker.dispose();
        }
      })
      .build();
    picker.setVisible(true);
  });
};
