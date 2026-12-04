import { useTranslate } from "ra-core";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import {
  defaultDarkModeLogo,
  defaultTitle,
} from "@/components/atomic-crm/root/defaultConfiguration";
import type { GoogleClientConfig } from "@/components/atomic-crm/providers/googleSheets/clientConfig";

// These screens render before the CRM, inside the I18nContextProvider of App.tsx

/** Same split layout as the login page of the Supabase edition */
export const GateLayout = ({ children }: { children: ReactNode }) => {
  const translate = useTranslate();
  return (
    <div className="min-h-screen flex">
      <div className="relative grid w-full lg:grid-cols-2">
        <div className="relative hidden h-full flex-col bg-muted p-10 text-white dark:border-r lg:flex">
          <div className="absolute inset-0 bg-zinc-900" />
          <div className="relative z-20 flex items-center text-lg font-medium">
            <img className="h-6 mr-2" src={defaultDarkModeLogo} alt="" />
            {defaultTitle}
          </div>
          <p className="relative z-20 mt-auto text-sm text-zinc-400">
            {translate("crm.google_sheets.tagline")}
          </p>
        </div>
        <div className="flex flex-col justify-center w-full p-4 lg:p-8">
          <div className="w-full space-y-6 lg:mx-auto lg:w-[380px]">
            {children}
          </div>
        </div>
      </div>
    </div>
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

const CLIENT_ID_PATTERN = /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/;
const API_KEY_PATTERN = /^AIza[\w-]{35}$/;
const PROJECT_NUMBER_PATTERN = /^\d+$/;

/** Returns the message key of each invalid field */
const validateClientConfig = (values: {
  clientId: string;
  apiKey: string;
  projectNumber: string;
}) => ({
  clientId: CLIENT_ID_PATTERN.test(values.clientId)
    ? undefined
    : "crm.google_sheets.client.invalid_client_id",
  apiKey: API_KEY_PATTERN.test(values.apiKey)
    ? undefined
    : "crm.google_sheets.client.invalid_api_key",
  projectNumber: PROJECT_NUMBER_PATTERN.test(values.projectNumber)
    ? undefined
    : "crm.google_sheets.client.invalid_project_number",
});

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
  const [values, setValues] = useState({
    clientId: initialValues?.clientId ?? "",
    apiKey: initialValues?.apiKey ?? "",
    projectNumber: initialValues?.projectNumber ?? "",
  });
  const [submitted, setSubmitted] = useState(false);
  const errors = validateClientConfig(values);
  const fields = [
    { name: "clientId", label: "crm.google_sheets.client.client_id" },
    { name: "apiKey", label: "crm.google_sheets.client.api_key" },
    { name: "projectNumber", label: "crm.google_sheets.client.project_number" },
  ] as const;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (Object.values(errors).some(Boolean)) return;
    onSave({
      clientId: values.clientId.trim(),
      apiKey: values.apiKey.trim(),
      projectNumber: values.projectNumber.trim(),
    });
  };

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
      <form className="space-y-4" onSubmit={handleSubmit} noValidate>
        {fields.map(({ name, label }) => (
          <div key={name} className="space-y-1">
            <Label htmlFor={name}>{translate(label)}</Label>
            <Input
              id={name}
              value={values[name]}
              aria-invalid={submitted && !!errors[name]}
              onChange={(event) =>
                setValues({ ...values, [name]: event.target.value })
              }
            />
            {submitted && errors[name] ? (
              <ErrorMessage>{translate(errors[name])}</ErrorMessage>
            ) : null}
          </div>
        ))}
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
      </form>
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

export const CrmChooser = ({
  invited,
  error,
  busy,
  onCreate,
  onOpen,
  onSignOut,
}: {
  /** True when an invitation link pre-selects a shared CRM */
  invited: boolean;
  error?: string;
  busy: boolean;
  onCreate: (name: string) => void;
  onOpen: () => void;
  onSignOut: () => void;
}) => {
  const translate = useTranslate();
  const [name, setName] = useState("Atomic CRM");
  return (
    <GateLayout>
      <div className="text-center space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          {translate(
            invited
              ? "crm.google_sheets.chooser.title_invited"
              : "crm.google_sheets.chooser.title",
          )}
        </h1>
        <p className="text-sm text-muted-foreground">
          {translate("crm.google_sheets.chooser.description")}
        </p>
      </div>
      {invited ? (
        <Button className="w-full" disabled={busy} onClick={onOpen}>
          {translate("crm.google_sheets.chooser.open_shared")}
        </Button>
      ) : null}
      <ErrorMessage>{error}</ErrorMessage>
      {busy ? <Spinner /> : null}
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          onCreate(name.trim() || "Atomic CRM");
        }}
      >
        <Label htmlFor="crm-name">
          {translate("crm.google_sheets.chooser.create_label")}
        </Label>
        <div className="flex gap-2">
          <Input
            id="crm-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Button
            type="submit"
            variant={invited ? "outline" : "default"}
            disabled={busy}
          >
            {translate("crm.google_sheets.chooser.create")}
          </Button>
        </div>
      </form>
      {invited ? null : (
        <Button
          variant="outline"
          className="w-full"
          disabled={busy}
          onClick={onOpen}
        >
          {translate("crm.google_sheets.chooser.open_existing")}
        </Button>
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
