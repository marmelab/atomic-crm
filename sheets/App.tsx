import { I18nContextProvider } from "ra-core";
import { consumeInvitation } from "@/components/atomic-crm/providers/googleSheets/clientConfig";
import { i18nProvider } from "@/components/atomic-crm/providers/commons/i18nProvider";
import { SheetsGate } from "./SheetsGate";

// Before rendering: saves the invitation link parameters and cleans the URL
consumeInvitation();

// The gate screens render before the CRM: they need their own i18n context.
// Same provider instance as the CRM, so a locale chosen in it carries over.
const App = () => (
  <I18nContextProvider value={i18nProvider}>
    <SheetsGate />
  </I18nContextProvider>
);

export default App;
