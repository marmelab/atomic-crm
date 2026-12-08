import { useTranslate } from "ra-core";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { GoogleClientConfig } from "@/components/atomic-crm/providers/googleSheets/clientConfig";
import {
  createGoogleSession,
  type GoogleSession,
} from "@/components/atomic-crm/providers/googleSheets/googleSession";
import type { OpenedCrm } from "@/components/atomic-crm/providers/googleSheets/openCrm";
import { CrmGate } from "./CrmGate";
import { LoadingScreen, SignInScreen } from "./screens";

const noSubscription = () => () => {};

/** Signs the user in to Google with the given client */
export const SessionGate = ({
  client,
  onChangeClient,
}: {
  client: GoogleClientConfig;
  onChangeClient: () => void;
}) => {
  const translate = useTranslate();
  const [session, setSession] = useState<GoogleSession>();
  const [error, setError] = useState<string>();
  const [crm, setCrm] = useState<OpenedCrm>();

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
  // Once a CRM is open, an expired token only shows a banner (see SheetsLayout).
  // So does a sign-out from another tab while this one has unsaved changes:
  // signing out here asks before dropping them.
  if (
    (state.status === "signed-out" && !crm?.queue.hasPending()) ||
    (state.status === "expired" && !crm)
  ) {
    return (
      <SignInScreen
        client={client}
        onSignIn={() =>
          session.signIn().then(
            () => setError(undefined),
            (reason: Error) => setError(reason.message),
          )
        }
        onChangeClient={onChangeClient}
        error={error}
      />
    );
  }
  return <CrmGate session={session} client={client} onCrmChange={setCrm} />;
};
