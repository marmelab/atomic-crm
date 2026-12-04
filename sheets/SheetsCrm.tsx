import { localStorageStore, useTranslate } from "ra-core";
import { ArrowLeftRight, Share2 } from "lucide-react";
import { useMemo, useState } from "react";
import { CRMBase } from "@/components/atomic-crm/root/CRMBase";
import type { GoogleClientConfig } from "@/components/atomic-crm/providers/googleSheets/clientConfig";
import type {
  GoogleProfile,
  GoogleSession,
} from "@/components/atomic-crm/providers/googleSheets/googleSession";
import type { OpenedCrm } from "@/components/atomic-crm/providers/googleSheets/openCrm";
import { SheetsCrmContext } from "./SheetsCrmContext";
import { SheetsLayout } from "./SheetsLayout";
import { ShareDialog } from "./ShareDialog";

/**
 * An opened CRM spreadsheet, with the user menu actions of the Google Sheets
 * edition. Mount it with a key per spreadsheet, so nothing leaks between CRMs.
 */
export const SheetsCrm = ({
  crm,
  session,
  client,
  profile,
  onSwitch,
}: {
  crm: OpenedCrm;
  session: GoogleSession;
  client: GoogleClientConfig;
  /** The Google account the CRM is open with */
  profile: GoogleProfile;
  /** Goes back to the CRM chooser */
  onSwitch: () => void;
}) => {
  const translate = useTranslate();
  const [sharing, setSharing] = useState(false);
  const store = useMemo(
    () => localStorageStore(undefined, `CRM-sheets-${crm.spreadsheetId}`),
    [crm.spreadsheetId],
  );

  const switchCrm = async () => {
    const confirmDiscard = () =>
      window.confirm(
        translate("crm.google_sheets.switch_with_unsaved_changes"),
      );
    if (await crm.queue.saveBeforeLeaving(confirmDiscard)) onSwitch();
  };

  return (
    <SheetsCrmContext.Provider value={{ crm, session, profile }}>
      <CRMBase
        dataProvider={crm.dataProvider}
        authProvider={crm.authProvider}
        layout={SheetsLayout}
        store={store}
        persistKey={`atomic-crm-sheets.cache.${crm.spreadsheetId}`}
        userMenuItems={[
          {
            label: "crm.google_sheets.share.title",
            icon: <Share2 />,
            onClick: () => setSharing(true),
          },
          {
            label: "crm.google_sheets.switch_crm",
            icon: <ArrowLeftRight />,
            onClick: () => void switchCrm(),
          },
        ]}
      />
      <ShareDialog
        open={sharing}
        onOpenChange={setSharing}
        crm={crm}
        client={client}
      />
    </SheetsCrmContext.Provider>
  );
};
