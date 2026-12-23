import { localStorageStore } from "ra-core";
import { useMemo } from "react";
import { CRM } from "@/components/atomic-crm/root/CRM";
import {
  CACHE_KEY_PREFIX,
  type GoogleProfile,
  type GoogleSession,
} from "@/components/atomic-crm/providers/googleSheets/googleSession";
import type { OpenedCrm } from "@/components/atomic-crm/providers/googleSheets/openCrm";
import { SheetsCrmContext } from "./SheetsCrmContext";
import { SheetsLayout } from "./SheetsLayout";

/**
 * An opened CRM spreadsheet. Mount it with a key per spreadsheet, so nothing
 * leaks between CRMs.
 */
export const SheetsCrm = ({
  crm,
  session,
  profile,
}: {
  crm: OpenedCrm;
  session: GoogleSession;
  /** The Google account the CRM is open with */
  profile: GoogleProfile;
}) => {
  const store = useMemo(
    () => localStorageStore(undefined, `CRM-sheets-${crm.spreadsheetId}`),
    [crm.spreadsheetId],
  );

  return (
    <SheetsCrmContext.Provider value={{ crm, session, profile }}>
      <CRM
        dataProvider={crm.dataProvider}
        authProvider={crm.authProvider}
        layout={SheetsLayout}
        store={store}
        persistKey={`${CACHE_KEY_PREFIX}${crm.spreadsheetId}`}
      />
    </SheetsCrmContext.Provider>
  );
};
