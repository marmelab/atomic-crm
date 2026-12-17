import type { AuthProvider } from "ra-core";

import type { CrmDataProvider } from "../types";
import { createSheetsAuthProvider } from "./authProvider";
import {
  createSheetsDataProvider,
  type SheetsDataProvider,
} from "./dataProvider";
import type { GoogleProfile, GoogleSession } from "./googleSession";
import {
  createSheetsClient,
  SPREADSHEET_MIME_TYPE,
  type SheetsClient,
} from "./sheetsClient";
import { serializeConfigurationTab } from "./serialization";
import {
  IndirectAccessCrmError,
  NotACrmSpreadsheetError,
  openSpreadsheet,
  readSpreadsheet,
  ViewOnlyCrmError,
  type Snapshot,
} from "./spreadsheet";
import { createSyncEngine, type SyncEngine } from "./syncEngine";
import { readTeam, type TeamRead } from "./team";
import { createWriteQueue, type WriteQueue } from "./writeQueue";

export interface OpenedCrm {
  spreadsheetId: string;
  name: string;
  dataProvider: CrmDataProvider;
  authProvider: AuthProvider;
  queue: WriteQueue;
  sync: SyncEngine;
  client: SheetsClient;
  /** Called when the data was read again from the spreadsheet */
  subscribe: (listener: () => void) => () => void;
  dispose: () => void;
}

/**
 * Opens a CRM spreadsheet: reads it, then wires the data provider, the write
 * queue (saving the changes) and the sync engine (reading the changes of
 * teammates) together.
 */
export const openCrm = async ({
  session,
  profile,
  spreadsheetId,
  invitationLink,
  signOut,
  confirmSignOut,
}: {
  session: GoogleSession;
  profile: GoogleProfile;
  spreadsheetId: string;
  /** The link that opens this CRM, sent to new teammates */
  invitationLink: string;
  signOut: () => void;
  /** Asked when signing out while some changes can't be saved, which drops them */
  confirmSignOut: () => boolean;
}): Promise<OpenedCrm> => {
  const client = createSheetsClient(session.getToken);
  const [file, me] = await Promise.all([
    client.getFile(
      spreadsheetId,
      "id,name,mimeType,version,capabilities(canEdit),parents",
    ),
    client.getAbout(),
  ]);
  if (file.mimeType !== SPREADSHEET_MIME_TYPE) {
    throw new NotACrmSpreadsheetError();
  }
  // Like the Supabase edition, the CRM has no read-only users. Losing edit
  // access later shows when saving (see the permission-denied status).
  if (!file.capabilities?.canEdit) throw new ViewOnlyCrmError();
  const name = file.name ?? "Atomic CRM";
  const readCrmTeam = () => readTeam(client, spreadsheetId, me);
  let [snapshot, team]: [Snapshot, TeamRead] = await Promise.all([
    openSpreadsheet(client, spreadsheetId),
    readCrmTeam(),
  ]);
  // Like the Supabase edition, where each user is invited, the CRM only
  // accepts people shared with by email: Drive doesn't tell who is behind a
  // group, a domain or a link, nor when someone leaves a group
  if (
    team.complete &&
    !team.members.some((member) => member.id === me.permissionId)
  ) {
    throw new IndirectAccessCrmError();
  }
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());

  // eslint-disable-next-line prefer-const
  let sheets: SheetsDataProvider;
  // eslint-disable-next-line prefer-const
  let sync: SyncEngine;

  const queue = createWriteQueue({
    client,
    spreadsheetId,
    getTabs: () => sheets.getTabs(),
    getMeta: () => snapshot.meta,
    beforeFlush: ({ force }) => sync.check({ force }),
    afterFlush: async () => {
      sync.markFlushed();
      await sync.check();
    },
  });
  queue.setConfigurationRowCount(
    serializeConfigurationTab(snapshot.config, snapshot.meta).length,
  );

  sheets = createSheetsDataProvider({
    snapshot,
    team,
    userId: me.permissionId,
    queue,
    client,
    getIdentity: () => authProvider.getIdentity!(),
    crmFolderId: file.parents?.[0],
    crmName: name,
    invitationLink,
  });

  sync = createSyncEngine({
    client,
    spreadsheetId,
    version: file.version,
    reload: async () => {
      [snapshot, team] = await Promise.all([
        readSpreadsheet(client, spreadsheetId),
        readCrmTeam(),
      ]);
      sheets.replaceData(snapshot, team);
      notify();
    },
    whenIdle: queue.idle,
  });

  const authProvider = createSheetsAuthProvider({
    dataProvider: sheets.dataProvider,
    profile,
    saleId: me.permissionId,
    // Saves the pending changes first, while the token is still valid
    signOut: async () => {
      if (!(await queue.saveBeforeLeaving(confirmSignOut))) return false;
      signOut();
      return true;
    },
  });

  return {
    spreadsheetId,
    name,
    dataProvider: sheets.dataProvider,
    authProvider,
    queue,
    sync,
    client,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose: () => {
      sync.dispose();
      queue.dispose();
      listeners.clear();
    },
  };
};
