import {
  HttpError,
  type DataProvider,
  type Identifier,
  type RaRecord,
} from "ra-core";

import type { RAFile, Sale, SalesFormData } from "../../types";
import { i18nProvider } from "../commons/i18nProvider";
import {
  GoogleApiError,
  isPermissionError,
  type DrivePermission,
  type DriveUser,
  type SheetsClient,
} from "./sheetsClient";

const EDITOR_ROLES: DrivePermission["role"][] = [
  "owner",
  "organizer",
  "fileOrganizer",
  "writer",
];
const ADMINISTRATOR_ROLES: DrivePermission["role"][] = ["owner", "organizer"];

/** Without a Google account behind the address, Drive gives no name (see mergeTeam) */
export const toSale = (permission: DrivePermission): Sale => {
  const name = permission.displayName ?? "";
  const space = name.indexOf(" ");
  return {
    id: permission.id,
    user_id: permission.id,
    email: permission.emailAddress ?? "",
    first_name: space === -1 ? name : name.slice(0, space),
    last_name: space === -1 ? "" : name.slice(space + 1),
    // A stored avatar, so without the rawFile of an upload
    avatar: permission.photoLink
      ? ({
          src: permission.photoLink,
          title: name || permission.emailAddress,
        } as RAFile)
      : undefined,
    administrator: ADMINISTRATOR_ROLES.includes(permission.role),
    disabled: permission.deleted ?? false,
    secondary_emails: [],
  };
};

export interface TeamRead {
  members: Sale[];
  /** False when Drive refused the sharing list: members is then just the user */
  complete: boolean;
}

/**
 * The team of a CRM: the Google accounts its spreadsheet is shared with as
 * editors, by email, directly or through its folder. Their Drive permission id
 * is their sale id. The Drive owner (or the managers of a shared drive) are the
 * administrators. Access through a group, a domain or a link is refused (see
 * openCrm), as Drive doesn't tell who is behind them.
 */
export const readTeam = async (
  client: SheetsClient,
  spreadsheetId: string,
  me: DriveUser,
): Promise<TeamRead> => {
  try {
    const permissions = await client.listPermissions(spreadsheetId);
    const members = permissions
      .filter(
        (permission) =>
          permission.type === "user" && EDITOR_ROLES.includes(permission.role),
      )
      // The user's own Google profile names them: Drive may only show others
      // the start of their email (see mergeTeam)
      .map((permission) =>
        toSale(
          permission.id === me.permissionId
            ? {
                ...permission,
                displayName: me.displayName,
                photoLink: me.photoLink ?? permission.photoLink,
              }
            : permission,
        ),
      );
    return { members, complete: true };
  } catch (error) {
    if (!isPermissionError(error)) throw error;
    // ponytail: when only owners can share, Drive may refuse the sharing list
    // to editors: their access can't be checked, and they see the team as
    // saved in the sales tab.
    const user = toSale({
      id: me.permissionId,
      type: "user",
      role: "writer",
      emailAddress: me.emailAddress,
      displayName: me.displayName,
      photoLink: me.photoLink,
    });
    return { members: [user], complete: false };
  }
};

/**
 * The sales: the team, plus the former members saved in the sales tab, so that
 * their records keep their name. A former member lost their access: they are
 * disabled, like a disabled user of the Supabase edition.
 */
export const mergeTeam = (
  saved: Sale[],
  { members, complete }: TeamRead,
  userId: Identifier,
): Sale[] => {
  // The name saved in the tab wins: each member's own session saves their
  // Google name there (see the dataProvider), while Drive may only show others
  // the start of their email. Before they open the CRM, it is the name given
  // when adding them. Without one, Drive's name. The user's own profile always
  // names them, as their session is about to save it.
  const named = members.map((member) => {
    const previous = saved.find((sale) => sale.id === member.id);
    return previous?.first_name && member.id !== userId
      ? {
          ...member,
          first_name: previous.first_name,
          last_name: previous.last_name,
          avatar: previous.avatar ?? member.avatar,
        }
      : member;
  });
  const memberIds = new Set(members.map((member) => member.id));
  const formerMembers = saved
    .filter((sale) => !memberIds.has(sale.id))
    .map((sale) => ({
      ...sale,
      user_id: String(sale.id),
      administrator: false,
      // Unknown when Drive refused the sharing list
      disabled: complete,
      secondary_emails: [],
    }));
  return [...named, ...formerMembers].map(withNames);
};

/**
 * The user form requires both names, while a Google account may have a
 * one-word name, or none: the email stands in, so that the teammate can still
 * be disabled or enabled. Only shown: the sales tab keeps the real name.
 */
const withNames = (sale: Sale): Sale => ({
  ...sale,
  first_name: sale.first_name || sale.email.split("@")[0],
  last_name: sale.last_name || sale.email,
});

