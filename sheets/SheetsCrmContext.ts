import { createContext } from "react";
import type { GoogleSession } from "@/components/atomic-crm/providers/googleSheets/googleSession";
import type { OpenedCrm } from "@/components/atomic-crm/providers/googleSheets/openCrm";

/** The opened CRM and the Google session, for the banners of SheetsLayout */
export const SheetsCrmContext = createContext<{
  crm: OpenedCrm;
  session: GoogleSession;
  email: string;
} | null>(null);
