import { useTranslate, type TranslateFunction } from "ra-core";
import { useEffect, useMemo, useState } from "react";
import {
  clearInvitedSpreadsheetId,
  getInvitedSpreadsheetId,
  type GoogleClientConfig,
} from "@/components/atomic-crm/providers/googleSheets/clientConfig";
import {
  fetchGoogleProfile,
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
  isPermissionError,
} from "@/components/atomic-crm/providers/googleSheets/sheetsClient";
import {
  createSpreadsheet,
  NotACrmSpreadsheetError,
} from "@/components/atomic-crm/providers/googleSheets/spreadsheet";
import { BlockedScreen, CrmChooser, LoadingScreen } from "./screens";
import { SheetsCrm } from "./SheetsCrm";

/**
 * Once signed in: opens the CRM of an invitation link or the last one used,
 * else lets the user pick or create one.
 */
export const CrmGate = ({
  session,
  client,
  onCrmChange,
}: {
  session: GoogleSession;
  client: GoogleClientConfig;
  /** Tells which CRM is open, if any */
  onCrmChange: (crm: OpenedCrm | undefined) => void;
}) => {
  const translate = useTranslate();
  const [profile, setProfile] = useState<GoogleProfile>();
  // undefined: not known yet, null: none, the user chooses
  const [selection, setSelection] = useState<{ id: string } | null>();
  const [crm, setCrm] = useState<OpenedCrm>();
  const [error, setError] = useState<string>();
  /** The CRM that failed to open for a passing reason, e.g. offline */
  const [retryId, setRetryId] = useState<string>();
  const [busy, setBusy] = useState(false);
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
    const id = invitedId ?? getLastSpreadsheetId(client.clientId, profile.sub);
    setSelection(id ? { id } : null);
  }, [profile, selection, invitedId, client.clientId]);

  useEffect(() => {
    if (!profile || !selection) return;
    let opened: OpenedCrm | undefined;
    let cancelled = false;
    setBusy(true);
    openCrm({
      session,
      profile,
      spreadsheetId: selection.id,
      // An explicit sign-out lets the user choose their CRM at the next sign-in
      signOut: () => {
        forgetLastSpreadsheetId(client.clientId, profile.sub);
        session.signOut();
      },
      confirmSignOut: () =>
        window.confirm(
          translate("crm.google_sheets.sign_out_with_unsaved_changes"),
        ),
    })
      .then((result) => {
        if (cancelled) return result.dispose();
        opened = result;
        setCrm(result);
        setError(undefined);
        clearInvitedSpreadsheetId();
        setLastSpreadsheetId(client.clientId, profile.sub, selection.id);
      })
      .catch((reason) => {
        if (cancelled) return;
        setError(
          openErrorMessage(reason, selection.id === invitedId, translate),
        );
        // Otherwise a network, quota or server error: the CRM is still there
        const isGone =
          reason instanceof NotACrmSpreadsheetError ||
          isPermissionError(reason);
        setRetryId(isGone ? undefined : selection.id);
        if (isGone && selection.id !== invitedId) {
          forgetLastSpreadsheetId(client.clientId, profile.sub);
        } else if (reason instanceof NotACrmSpreadsheetError) {
          // The Picker can't fix it: the next visit reopens the last CRM
          clearInvitedSpreadsheetId();
        }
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

  useEffect(() => {
    onCrmChange(crm);
    return () => onCrmChange(undefined);
  }, [crm, onCrmChange]);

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
  if (!crm) {
    const pick = async (fileId?: string) => {
      setError(undefined);
      setRetryId(undefined);
      const picked = await pickSpreadsheet({
        accessToken: session.getToken()!,
        client,
        title: translate("crm.google_sheets.chooser.picker_title"),
        fileId,
      }).catch((reason: Error) => setError(reason.message));
      if (picked) setSelection({ id: picked.id });
    };
    return (
      <CrmChooser
        error={error}
        busy={busy}
        onSignOut={session.signOut}
        onCreate={async (name) => {
          setBusy(true);
          setError(undefined);
          setRetryId(undefined);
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
        onOpen={() => pick()}
        onOpenShared={invitedId ? () => pick(invitedId) : undefined}
        onRetry={retryId ? () => setSelection({ id: retryId }) : undefined}
      />
    );
  }
  if (crm.sale?.disabled) {
    return (
      <BlockedScreen
        title={translate("crm.google_sheets.disabled.title")}
        message={translate("crm.google_sheets.disabled.message")}
        onSignOut={() => {
          forgetLastSpreadsheetId(client.clientId, profile.sub);
          session.signOut();
        }}
      />
    );
  }
  return (
    <SheetsCrm
      key={crm.spreadsheetId}
      crm={crm}
      session={session}
      client={client}
      profile={profile}
    />
  );
};

const openErrorMessage = (
  error: unknown,
  invited: boolean,
  translate: TranslateFunction,
) => {
  if (error instanceof NotACrmSpreadsheetError) {
    return translate("crm.google_sheets.chooser.not_a_crm");
  }
  if (isPermissionError(error)) {
    // With the drive.file scope, a CRM shared by a teammate must be picked once
    return invited
      ? undefined
      : translate("crm.google_sheets.chooser.no_access");
  }
  return error instanceof Error ? error.message : String(error);
};
