import { Form, useTranslate } from "ra-core";
import type { ReactNode } from "react";
import type { FieldValues } from "react-hook-form";
import { MemoryRouter } from "react-router";
import { TextInput } from "@/components/admin/text-input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { LoginLayout } from "@/components/atomic-crm/login/LoginLayout";
import {
  validateClientConfig,
  type ClientIdentifiers,
  type GoogleClientConfig,
} from "@/components/atomic-crm/providers/googleSheets/clientConfig";

// These screens render before the CRM, inside the I18nContextProvider of App.tsx

/**
 * The login page layout of the Supabase edition.
 * Its router is for ra-core's Form, which reads the location: these screens
 * render before the CRM's router.
 */
export const GateLayout = ({ children }: { children: ReactNode }) => {
  const translate = useTranslate();
  return (
    <MemoryRouter>
      <LoginLayout tagline={translate("crm.google_sheets.tagline")}>
        {children}
      </LoginLayout>
    </MemoryRouter>
  );
};

export const LoadingScreen = ({ message }: { message: string }) => (
  <GateLayout>
    <div className="flex flex-col items-center gap-4 text-muted-foreground">
      <Spinner size="large" />
      {message}
    </div>
  </GateLayout>
);

export const ErrorMessage = ({ children }: { children?: ReactNode }) =>
  children ? (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  ) : null;

const ClientInfo = ({
  client,
  onChangeClient,
}: {
  client: GoogleClientConfig;
  onChangeClient: () => void;
}) => {
  const translate = useTranslate();
  return (
    <p className="text-center text-sm text-muted-foreground">
      {client.source === "custom" ? (
        <>
          {translate("crm.google_sheets.client.using_own_project", {
            project_number: client.projectNumber,
          })}{" "}
          <button type="button" className="underline" onClick={onChangeClient}>
            {translate("crm.google_sheets.client.change")}
          </button>
        </>
      ) : (
        <button type="button" className="underline" onClick={onChangeClient}>
          {translate("crm.google_sheets.client.use_own_project")}
        </button>
      )}
    </p>
  );
};

export const SignInScreen = ({
  client,
  onSignIn,
  onChangeClient,
  error,
}: {
  client: GoogleClientConfig;
  onSignIn: () => void;
  onChangeClient: () => void;
  error?: string;
}) => {
  const translate = useTranslate();
  return (
    <GateLayout>
      <div className="text-center space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          {translate("crm.google_sheets.sign_in.title")}
        </h1>
        <p className="text-sm text-muted-foreground">
          {translate("crm.google_sheets.sign_in.description")}
        </p>
      </div>
      <Button className="w-full" onClick={onSignIn}>
        {translate("crm.google_sheets.sign_in.button")}
      </Button>
      <ErrorMessage>{error}</ErrorMessage>
      <ClientInfo client={client} onChangeClient={onChangeClient} />
    </GateLayout>
  );
};

/**
 * Advanced mode: an organization enters the identifiers of its own Google Cloud
 * project, to get its own API quota and, with a Workspace "Internal" audience,
 * restrict sign-in to its accounts.
 */
export const CustomClientForm = ({
  initialValues,
  onSave,
  onUseDefault,
}: {
  initialValues?: Partial<GoogleClientConfig>;
  onSave: (values: Omit<GoogleClientConfig, "source">) => void;
  /** Undefined when there is no default client to go back to */
  onUseDefault?: () => void;
}) => {
  const translate = useTranslate();
  return (
    <GateLayout>
      <div className="text-center space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          {translate("crm.google_sheets.client.use_own_project")}
        </h1>
        <p className="text-sm text-muted-foreground">
          {translate("crm.google_sheets.client.description")}{" "}
          <a
            className="underline"
            href="https://marmelab.com/atomic-crm/doc/developers/google-sheets-own-project/"
            target="_blank"
            rel="noreferrer"
          >
            {translate("crm.google_sheets.client.setup_guide")}
          </a>
        </p>
      </div>
      <Form
        className="space-y-4"
        defaultValues={initialValues}
        validate={(values) => validateClientConfig(values as ClientIdentifiers)}
        onSubmit={(values: FieldValues) => {
          // initialValues may carry the source of the current client
          const { clientId, apiKey, projectNumber } =
            values as ClientIdentifiers;
          onSave({ clientId, apiKey, projectNumber });
        }}
        noValidate
      >
        <TextInput
          source="clientId"
          label="crm.google_sheets.client.client_id"
          placeholder={translate(
            "crm.google_sheets.client.client_id_placeholder",
          )}
        />
        <TextInput
          source="apiKey"
          label="crm.google_sheets.client.api_key"
          placeholder={translate(
            "crm.google_sheets.client.api_key_placeholder",
          )}
        />
        <TextInput
          source="projectNumber"
          label="crm.google_sheets.client.project_number"
          placeholder={translate(
            "crm.google_sheets.client.project_number_placeholder",
          )}
        />
        <p className="text-xs text-muted-foreground">
          {translate("crm.google_sheets.client.origin_hint", {
            origin: window.location.origin,
          })}
        </p>
        <Button type="submit" className="w-full">
          {translate("crm.google_sheets.client.save")}
        </Button>
        {onUseDefault ? (
          <Button
            type="button"
            variant="ghost"
            className="w-full"
            onClick={onUseDefault}
          >
            {translate("crm.google_sheets.client.use_default")}
          </Button>
        ) : null}
      </Form>
    </GateLayout>
  );
};

