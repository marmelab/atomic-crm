import type { Identifier } from "ra-core";

import type { RAFile, Sale } from "../../types";
import {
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
