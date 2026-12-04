import { useQueryClient } from "@tanstack/react-query";
import { CloudOff, Eye, LogIn, RefreshCw } from "lucide-react";
import {
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Layout } from "@/components/atomic-crm/layout/Layout";
import { MobileLayout } from "@/components/atomic-crm/layout/MobileLayout";
import { useIsMobile } from "@/hooks/use-mobile";
import { SheetsCrmContext } from "./SheetsCrmContext";

const useSheetsCrm = () => {
  const context = useContext(SheetsCrmContext);
  if (!context) throw new Error("SheetsLayout must be inside SheetsCrmContext");
  return context;
};

/** The CRM layout, plus the banners about saving and access */
export const SheetsLayout = ({ children }: { children: ReactNode }) => {
  const isMobile = useIsMobile();
  const BaseLayout = isMobile ? MobileLayout : Layout;
  return (
    <BaseLayout>
      <SyncStatus />
      {children}
    </BaseLayout>
  );
};

const SyncStatus = () => {
  const { crm, session, email } = useSheetsCrm();
  const queryClient = useQueryClient();
  const queueStatus = useSyncExternalStore(
    crm.queue.subscribe,
    crm.queue.getStatus,
  );
  const sessionState = useSyncExternalStore(
    session.subscribe,
    session.getState,
  );
  const canEdit = useSyncExternalStore(crm.subscribe, crm.canEdit);
  const [signInError, setSignInError] = useState<string>();

  // New data from the spreadsheet, or new access rights: refresh every view
  useEffect(
    () => crm.subscribe(() => void queryClient.invalidateQueries()),
    [crm, queryClient],
  );

  // Never lose changes by closing the tab while they are being saved
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (crm.queue.hasPending()) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [crm]);

  const staySignedIn = () =>
    session
      .signIn({ loginHint: email })
      .then(() => {
        setSignInError(undefined);
        return crm.queue.resume();
      })
      .catch((error: Error) => setSignInError(error.message));

  const banners: ReactNode[] = [];
  if (
    sessionState.status === "expiring" ||
    sessionState.status === "expired" ||
    queueStatus === "auth-needed"
  ) {
    banners.push(
      <Alert key="session">
        <LogIn />
        <AlertDescription>
          {sessionState.status === "expiring"
            ? "Your Google session expires in a few minutes."
            : "Your Google session expired. Your changes are kept until you sign in again."}
          {signInError ? ` ${signInError}` : ""}
        </AlertDescription>
        <AlertAction>
          <Button size="sm" onClick={staySignedIn}>
            Stay signed in
          </Button>
        </AlertAction>
      </Alert>,
    );
  }
  if (!canEdit) {
    banners.push(
      <Alert key="view-only">
        <Eye />
        <AlertDescription>
          View only: you can browse this CRM, but not change it. Ask its owner
          to share the spreadsheet with you as an editor.
        </AlertDescription>
      </Alert>,
    );
  }
  if (queueStatus === "retrying") {
    banners.push(
      <Alert key="retrying">
        <RefreshCw />
        <AlertDescription>
          Some changes are not saved yet. Retrying…
        </AlertDescription>
      </Alert>,
    );
  }
  if (queueStatus === "permission-denied" || queueStatus === "error") {
    banners.push(
      <Alert key="error" variant="destructive">
        <CloudOff />
        <AlertDescription>
          {queueStatus === "permission-denied"
            ? "Your changes can't be saved: you no longer have edit access to the spreadsheet."
            : `Some changes could not be saved: ${crm.queue.getError()}`}
        </AlertDescription>
        <AlertAction>
          <Button size="sm" variant="outline" onClick={crm.queue.resume}>
            Retry
          </Button>
        </AlertAction>
      </Alert>,
    );
  }

  return banners.length > 0 ? (
    <div className="space-y-2 mb-4">{banners}</div>
  ) : null;
};
