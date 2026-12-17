import type { AuthProvider, Identifier } from "ra-core";

import type { Sale } from "../../types";
import { canAccess } from "../commons/canAccess";
import type { CrmDataProvider } from "../types";
import type { GoogleProfile } from "./googleSession";

const READ_ACTIONS = ["list", "show", "export"];
// The team is the sharing of the CRM folder in Google Drive: the CRM adds,
// disables and enables teammates by sharing and unsharing it (see salesCreate
// and salesUpdate). The profiles are the Google accounts, which never change in
// the CRM.
// ponytail: unlike in the Supabase edition, members can't edit their profile.
// Let them edit their row of the sales tab if it matters (see the tech debt doc).
const ALLOWED_ACTIONS: Record<string, string[]> = {
  sales: [...READ_ACTIONS, "create", "edit"],
  profile: READ_ACTIONS,
};

/**
 * Auth provider of the Google Sheets edition. Signing in happens before the CRM
 * renders (see SheetsGate), so checkAuth always passes. Drive sharing is the only
 * access control: the team is the editors of the spreadsheet (a user who can
 * only view it can't open the CRM), and its owner is the administrator (see
 * team.ts). The administrator adds, disables and enables teammates from the
 * CRM.
 */
export const createSheetsAuthProvider = ({
  dataProvider,
  profile,
  saleId,
  signOut,
}: {
  dataProvider: CrmDataProvider;
  profile: GoogleProfile;
  /** The Drive permission id of the user, always in the team (see team.ts) */
  saleId: Identifier;
  /** Resolves to false when the user chose to stay, to keep unsaved changes */
  signOut: () => Promise<boolean>;
}): AuthProvider => {
  const getSale = async () =>
    (await dataProvider.getOne<Sale>("sales", { id: saleId })).data;

  return {
    login: async () => {},
    logout: async () => {
      if (!(await signOut())) {
        // The user stays: never settle, as react-admin resets its store and
        // clears its cache once logout resolves, even to false
        return new Promise<never>(() => {});
      }
      // The gate shows the sign-in screen: no redirection
      return false;
    },
    checkAuth: async () => {},
    // An expired Google token is handled by the session banner, never by logging out
    checkError: async () => {},
    getIdentity: async () => {
      const sale = await getSale();
      return {
        id: sale.id,
        fullName: `${sale.first_name} ${sale.last_name}`,
        avatar: sale.avatar?.src ?? profile.picture,
      };
    },
    canAccess: async ({ action, resource, record }) => {
      if (ALLOWED_ACTIONS[resource]?.includes(action) === false) return false;
      const sale = await getSale();
      return canAccess(sale.administrator ? "admin" : "user", {
        action,
        resource,
        record,
      });
    },
  };
};