/**
 * The methods of the data provider that change the team: they share and
 * unshare the CRM folder in Google Drive, like the Supabase edition which
 * invites new users by email.
 */
export const createTeamSharing = ({
  client,
  getStore,
  mirror,
  getCrmFolderId,
  crmName,
  invitationLink,
}: {
  client: SheetsClient;
  /** The in-memory store, replaced on each read of the spreadsheet */
  getStore: () => DataProvider;
  /** Saves a record to the spreadsheet */
  mirror: (resource: string, record: RaRecord, previous?: RaRecord) => void;
  /** Fails when the folder holding the spreadsheet isn't the CRM folder */
  getCrmFolderId: () => Promise<string>;
  /** The name of the CRM and the link that opens it, sent to new teammates */
  crmName: string;
  invitationLink: string;
}) => {
  // Shares the CRM folder with a teammate as an editor: Google emails them the
  // invitation link
  const shareCrmFolder = async (email: string) =>
    client.createPermission(
      await getCrmFolderId(),
      email,
      i18nProvider.translate("crm.google_sheets.share.invitation_email", {
        name: crmName,
        link: invitationLink,
      }),
    );

  const findSale = async (id: Identifier) =>
    (
      await getStore().getList<Sale>("sales", {
        filter: { id },
        pagination: { page: 1, perPage: 1 },
        sort: { field: "id", order: "ASC" },
      })
    ).data[0] as Sale | undefined;

  return {
    // Adding a teammate shares the CRM folder with them as an editor, and
    // Google emails them the invitation link
    salesCreate: async ({
      email,
      first_name,
      last_name,
      administrator,
      disabled,
    }: SalesFormData): Promise<Sale> => {
      // The administrator is the Drive owner, the only one, and a teammate is
      // disabled by no longer sharing the folder with them
      if (administrator || disabled) {
        throw new HttpError(
          i18nProvider.translate("crm.google_sheets.errors.team_role_in_drive"),
          400,
        );
      }
      const permission = await shareCrmFolder(email);
      // Their Google name, as Drive gives it. Drive may only know an account
      // outside the user's contacts or domain by the start of its email: the
      // typed name then stands in, until they open the CRM and save their own.
      const driveName = permission.displayName?.toLowerCase();
      const sale =
        driveName && !email.toLowerCase().startsWith(driveName)
          ? toSale(permission)
          : { ...toSale(permission), first_name, last_name };
      // A former teammate keeps their id, and becomes active again
      const previous = await findSale(sale.id);
      if (previous) {
        await getStore().update("sales", {
          id: sale.id,
          data: sale,
          previousData: previous,
        });
      } else {
        await getStore().create("sales", { data: sale });
      }
      mirror("sales", sale, previous);
      return sale;
    },
    // Disabling a teammate stops sharing the CRM folder with them, enabling
    // them again shares it back, with the invitation email. The rest comes
    // from Google: names, email addresses, and the administrator, the owner.
    salesUpdate: async (
      id: Identifier,
      data: Partial<Omit<SalesFormData, "password">>,
    ): Promise<Sale> => {
      const previous = await findSale(id);
      if (!previous) throw new Error("User not found");
      // The form sends every field: only refuse the ones that changed
      const fields = [
        "first_name",
        "last_name",
        "email",
        "administrator",
      ] as const;
      if (
        fields.some(
          (field) =>
            data[field] !== undefined && data[field] !== previous[field],
        )
      ) {
        throw new HttpError(
          i18nProvider.translate("crm.google_sheets.errors.team_in_drive"),
          403,
        );
      }
      const disabled = data.disabled ?? previous.disabled;
      if (disabled && !previous.disabled) {
        if (previous.administrator) {
          throw new HttpError(
            i18nProvider.translate(
              "crm.google_sheets.errors.administrator_disabled",
            ),
            400,
          );
        }
        // ponytail: Drive removes their access to the spreadsheet a few seconds
        // later, so a read of the team meanwhile still lists them as active.
        // A teammate the spreadsheet itself was shared with by hand stays
        // active: unshare it in Drive. Delete that permission too, once Drive
        // tells it apart from the inherited one (it refuses to delete those).
        await client
          .deletePermission(await getCrmFolderId(), String(id))
          .catch((error: unknown) => {
            // Not shared through the folder (anymore): nothing to unshare
            if (!(error instanceof GoogleApiError && error.status === 404)) {
              throw error;
            }
          });
      } else if (!disabled && previous.disabled) {
        await shareCrmFolder(previous.email);
      }
      const sale = { ...previous, disabled };
      await getStore().update("sales", {
        id,
        data: sale,
        previousData: previous,
      });
      return sale;
    },
  };
};