/**
 * Asks before using the Google project of an invitation link: the project
 * gets access to the CRM files the user opens with it, so a link from an
 * untrusted sender could hand them over to someone else.
 */
export const InvitedClientScreen = ({
  client,
  onAccept,
  onDecline,
}: {
  client: Omit<GoogleClientConfig, "source">;
  onAccept: () => void;
  onDecline: () => void;
}) => {
  const translate = useTranslate();
  return (
    <GateLayout>
      <div className="text-center space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          {translate("crm.google_sheets.invited_client.title")}
        </h1>
        <p className="text-sm text-muted-foreground">
          {translate("crm.google_sheets.invited_client.description")}
        </p>
      </div>
      <dl className="text-sm space-y-1">
        <div>
          <dt className="text-muted-foreground">
            {translate("crm.google_sheets.client.project_number")}
          </dt>
          <dd className="break-all">{client.projectNumber}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">
            {translate("crm.google_sheets.client.client_id")}
          </dt>
          <dd className="break-all">{client.clientId}</dd>
        </div>
      </dl>
      <Button className="w-full" onClick={onAccept}>
        {translate("crm.google_sheets.invited_client.accept")}
      </Button>
      <Button variant="ghost" className="w-full" onClick={onDecline}>
        {translate("crm.google_sheets.invited_client.decline")}
      </Button>
    </GateLayout>
  );
};

const DEFAULT_CRM_NAME = "Atomic CRM";

export const CrmChooser = ({
  error,
  busy,
  onCreate,
  onOpen,
  onOpenShared,
  onDropInvitation,
  onRetry,
  lastCrm,
  onSignOut,
}: {
  error?: string;
  busy: boolean;
  onCreate: (name: string) => void;
  onOpen: () => void;
  /** Set when an invitation link pre-selects a shared CRM: the only choice then */
  onOpenShared?: () => void;
  /** Drops the invitation, to choose another CRM */
  onDropInvitation: () => void;
  /** Set when the CRM failed to open for a passing reason, e.g. offline */
  onRetry?: () => void;
  /** The CRM the user opened last, offered first */
  lastCrm?: { name: string; onOpen: () => void };
  onSignOut: () => void;
}) => {
  const translate = useTranslate();
  return (
    <GateLayout>
      <div className="text-center space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          {translate(
            onOpenShared
              ? "crm.google_sheets.chooser.title_invited"
              : "crm.google_sheets.chooser.title",
          )}
        </h1>
        <p className="text-sm text-muted-foreground">
          {translate("crm.google_sheets.chooser.description")}
        </p>
      </div>
      {onOpenShared ? (
        <Button className="w-full" disabled={busy} onClick={onOpenShared}>
          {translate("crm.google_sheets.chooser.open_shared")}
        </Button>
      ) : lastCrm ? (
        <Button className="w-full" disabled={busy} onClick={lastCrm.onOpen}>
          {translate("crm.google_sheets.chooser.open_last", {
            name: lastCrm.name,
          })}
        </Button>
      ) : null}
      <ErrorMessage>{error}</ErrorMessage>
      {onRetry ? (
        <Button className="w-full" disabled={busy} onClick={onRetry}>
          {translate("crm.common.retry")}
        </Button>
      ) : null}
      {busy ? <Spinner /> : null}
      {onOpenShared ? (
        // A way out when the CRM of the invitation is gone, or shared with
        // another account
        <Button
          variant="ghost"
          className="w-full"
          disabled={busy}
          onClick={onDropInvitation}
        >
          {translate("crm.google_sheets.chooser.choose_another")}
        </Button>
      ) : (
        <>
          <Form
            className="flex items-end gap-2"
            defaultValues={{ name: DEFAULT_CRM_NAME }}
            onSubmit={(values: FieldValues) =>
              onCreate(values.name?.trim() || DEFAULT_CRM_NAME)
            }
          >
            <TextInput
              source="name"
              label="crm.google_sheets.chooser.create_label"
              className="flex-1"
            />
            <Button
              type="submit"
              variant={onRetry || lastCrm ? "outline" : "default"}
              disabled={busy}
            >
              {translate("crm.google_sheets.chooser.create")}
            </Button>
          </Form>
          <Button
            variant="outline"
            className="w-full"
            disabled={busy}
            onClick={onOpen}
          >
            {translate("crm.google_sheets.chooser.open_existing")}
          </Button>
        </>
      )}
      <Button variant="ghost" className="w-full" onClick={onSignOut}>
        {translate("crm.google_sheets.sign_out")}
      </Button>
    </GateLayout>
  );
};

export const BlockedScreen = ({
  title,
  message,
  onSignOut,
}: {
  title: string;
  message: string;
  onSignOut: () => void;
}) => {
  const translate = useTranslate();
  return (
    <GateLayout>
      <div className="text-center space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="text-sm text-muted-foreground">{message}</p>
      </div>
      <Button variant="outline" className="w-full" onClick={onSignOut}>
        {translate("crm.google_sheets.sign_out")}
      </Button>
    </GateLayout>
  );
};
