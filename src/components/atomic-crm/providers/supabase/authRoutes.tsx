import { Route } from "react-router";
import { ForgotPasswordPage } from "@/components/supabase/forgot-password-page";
import { SetPasswordPage } from "@/components/supabase/set-password-page";
import { OAuthConsentPage } from "@/components/supabase/oauth-consent-page";

import { ConfirmationRequired } from "../../login/ConfirmationRequired";
import { SignupPage } from "../../login/SignupPage";

/** The auth pages of the Supabase backend, for the `authRoutes` prop of `<CRM>` */
export const authRoutes = (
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
