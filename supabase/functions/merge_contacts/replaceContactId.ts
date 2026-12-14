// ids may be bigint (int8 from deno-postgres) or number (JSON); normalize before comparing.
export const replaceContactId = (
  contactIds: Array<number | bigint>,
  loserId: number,
  winnerId: number,
): number[] => [
  ...new Set(
    contactIds
      .map((id) => Number(id))
      .filter((id) => id !== loserId)
      .concat(winnerId),
  ),
];
