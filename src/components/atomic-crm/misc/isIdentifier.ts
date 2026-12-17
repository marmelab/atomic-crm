import type { Identifier } from "ra-core";

/** False for a missing or empty id. 0 is an id: the demo user's. */
export const isIdentifier = (id?: Identifier | null): id is Identifier =>
  id != null && id !== "";
