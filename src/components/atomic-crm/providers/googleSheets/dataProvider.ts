import {
  HttpError,
  type DataProvider,
  type Identifier,
  type RaRecord,
  type UserIdentity,
} from "ra-core";
import fakeRestDataProvider from "ra-data-fakerest";

import type { ConfigurationContextValue } from "../../root/ConfigurationContext";
import type { AttachmentNote, Sale, SalesFormData } from "../../types";
import { i18nProvider } from "../commons/i18nProvider";
import { createInMemoryDataProvider } from "../commons/inMemory/createInMemoryDataProvider";
import type { CrmDataProvider } from "../types";
import { fitImagesInCells } from "./images";
import { isTabName, TAB_NAMES, type TabName } from "./schema";
import {
  computeDerivedFields,
  serializeConfigurationTab,
  serializeRow,
} from "./serialization";
import {
  GoogleApiError,
  isPermissionError,
  MAX_UPLOAD_SIZE,
  type SheetsClient,
} from "./sheetsClient";
import type { Snapshot } from "./spreadsheet";
import { mergeTeam, toSale, type TeamRead } from "./team";
import type { WriteQueue } from "./writeQueue";

// IDs are numbers so that the app behaves as with the Supabase backend.
// max(id) + 1 alone would give the same id to records created at the same
// time by two teammates (or two tabs), so new ids are based on the time, plus
// a random part. An import takes a run of consecutive ids from there: the
// random part is large so that a teammate's id rarely falls in that run.
// Ids stay below 15 digits, the precision of a spreadsheet, until 2057.
const ID_EPOCH_SECONDS = Date.UTC(2026, 0, 1) / 1000;
const ID_RANDOM_RANGE = 1_000_000;
const timeBasedId = () =>
  (Math.floor(Date.now() / 1000) - ID_EPOCH_SECONDS) * ID_RANDOM_RANGE +
  Math.floor(Math.random() * ID_RANDOM_RANGE);

type Data = Snapshot["data"];

export interface SheetsDataProviderOptions {
  snapshot: Snapshot;
  /** The team, read from the sharing of the spreadsheet (see team.ts) */
  team: TeamRead;
  /** The sale id of the user, who keeps their own row of the sales tab up to date */
  userId: Identifier;
  queue: WriteQueue;
  /** Stores the note attachments in the Drive folder of the CRM */
  client: SheetsClient;
  getIdentity: () => Promise<UserIdentity | undefined>;
  /** The Drive folder holding the spreadsheet, undefined when unknown */
  crmFolderId?: string;
  /** The name of the CRM and the link that opens it, sent to new teammates */
  crmName: string;
  invitationLink: string;
}

/**
 * The CRM data provider of the Google Sheets edition. The whole spreadsheet is
 * held in memory, in the same engine as the FakeRest provider (which emulates
 * the database views and triggers). Every write, including the ones made by the
 * emulated triggers, is mirrored to the spreadsheet through the write queue.
 */
