import { useState } from "react";
import { config } from "@/components/atomic-crm/root/config";
import {
  acceptInvitedClient,
  clearCustomClientConfig,
  declineInvitedClient,
  getInvitedClientConfig,
  resolveClientConfig,
  saveCustomClientConfig,
} from "@/components/atomic-crm/providers/googleSheets/clientConfig";
import { clearStoredTokens } from "@/components/atomic-crm/providers/googleSheets/googleSession";
import { CustomClientForm, InvitedClientScreen } from "./screens";
import { SessionGate } from "./SessionGate";

/**
 * Entry point of the Google Sheets edition: resolves the Google client, signs
 * the user in (SessionGate), lets them pick (or create) a CRM spreadsheet
 * (CrmGate), then renders the CRM (SheetsCrm).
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
    clearStoredTokens();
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
