import {
  localStorageStore,
  useTranslate,
  type TranslateFunction,
} from "ra-core";
import { ArrowLeftRight, Share2 } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { CRMBase } from "@/components/atomic-crm/root/CRMBase";
import { config } from "@/components/atomic-crm/root/config";
import {
  acceptInvitedClient,
  buildInvitationLink,
  clearCustomClientConfig,
  clearInvitedSpreadsheetId,
  declineInvitedClient,
  getInvitedClientConfig,
  getInvitedSpreadsheetId,
  resolveClientConfig,
  saveCustomClientConfig,
  type GoogleClientConfig,
} from "@/components/atomic-crm/providers/googleSheets/clientConfig";
import {
  createGoogleSession,
  fetchGoogleProfile,
  GoogleSignInError,
  type GoogleProfile,
  type GoogleSession,
} from "@/components/atomic-crm/providers/googleSheets/googleSession";
import {
  forgetLastSpreadsheetId,
  getLastSpreadsheetId,
  setLastSpreadsheetId,
} from "@/components/atomic-crm/providers/googleSheets/lastSpreadsheet";
import {
  openCrm,
  type OpenedCrm,
} from "@/components/atomic-crm/providers/googleSheets/openCrm";
import { pickSpreadsheet } from "@/components/atomic-crm/providers/googleSheets/picker";
import {
  createSheetsClient,
  GoogleApiError,
} from "@/components/atomic-crm/providers/googleSheets/sheetsClient";
import {
  createSpreadsheet,
  NotACrmSpreadsheetError,
} from "@/components/atomic-crm/providers/googleSheets/spreadsheet";
import { SheetsCrmContext } from "./SheetsCrmContext";
import { SheetsLayout } from "./SheetsLayout";
import {
  BlockedScreen,
  CrmChooser,
  CustomClientForm,
  InvitedClientScreen,
  LoadingScreen,
  SignInScreen,
} from "./screens";

/**
 * Entry point of the Google Sheets edition: resolves the Google client, signs
 * the user in, lets them pick (or create) a CRM spreadsheet, then renders the CRM.
 * Changing the spreadsheet or the client remounts the CRM, so nothing leaks
 * from one CRM to another.
 */
export const SheetsGate = () => {
  const [client, setClient] = useState(resolveClientConfig);
  const [editingClient, setEditingClient] = useState(false);
  const [invitedClient, setInvitedClient] = useState(getInvitedClientConfig);
  const hasDefaultClient = !!(
    config.googleClientId &&
    config.googleApiKey &&
    config.googleProjectNumber
  );

  const changeClient = (update: () => void) => {
    update();
    // A clean session: no token is reused across Google clients
    Object.keys(sessionStorage)
      .filter((key) => key.startsWith("atomic-crm-sheets.token."))
      .forEach((key) => sessionStorage.removeItem(key));
    setClient(resolveClientConfig());
    setEditingClient(false);
  };

  if (invitedClient) {
    return (
      <InvitedClientScreen
        client={invitedClient}
        onAccept={() => {
          setInvitedClient(undefined);
          changeClient(acceptInvitedClient);
        }}
        onDecline={() => {
          declineInvitedClient();
          setInvitedClient(undefined);
        }}
      />
    );
  }
  if (!client || editingClient) {
    return (
      <CustomClientForm
        initialValues={client?.source === "custom" ? client : undefined}
        onSave={(values) => changeClient(() => saveCustomClientConfig(values))}
        onUseDefault={
          hasDefaultClient
            ? () => changeClient(clearCustomClientConfig)
            : undefined
        }
      />
    );
  }
  return (
    <SessionGate
      key={client.clientId}
      client={client}
      onChangeClient={() => setEditingClient(true)}
    />
  );
};

const noSubscription = () => () => {};

