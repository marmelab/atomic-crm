import fakeRestDataProvider from "ra-data-fakerest";

import { createInMemoryDataProvider } from "../commons/inMemory/createInMemoryDataProvider";
import type { CrmDataProvider } from "../types";
import {
  authProvider as defaultAuthProvider,
  USER_STORAGE_KEY,
} from "./authProvider";
import generateData from "./dataGenerator";
import type { Db } from "./dataGenerator/types";

export interface CreateFakeRestDataProviderOptions {
  db?: Db;
  latency?: number;
  authProvider?: Pick<typeof defaultAuthProvider, "getIdentity">;
  silent?: boolean;
}

export const createDataProvider = ({
  db = generateData(),
  latency = 300,
  authProvider,
  silent = false,
}: CreateFakeRestDataProviderOptions = {}): CrmDataProvider =>
  createInMemoryDataProvider({
    baseDataProvider: fakeRestDataProvider(db, !silent, latency),
    getIdentity: async () =>
      authProvider?.getIdentity?.() ?? defaultAuthProvider.getIdentity?.(),
    // Since the current user is stored in localStorage in fakerest authProvider
    // we need to update it to keep information up to date in the UI
    onCurrentSaleSaved: (sale) =>
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(sale)),
  });

export const dataProvider = createDataProvider();
