import type { AuthProvider, Identifier } from "ra-core";

import type { Sale } from "../../types";
import { canAccess } from "../commons/canAccess";
import type { CrmDataProvider } from "../types";
import type { GoogleProfile } from "./googleSession";

const READ_ACTIONS = ["list", "show", "export"];

/**
 * Auth provider of the Google Sheets edition. Signing in happens before the CRM
 * renders (see SheetsGate), so checkAuth always passes. Drive sharing is the only
 * access control: the team is the editors of the spreadsheet, its owner is the
 * administrator (see team.ts), and a user who can only view the spreadsheet gets
 * a read-only CRM. The team changes in Google Drive, never in the CRM.
 */
export const createSheetsAuthProvider = ({
  dataProvider,
  profile,
  saleId,
  canEdit,
  signOut,
}: {
  dataProvider: CrmDataProvider;
  profile: GoogleProfile;
  /** Undefined for a user who is not a team member, e.g. a viewer */
  saleId: Identifier | undefined;
  canEdit: () => boolean;
  /** Resolves to false when the user chose to stay, to keep unsaved changes */
  signOut: () => Promise<boolean>;
}): AuthProvider => {
  const getSale = async () =>
    saleId === undefined
      ? undefined
      : (await dataProvider.getOne<Sale>("sales", { id: saleId })).data;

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
        id: sale?.id ?? profile.sub,
        fullName: sale ? `${sale.first_name} ${sale.last_name}` : profile.name,
        avatar: sale?.avatar?.src ?? profile.picture,
      };
    },
    canAccess: async ({ action, resource, record }) => {
      if (
        (!canEdit() || resource === "sales") &&
        !READ_ACTIONS.includes(action)
      ) {
        return false;
      }
      const sale = await getSale();
      return canAccess(sale?.administrator ? "admin" : "user", {
        action,
        resource,
        record,
      });
    },
  };
};
