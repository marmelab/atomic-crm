import { consumeInvitation } from "@/components/atomic-crm/providers/googleSheets/clientConfig";
import { SheetsGate } from "./SheetsGate";

// Before rendering: saves the invitation link parameters and cleans the URL
consumeInvitation();

const App = () => <SheetsGate />;

export default App;
