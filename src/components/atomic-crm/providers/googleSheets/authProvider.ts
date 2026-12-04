import type { AuthProvider, Identifier } from "ra-core";

import type { Sale } from "../../types";
import { canAccess } from "../commons/canAccess";
import type { CrmDataProvider } from "../types";
import type { GoogleProfile } from "./googleSession";

const READ_ACTIONS = ["list", "show", "export"];

/**
 * Finds the team member matching the Google account: by Google id, or by email
 * for a member an administrator added before their first sign-in. A Google user
 * opening a shared CRM for the first time joins the team as a regular user.
 * A user who can only view the spreadsheet is not added (they can't write).
 */
export const findOrCreateCurrentSale = async (
  dataProvider: CrmDataProvider,
  profile: GoogleProfile,
  canEdit: boolean,
): Promise<Sale | undefined> => {
  const { data: sales } = await dataProvider.getList<Sale>("sales", {
    pagination: { page: 1, perPage: 10_000 },
    sort: { field: "id", order: "ASC" },
    filter: {},
  });
  const email = profile.email.toLowerCase();
  const sale =
    sales.find((candidate) => candidate.user_id === profile.sub) ??
    sales.find((candidate) => candidate.email?.toLowerCase() === email);
  if (sale) {
    if (!sale.user_id && canEdit) {
      const { data } = await dataProvider.update<Sale>("sales", {
        id: sale.id,
        data: { user_id: profile.sub },
        previousData: sale,
      });
      return data;
    }
    return sale;
  }
  if (!canEdit) return undefined;
  const { data } = await dataProvider.create<Sale>("sales", {
    data: {
      first_name: profile.given_name ?? profile.name,
      last_name: profile.family_name ?? "",
      email: profile.email,
      administrator: false,
      user_id: profile.sub,
      avatar: profile.picture
        ? { src: profile.picture, title: profile.name }
        : undefined,
      disabled: false,
      secondary_emails: [],
    },
  });
  return data;
};

/**
 * Auth provider of the Google Sheets edition. Signing in happens before the CRM
 * renders (see SheetsGate), so checkAuth always passes. Drive sharing is the only
 * real access control: the administrator flag only adapts the UI, and a user who
 * can only view the spreadsheet gets a read-only CRM.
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
  /** Undefined for a viewer who is not a team member */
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
      if (!canEdit() && !READ_ACTIONS.includes(action)) return false;
      const sale = await getSale();
      return canAccess(sale?.administrator ? "admin" : "user", {
        action,
        resource,
        record,
      });
    },
  };
};
