import type { AuthProvider } from "ra-core";
import { Route } from "react-router";
import { ForgotPasswordPage } from "@/components/supabase/forgot-password-page";
import { SetPasswordPage } from "@/components/supabase/set-password-page";
import { OAuthConsentPage } from "@/components/supabase/oauth-consent-page";

import { ConfirmationRequired } from "../login/ConfirmationRequired";
import { SignupPage } from "../login/SignupPage";
import { StartPage } from "../login/StartPage.tsx";
import {
  getAuthProvider as defaultAuthProviderBuilder,
  getDataProvider as defaultDataProviderBuilder,
} from "../providers/supabase";
import type { CrmDataProvider } from "../providers/types";
import { CRMBase, type CRMBaseProps } from "./CRMBase";

export type CRMProps = Omit<
  CRMBaseProps,
  "dataProvider" | "authProvider" | "loginPage" | "authRoutes"
> & {
  dataProvider?: CrmDataProvider;
  authProvider?: AuthProvider;
};

const authRoutes = (
  <>
    <Route path={SignupPage.path} element={<SignupPage />} />
    <Route
      path={ConfirmationRequired.path}
      element={<ConfirmationRequired />}
    />
    <Route path={SetPasswordPage.path} element={<SetPasswordPage />} />
    <Route path={ForgotPasswordPage.path} element={<ForgotPasswordPage />} />
    <Route path={OAuthConsentPage.path} element={<OAuthConsentPage />} />
  </>
);

/**
 * CRM Component
 *
 * This component sets up and renders the main CRM application using `ra-core`, with Supabase
 * as the default backend. It provides default configurations and themes but allows for
 * customization through props. The component seeds the store with any custom prop values
 * for backwards compatibility.
 *
 * @param {LabeledValue[]} companySectors - The list of company sectors used in the application.
 * @param {string} currency - The ISO 4217 currency code used to format monetary values (e.g. "USD", "EUR", "GBP").
 * @param {RaThemeOptions} darkTheme - The theme to use when the application is in dark mode.
 * @param {LabeledValue[]} dealCategories - The categories of deals used in the application.
 * @param {string[]} dealPipelineStatuses - The statuses of deals in the pipeline used in the application.
 * @param {DealStage[]} dealStages - The stages of deals used in the application.
 * @param {RaThemeOptions} lightTheme - The theme to use when the application is in light mode.
 * @param {string} darkModeLogo - Logo shown in dark mode and on the auth pages. Must be an imported asset, an absolute URL, or a data URI — never a route-relative path like "./logos/x.svg", which breaks on nested routes such as /oauth/consent (issue #291).
 * @param {string} lightModeLogo - Logo shown in light mode. Same rule as darkModeLogo: imported asset, absolute URL, or data URI only.
 * @param {NoteStatus[]} noteStatuses - The statuses of notes used in the application.
 * @param {LabeledValue[]} taskTypes - The types of tasks used in the application.
 * @param {string} title - The title of the CRM application.
 *
 * @returns {JSX.Element} The rendered CRM application.
 *
 * @example
 * // Basic usage of the CRM component
 * import { CRM } from '@/components/atomic-crm/dashboard/CRM';
 *
 * const App = () => (
 *     <CRM
 *         darkModeLogo="https://example.com/logo-dark.svg"
 *         lightModeLogo="https://example.com/logo-light.svg"
 *         title="My Custom CRM"
 *         lightTheme={{
 *             ...defaultTheme,
 *             palette: {
 *                 primary: { main: '#0000ff' },
 *             },
 *         }}
 *     />
 * );
 *
 * export default App;
 */
export const CRM = ({
  dataProvider = defaultDataProviderBuilder(),
  authProvider = defaultAuthProviderBuilder(),
  ...props
}: CRMProps) => (
  <CRMBase
    dataProvider={dataProvider}
    authProvider={authProvider}
    loginPage={StartPage}
    authRoutes={authRoutes}
    {...props}
  />
);
