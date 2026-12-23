import { StartPage } from "@/components/atomic-crm/login/StartPage";
import {
  authRoutes,
  getAuthProvider,
  getDataProvider,
} from "@/components/atomic-crm/providers/supabase";
import { CRM } from "@/components/atomic-crm/root/CRM";

const dataProvider = getDataProvider();
const authProvider = getAuthProvider();

/**
 * Application entry point
 *
 * Renders the CRM on top of the Supabase backend: its data and auth providers,
 * its login page and its auth pages (sign-up, password reset, OAuth consent).
 *
 * Customize Atomic CRM by passing props to the CRM component:
 *  - companySectors
 *  - darkTheme
 *  - dealCategories
 *  - dealPipelineStatuses
 *  - dealStages
 *  - lightTheme
 *  - darkModeLogo / lightModeLogo
 *  - noteStatuses
 *  - taskTypes
 *  - title
 * ... as well as all the props accepted by shadcn-admin-kit's <Admin> component.
 *
 * Logos must be an imported asset, an absolute URL, or a data URI — never a
 * route-relative path like "./img/logo.png", which breaks on nested routes.
 *
 * @example
 * import logoDark from "./logo-dark.svg";
 * import logoLight from "./logo-light.svg";
 *
 * const App = () => (
 *    <CRM
 *       dataProvider={dataProvider}
 *       authProvider={authProvider}
 *       loginPage={StartPage}
 *       authRoutes={authRoutes}
 *       darkModeLogo={logoDark}
 *       lightModeLogo={logoLight}
 *       title="Acme CRM"
 *    />
 * );
 */
const App = () => (
  <CRM
    dataProvider={dataProvider}
    authProvider={authProvider}
    loginPage={StartPage}
    authRoutes={authRoutes}
  />
);

export default App;
