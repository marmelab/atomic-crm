import { StartPage } from "@/components/atomic-crm/login/StartPage";
import { CRM } from "@/components/atomic-crm/root/CRM";
import {
  authProvider,
  dataProvider,
} from "@/components/atomic-crm/providers/fakerest";
import { memoryStore } from "ra-core";

const App = () => (
  <CRM
    dataProvider={dataProvider}
    authProvider={authProvider}
    loginPage={StartPage}
    store={memoryStore()}
  />
);

export default App;
