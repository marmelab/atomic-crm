import {
  CoreAdminContext,
  ListContextProvider,
  RecordContextProvider,
  ResourceContextProvider,
  useList,
  type AuthProvider,
} from "ra-core";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";

import { testI18nProvider } from "@/components/atomic-crm/providers/commons/i18nProvider";

import { BulkDeleteButton } from "./bulk-delete-button";
import { CreateButton } from "./create-button";
import { DeleteButton } from "./delete-button";
import { EditButton } from "./edit-button";

const record = { id: 1, name: "Acme" };

/** Denies a single action, like a read-only user of the Google Sheets edition */
const createAuthProvider = (deniedAction?: string): AuthProvider => ({
  login: async () => {},
  logout: async () => {},
  checkAuth: async () => {},
  checkError: async () => {},
  canAccess: async ({ action }) => action !== deniedAction,
});

const ListOfRecord = ({ children }: { children: ReactNode }) => {
  const listContext = useList({ data: [record] });
  return (
    <ListContextProvider value={listContext}>{children}</ListContextProvider>
  );
};

const renderButton = (button: ReactNode, deniedAction?: string) =>
  render(
    <CoreAdminContext
      i18nProvider={testI18nProvider}
      authProvider={createAuthProvider(deniedAction)}
    >
      <ResourceContextProvider value="companies">
        <RecordContextProvider value={record}>
          <ListOfRecord>{button}</ListOfRecord>
        </RecordContextProvider>
      </ResourceContextProvider>
    </CoreAdminContext>,
  );

const buttons = [
  {
    name: "CreateButton",
    action: "create",
    role: "link",
    button: <CreateButton />,
  },
  { name: "EditButton", action: "edit", role: "link", button: <EditButton /> },
  {
    name: "DeleteButton",
    action: "delete",
    role: "button",
    button: <DeleteButton />,
  },
  {
    name: "BulkDeleteButton",
    action: "delete",
    role: "button",
    button: <BulkDeleteButton />,
  },
] as const;

describe.each(buttons)("$name", ({ action, role, button }) => {
  it("shows when the user can access the action", async () => {
    const screen = await renderButton(button);

    await expect.element(screen.getByRole(role)).toBeInTheDocument();
  });

  it(`hides when the user can't ${action}`, async () => {
    const screen = await renderButton(button, action);

    await expect.element(screen.getByRole(role)).not.toBeInTheDocument();
  });
});