const SessionGate = ({
  client,
  onChangeClient,
}: {
  client: GoogleClientConfig;
  onChangeClient: () => void;
}) => {
  const translate = useTranslate();
  const [session, setSession] = useState<GoogleSession>();
  const [error, setError] = useState<string>();
  const wasSignedIn = useRef(false);

  useEffect(() => {
    let created: GoogleSession | undefined;
    let cancelled = false;
    createGoogleSession(client).then(
      (result) => {
        if (cancelled) return result.dispose();
        created = result;
        setSession(result);
      },
      (reason: Error) => setError(reason.message),
    );
    return () => {
      cancelled = true;
      created?.dispose();
    };
  }, [client]);

  const state = useSyncExternalStore(session?.subscribe ?? noSubscription, () =>
    session?.getState(),
  );

  if (!session || !state) {
    return error ? (
      <SignInScreen
        client={client}
        onSignIn={() => window.location.reload()}
        onChangeClient={onChangeClient}
        error={translate("crm.google_sheets.sign_in.unreachable", { error })}
      />
    ) : (
      <LoadingScreen
        message={translate("crm.google_sheets.loading.connecting")}
      />
    );
  }
  if (state.accessToken) wasSignedIn.current = true;
  // Once the CRM is open, an expired token only shows a banner (see SheetsLayout)
  if (
    state.status === "signed-out" ||
    (state.status === "expired" && !wasSignedIn.current)
  ) {
    return (
      <SignInScreen
        client={client}
        onSignIn={() =>
          session.signIn().then(
            () => setError(undefined),
            (reason: Error) => setError(signInErrorMessage(reason, translate)),
          )
        }
        onChangeClient={onChangeClient}
        error={error}
      />
    );
  }
  return <CrmGate session={session} client={client} />;
};

const signInErrorMessage = (error: Error, translate: TranslateFunction) => {
  if (!(error instanceof GoogleSignInError)) return error.message;
  switch (error.type) {
    case "popup_closed":
      return translate("crm.google_sheets.sign_in.popup_closed", {
        origin: window.location.origin,
      });
    case "popup_failed_to_open":
    case "access_denied":
    case "missing_scopes":
      return translate(`crm.google_sheets.sign_in.${error.type}`);
    default:
      return error.message;
  }
};

const openErrorMessage = (
  error: unknown,
  invited: boolean,
  translate: TranslateFunction,
) => {
  if (error instanceof NotACrmSpreadsheetError) {
    return translate("crm.google_sheets.chooser.not_a_crm");
  }
  if (
    error instanceof GoogleApiError &&
    (error.status === 403 || error.status === 404)
  ) {
    // With the drive.file scope, a CRM shared by a teammate must be picked once
    return invited
      ? undefined
      : translate("crm.google_sheets.chooser.no_access");
  }
  return error instanceof Error ? error.message : String(error);
};

