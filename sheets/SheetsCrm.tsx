import { localStorageStore } from "ra-core";
import { Share2 } from "lucide-react";
import { useMemo, useState } from "react";
import { CRMBase } from "@/components/atomic-crm/root/CRMBase";
import type { GoogleClientConfig } from "@/components/atomic-crm/providers/googleSheets/clientConfig";
import {
  CACHE_KEY_PREFIX,
  type GoogleProfile,
  type GoogleSession,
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
}: {
  crm: OpenedCrm;
  session: GoogleSession;
  client: GoogleClientConfig;
  /** The Google account the CRM is open with */
  profile: GoogleProfile;
}) => {
  const [sharing, setSharing] = useState(false);
  const store = useMemo(
    () => localStorageStore(undefined, `CRM-sheets-${crm.spreadsheetId}`),
    [crm.spreadsheetId],
  );

  return (
    <SheetsCrmContext.Provider value={{ crm, session, profile }}>
      <CRMBase
        dataProvider={crm.dataProvider}
        authProvider={crm.authProvider}
        layout={SheetsLayout}
        store={store}
        persistKey={`${CACHE_KEY_PREFIX}${crm.spreadsheetId}`}
        userMenuItems={[
          {
            label: "crm.google_sheets.share.title",
            icon: <Share2 />,
            onClick: () => setSharing(true),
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