export const createSheetsDataProvider = ({
  snapshot,
  team,
  userId,
  queue,
  client,
  getIdentity,
  crmFolderId,
  crmName,
  invitationLink,
}: SheetsDataProviderOptions) => {
  let tabs = snapshot.tabs;
  let meta = snapshot.meta;
  // Set by load, below
  let store: DataProvider;
  let maxIds: Map<string, number>;

  // The team is the sharing of the spreadsheet: it changes in Google Drive,
  // except for adding a teammate (see salesCreate)
  const refuseTeamChanges = (resource: string) => {
    if (resource === "sales") {
      throw new HttpError(
        i18nProvider.translate("crm.google_sheets.errors.team_in_drive"),
        403,
      );
    }
  };

  // Validates the row (or the settings) before changing anything, so that the
  // memory and the spreadsheet never diverge (e.g. on a value too large for a
  // cell), and so that the write queue never gets a change it can't save
  const checkRow = (resource: string, record: Record<string, unknown>) => {
    if (resource === "configuration") {
      serializeConfigurationTab(
        record.config as Partial<ConfigurationContextValue>,
        {},
      );
    } else if (isTabName(resource)) {
      serializeRow(resource, tabs[resource].headers, record);
    }
  };

  // The parents of a folder, undefined when the app can't read it
  const readParents = (folderId: string) =>
    client.getFile(folderId, "parents").then(
      (folder) => folder.parents ?? [],
      (error: unknown) => {
        if (isPermissionError(error)) return undefined;
        throw error;
      },
    );

  // The id of the Attachments folder is a cell of the configuration tab, which
  // its creator protects, but can unprotect: then any editor could change it,
  // e.g. to collect the files of teammates in a folder of their own. The
  // folder must be in the CRM folder.
  // ponytail: a folder the app can't read passes, as the drive.file scope may
  // hide the CRM's own folder from teammates. Refuse it too if they can read it.
  const getAttachmentsFolderId = async () => {
    const folderId = meta.attachmentsFolderId;
    if (!folderId || !crmFolderId) return folderId;
    const parents = await readParents(folderId);
    if (parents && !parents.includes(crmFolderId)) {
      throw new HttpError(
        i18nProvider.translate(
          "crm.google_sheets.errors.attachments_folder_outside",
        ),
        403,
      );
    }
    return folderId;
  };

  // The new attachments of a note go to the Attachments folder of the CRM,
  // which its team shares: the note keeps the Drive link of each file
  const uploadAttachments = async (data: Record<string, unknown>) => {
    if (!Array.isArray(data.attachments)) return data;
    const attachments: AttachmentNote[] = data.attachments;
    const tooLarge = attachments.find(
      ({ rawFile }) =>
        rawFile instanceof File && rawFile.size > MAX_UPLOAD_SIZE,
    );
    if (tooLarge) {
      throw new HttpError(
        i18nProvider.translate(
          "crm.google_sheets.errors.attachment_too_large",
          {
            title: tooLarge.title,
          },
        ),
        413,
      );
    }
    if (!attachments.some(({ rawFile }) => rawFile instanceof File)) {
      return data;
    }
    const folderId = await getAttachmentsFolderId();
    return {
      ...data,
      attachments: await Promise.all(
        attachments.map(async (saved) => {
          if (!(saved.rawFile instanceof File)) return saved;
          const { rawFile, ...attachment } = saved;
          const { id, webViewLink } = await client.uploadFile(
            {
              name: rawFile.name,
              mimeType: rawFile.type || undefined,
              // ponytail: a CRM whose folder id was removed from its settings
              // stores the files in the user's My Drive
              parents: folderId ? [folderId] : undefined,
            },
            rawFile,
          );
          return {
            ...attachment,
            src: webViewLink ?? `https://drive.google.com/file/d/${id}/view`,
            type: attachment.type ?? rawFile.type,
          };
        }),
      ),
    };
  };

  // Fits the images in their cells and uploads the new attachments. The row is
  // checked before the upload (and again after it, with the Drive links): the
  // files of a row that can't be saved, e.g. a note text too large for a cell,
  // would be left in the Attachments folder
  const prepare = async (
    resource: string,
    data: Record<string, unknown>,
    id?: Identifier,
  ) => {
    const fitted = await fitImagesInCells(data);
    const [previous] = id == null ? [] : await getPrevious(resource, [id]);
    checkRow(resource, { ...previous, ...fitted });
    return uploadAttachments(fitted);
  };

  const mirror = (resource: string, record: RaRecord, previous?: RaRecord) => {
    if (resource === "configuration") {
      queue.enqueueConfiguration(record.config as ConfigurationContextValue);
      return;
    }
    if (!isTabName(resource)) return;
    const { headers } = tabs[resource];
    // A change of a computed field only (e.g. nb_contacts) changes no cell
    if (
      previous &&
      JSON.stringify(serializeRow(resource, headers, previous)) ===
        JSON.stringify(serializeRow(resource, headers, record))
    ) {
      return;
    }
    // ponytail: edit conflicts are out of scope. The whole record is queued,
    // then written over a fresh read (see applyPending), so the last save wins
    // for the whole row, even for fields only a teammate changed since our
    // last read. Queue the changed columns only, if conflicts ever matter.
    queue.enqueue(resource, record.id, record);
  };

  const load = (data: Data, read: TeamRead) => {
    const saved = data.sales as Sale[];
    // Saves the team to the sales tab, so that former members keep their name.
    // Each user keeps their own row up to date, and adds the members the tab
    // doesn't know yet: one writer per row, so sessions never undo each other.
    read.members.forEach((member) => {
      const previous = saved.find((sale) => sale.id === member.id);
      if (member.id === userId || !previous) mirror("sales", member, previous);
    });
    maxIds = computeMaxIds(data);
    store = fakeRestDataProvider(
      { ...data, sales: mergeTeam(saved, read, userId) },
      false,
      0,
    );
  };
  load(structuredClone(snapshot.data), team);

  const nextId = (resource: string) => {
    const id = Math.max((maxIds.get(resource) ?? 0) + 1, timeBasedId());
    maxIds.set(resource, id);
    return id;
  };

  const getPrevious = async (resource: string, ids: Identifier[]) =>
    (await store.getMany(resource, { ids })).data;

  // The in-memory store, with every write mirrored to the spreadsheet
  const mirroredStore: DataProvider = {
    getList: (resource, params) => store.getList(resource, params),
    getOne: (resource, params) => store.getOne(resource, params),
    getMany: (resource, params) => store.getMany(resource, params),
    getManyReference: (resource, params) =>
      store.getManyReference(resource, params),
    create: async (resource, params) => {
      refuseTeamChanges(resource);
      const data = await prepare(resource, {
        ...params.data,
        id: params.data.id ?? nextId(resource),
      });
      checkRow(resource, data);
      const result = await store.create(resource, { ...params, data });
      mirror(resource, result.data);
      return result;
    },
    update: async (resource, params) => {
      refuseTeamChanges(resource);
      const data = await prepare(resource, params.data, params.id);
      // Read again: the spreadsheet may have been read again during the upload
      const [previous] = await getPrevious(resource, [params.id]);
      checkRow(resource, { ...previous, ...data });
      const result = await store.update(resource, { ...params, data });
      mirror(resource, result.data, previous);
      return result;
    },
    updateMany: async (resource, params) => {
      refuseTeamChanges(resource);
      const previous = await getPrevious(resource, params.ids);
      previous.forEach((record) =>
        checkRow(resource, { ...record, ...params.data }),
      );
      const result = await store.updateMany(resource, params);
      const updated = await getPrevious(resource, params.ids);
      updated.forEach((record) =>
        mirror(
          resource,
          record,
          previous.find((before) => before.id === record.id),
        ),
      );
      return result;
    },
    delete: async (resource, params) => {
      refuseTeamChanges(resource);
      const result = await store.delete(resource, params);
      if (isTabName(resource)) queue.enqueue(resource, params.id, null);
      return result;
    },
    deleteMany: async (resource, params) => {
      refuseTeamChanges(resource);
      const result = await store.deleteMany(resource, params);
      if (isTabName(resource)) {
        params.ids.forEach((id) => queue.enqueue(resource, id, null));
      }
      return result;
    },
  };

  // The folder holding the spreadsheet is the CRM folder only if it holds the
  // Attachments folder too: the owner may have moved the spreadsheet to a
  // folder of their own, which must never be shared or unshared
  const getCrmFolderId = async () => {
    const attachmentsFolderId = meta.attachmentsFolderId;
    const parents = attachmentsFolderId
      ? await readParents(attachmentsFolderId)
      : undefined;
    if (!crmFolderId || !parents?.includes(crmFolderId)) {
      throw new HttpError(
        i18nProvider.translate("crm.google_sheets.errors.crm_folder_moved"),
        400,
      );
    }
    return crmFolderId;
  };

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
      await store.getList<Sale>("sales", {
        filter: { id },
        pagination: { page: 1, perPage: 1 },
        sort: { field: "id", order: "ASC" },
      })
    ).data[0] as Sale | undefined;

  const engine = createInMemoryDataProvider({
    baseDataProvider: mirroredStore,
    getIdentity,
  });

  const dataProvider: CrmDataProvider = {
    ...engine,
    isInitialized: async () => true,
    signUp: async () => {
      throw new Error("Sign up is not available with Google Sheets");
    },
    updatePassword: async () => {
      throw new Error("Google accounts have no password in Atomic CRM");
    },
    // Adding a teammate shares the CRM folder with them as an editor, and
    // Google emails them the invitation link, like the Supabase edition which
    // invites new users by email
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
        await store.update("sales", {
          id: sale.id,
          data: sale,
          previousData: previous,
        });
      } else {
        await store.create("sales", { data: sale });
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
      await store.update("sales", { id, data: sale, previousData: previous });
      return sale;
    },
  };

  return {
    dataProvider,
    /**
     * Replaces the data with a fresh read of the spreadsheet, keeping the local
     * changes not saved yet on top of it.
     */
    replaceData: (next: Snapshot, nextTeam: TeamRead) => {
      tabs = next.tabs;
      meta = next.meta;
      load(applyPending(structuredClone(next.data), queue), nextTeam);
    },
    getTabs: () => tabs,
  };
};

export type SheetsDataProvider = ReturnType<typeof createSheetsDataProvider>;

const computeMaxIds = (data: Data) =>
  new Map<string, number>(
    TAB_NAMES.map((tab) => [
      tab,
      // Not Math.max(...ids): too many arguments for a large tab
      data[tab].reduce(
        (max, record) => Math.max(max, Number(record.id) || 0),
        0,
      ),
    ]),
  );

const applyPending = (data: Data, queue: WriteQueue): Data => {
  const result: Data = { ...data };
  const byTab = new Map<TabName, Map<Identifier, RaRecord>>();
  queue.getPending().forEach((change) => {
    if ("config" in change) {
      result.configuration = [{ id: 1, config: change.config }];
      return;
    }
    const byId =
      byTab.get(change.tab) ??
      new Map(result[change.tab].map((record) => [record.id, record]));
    if (change.record === null) byId.delete(change.id);
    else byId.set(change.id, change.record as RaRecord);
    byTab.set(change.tab, byId);
  });
  byTab.forEach((byId, tab) => {
    result[tab] = [...byId.values()];
  });
  return computeDerivedFields(result);
};