const CrmGate = ({
  session,
  client,
}: {
  session: GoogleSession;
  client: GoogleClientConfig;
}) => {
  const translate = useTranslate();
  const [profile, setProfile] = useState<GoogleProfile>();
  // undefined: not known yet, null: none, the user chooses
  const [selection, setSelection] = useState<{ id: string } | null>();
  const [crm, setCrm] = useState<OpenedCrm>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const sheetsClient = useMemo(
    () => createSheetsClient(session.getToken),
    [session],
  );
  const invitedId = getInvitedSpreadsheetId();

  useEffect(() => {
    fetchGoogleProfile(session.getToken()!).then(setProfile, (reason: Error) =>
      setError(reason.message),
    );
  }, [session]);

  // Which CRM: the one of an invitation, else the last one used
  useEffect(() => {
    if (!profile || selection !== undefined) return;
    if (invitedId) {
      setSelection({ id: invitedId });
      return;
    }
    getLastSpreadsheetId(sheetsClient, client.clientId, profile.sub).then(
      (id) => setSelection(id ? { id } : null),
      () => setSelection(null),
    );
  }, [profile, selection, invitedId, sheetsClient, client.clientId]);

  useEffect(() => {
    if (!profile || !selection) return;
    let opened: OpenedCrm | undefined;
    let cancelled = false;
    setBusy(true);
    openCrm({
      session,
      profile,
      spreadsheetId: selection.id,
      signOut: session.signOut,
    })
      .then((result) => {
        if (cancelled) return result.dispose();
        opened = result;
        setCrm(result);
        setError(undefined);
        clearInvitedSpreadsheetId();
        setLastSpreadsheetId(
          sheetsClient,
          client.clientId,
          profile.sub,
          selection.id,
        ).catch((reason) =>
          console.warn("[Google Sheets] Could not save the last CRM", reason),
        );
      })
      .catch((reason) => {
        if (cancelled) return;
        setError(
          openErrorMessage(reason, selection.id === invitedId, translate),
        );
        forgetLastSpreadsheetId(client.clientId, profile.sub);
        setSelection(null);
      })
      .finally(() => setBusy(false));
    return () => {
      cancelled = true;
      opened?.dispose();
      setCrm(undefined);
    };
    // invitedId is read from storage on each render: only a new selection reopens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, selection, session, sheetsClient, client.clientId]);

  const store = useMemo(
    () =>
      crm
        ? localStorageStore(undefined, `CRM-sheets-${crm.spreadsheetId}`)
        : undefined,
    [crm],
  );

  if (!profile) {
    return error ? (
      <BlockedScreen
        title={translate("crm.google_sheets.sign_in.profile_error")}
        message={error}
        onSignOut={session.signOut}
      />
    ) : (
      <LoadingScreen
        message={translate("crm.google_sheets.loading.signing_in")}
      />
    );
  }
  if (selection === undefined || (selection && !crm)) {
    return (
      <LoadingScreen message={translate("crm.google_sheets.loading.opening")} />
    );
  }
  if (!crm || !store) {
    return (
      <CrmChooser
        invited={!!invitedId}
        error={error}
        busy={busy}
        onSignOut={session.signOut}
        onCreate={async (name) => {
          setBusy(true);
          setError(undefined);
          try {
            const { spreadsheetId } = await createSpreadsheet(
              sheetsClient,
              name,
              profile,
            );
            setSelection({ id: spreadsheetId });
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : String(reason));
          } finally {
            setBusy(false);
          }
        }}
        onOpen={async () => {
          setError(undefined);
          const picked = await pickSpreadsheet({
            accessToken: session.getToken()!,
            client,
            title: translate("crm.google_sheets.chooser.picker_title"),
            fileId: invitedId,
          }).catch((reason: Error) => setError(reason.message));
          if (picked) setSelection({ id: picked.id });
        }}
      />
    );
  }
  if (crm.sale?.disabled) {
    return (
      <BlockedScreen
        title={translate("crm.google_sheets.disabled.title")}
        message={translate("crm.google_sheets.disabled.message")}
        onSignOut={session.signOut}
      />
    );
  }

  const switchCrm = async () => {
    await crm.queue.flush().catch(() => {});
    if (
      crm.queue.hasPending() &&
      !window.confirm("Some changes are not saved yet. Switch anyway?")
    ) {
      return;
    }
    forgetLastSpreadsheetId(client.clientId, profile.sub);
    setSelection(null);
  };

  return (
    <SheetsCrmContext.Provider value={{ crm, session, email: profile.email }}>
      <CRMBase
        key={crm.spreadsheetId}
        dataProvider={crm.dataProvider}
        authProvider={crm.authProvider}
        layout={SheetsLayout}
        store={store}
        persistKey={`atomic-crm-sheets.cache.${crm.spreadsheetId}`}
        userMenuItems={[
          {
            label: "Share with my team",
            icon: <Share2 />,
            onClick: () => setSharing(true),
          },
          {
            label: "Switch CRM",
            icon: <ArrowLeftRight />,
            onClick: () => void switchCrm(),
          },
        ]}
      />
      <ShareDialog
        open={sharing}
        onOpenChange={setSharing}
        crm={crm}
        client={client}
      />
    </SheetsCrmContext.Provider>
  );
};

const ShareDialog = ({
  open,
  onOpenChange,
  crm,
  client,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  crm: OpenedCrm;
  client: GoogleClientConfig;
}) => {
  const [copied, setCopied] = useState(false);
  const link = buildInvitationLink(crm.spreadsheetId, client);
  const driveLink = crm.folderLink ?? crm.spreadsheetLink;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Share with my team</DialogTitle>
          <DialogDescription>
            Your teammates sign in with their Google account. Google Drive
            decides who can open this CRM.
          </DialogDescription>
        </DialogHeader>
        <ol className="list-decimal pl-5 space-y-2">
          <li>
            Open{" "}
            <a
              className="underline"
              href={driveLink}
              target="_blank"
              rel="noreferrer"
            >
              the CRM folder in Google Drive
            </a>
            , click Share, and add your teammates as <strong>Editors</strong>.
            Viewers can only browse the CRM.
          </li>
          <li>
            Send them this invitation link. They sign in, then confirm the CRM
            to open.
          </li>
        </ol>
        <div className="flex gap-2">
          <Input readOnly value={link} aria-label="Invitation link" />
          <Button
            onClick={() =>
              navigator.clipboard.writeText(link).then(() => setCopied(true))
            }
          >
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
