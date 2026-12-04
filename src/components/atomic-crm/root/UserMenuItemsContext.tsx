import { createContext, useContext, type ReactNode } from "react";

/** An extra action of the user menu, e.g. "Switch CRM" in the Google Sheets edition */
export interface UserMenuItem {
  /** A translation key, or a plain text */
  label: string;
  icon: ReactNode;
  onClick: () => void;
}

export const UserMenuItemsContext = createContext<UserMenuItem[]>([]);

export const useUserMenuItems = () => useContext(UserMenuItemsContext);
