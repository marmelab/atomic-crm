import type { OfferType } from "../types";

// What Leif reads for each kind of offering. Exhaustive by construction:
// `Record<OfferType, string>` means widening OfferType breaks the build
// here until this map is updated, which is how `membership` was caught
// everywhere it needed a word rather than in production.
export const offerTypeLabels: Record<OfferType, string> = {
  individual: "Individual",
  group: "Group",
  // The Practice: an ongoing community, not a programme with an end.
  membership: "Membership",
};
