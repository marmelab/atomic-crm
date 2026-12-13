// contact_ids is bigint[]. deno-postgres decodes int8 as bigint, while
// loserId and winnerId come from JSON as numbers. 7n !== 7, so the loser
// stayed on the deal. Compare the numeric values, as one type, so Set can
// also drop a winner that is already listed.
export const replaceContactId = (
  contactIds: Array<number | bigint>,
  loserId: number | bigint,
  winnerId: number | bigint,
): number[] => {
  const loser = Number(loserId);
  const winner = Number(winnerId);
  return [
    ...new Set(
      contactIds
        .map((id) => Number(id))
        .filter((id) => id !== loser)
        .concat(winner),
    ),
  ];
};
