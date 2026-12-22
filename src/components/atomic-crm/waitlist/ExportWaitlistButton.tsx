import { downloadCSV, useNotify } from "ra-core";
import jsonExport from "jsonexport/dist";
import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { WaitlistEntryRow } from "./useWaitlistEntries";
import {
  buildWaitlistExportRows,
  waitlistExportFilename,
} from "./waitlistCsvExport";

// "Export" for one programme's waitlist. The same jsonExport/downloadCSV
// pair ContactList.tsx uses, so there is one CSV mechanism in the app
// rather than two.
//
// It exports the rows the section is already showing — passed in, never
// re-queried — so it cannot widen to another programme's list. See
// waitlistCsvExport.ts for what that means and why email leads.
export const ExportWaitlistButton = ({
  entries,
  offerName,
}: {
  entries: readonly WaitlistEntryRow[];
  offerName: string;
}) => {
  const notify = useNotify();

  const handleExport = () => {
    const rows = buildWaitlistExportRows(entries);
    if (rows.length === 0) {
      notify("Nothing to export — this waitlist is empty.", {
        type: "info",
      });
      return;
    }
    jsonExport(rows, {}, (error: Error | null, csv: string) => {
      if (error) {
        // Never a silent failure: a download that does not arrive is
        // indistinguishable from one the browser swallowed.
        notify("Could not build the export file.", { type: "error" });
        return;
      }
      downloadCSV(csv, waitlistExportFilename(offerName));
    });
  };

  return (
    <Button variant="outline" size="sm" onClick={handleExport}>
      <Download className="h-4 w-4" />
      Export
    </Button>
  );
};
