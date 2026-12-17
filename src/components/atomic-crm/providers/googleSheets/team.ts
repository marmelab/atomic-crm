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

const toSale = (permission: DrivePermission): Sale => {
  const name = permission.displayName ?? permission.emailAddress ?? "";
  const space = name.indexOf(" ");
  return {
    id: permission.id,
    user_id: permission.id,
    email: permission.emailAddress ?? "",
    first_name: space === -1 ? name : name.slice(0, space),
    last_name: space === -1 ? "" : name.slice(space + 1),
    // A stored avatar, so without the rawFile of an upload
    avatar: permission.photoLink
      ? ({ src: permission.photoLink, title: name } as RAFile)
      : undefined,
    administrator: ADMINISTRATOR_ROLES.includes(permission.role),
    disabled: permission.deleted ?? false,
    secondary_emails: [],
  };
};

/**
 * The team of a CRM: the Google accounts its spreadsheet is shared with as
 * editors, directly or through its folder. Their Drive permission id is their
 * sale id. The Drive owner (or the managers of a shared drive) are the
 * administrators. Viewers are not team members: they can't open the CRM.
 *
 * ponytail: a teammate whose access was revoked leaves the team, so their
 * records show no account manager. Keep their names in the spreadsheet if it
 * matters.
 */
export const readTeam = async (
  client: SheetsClient,
  spreadsheetId: string,
  me: DriveUser,
): Promise<Sale[]> => {
  // ponytail: when only owners can share, Drive may refuse the sharing list to
  // editors: they only see themselves in the team.
  const permissions = await client
    .listPermissions(spreadsheetId)
    .catch((error: unknown) => {
      if (isPermissionError(error)) return [];
      throw error;
    });
  const team = permissions
    .filter(
      (permission) =>
        permission.type === "user" && EDITOR_ROLES.includes(permission.role),
    )
    .map(toSale);
  // The user opened the CRM, so they can edit it, but an editor through a
  // group, a domain or a link has no permission of their own
  if (!team.some((sale) => sale.id === me.permissionId)) {
    team.push(
      toSale({
        id: me.permissionId,
        type: "user",
        role: "writer",
        emailAddress: me.emailAddress,
        displayName: me.displayName,
        photoLink: me.photoLink,
      }),
    );
  }
  return team;
};
