// @vitest-environment node
import { describe, expect, it } from "vitest";
import { replaceContactId } from "./replaceContactId";

describe("replaceContactId", () => {
  it("drops a bigint loser id that !== would keep, and adds the winner", () => {
    // deno-postgres decodes int8[] as bigint; loserId from JSON is a number.
    expect(replaceContactId([7n, 8n], 7, 9)).toEqual([8, 9]);
  });

  it("does not list the winner twice when it is already stored as a bigint", () => {
    expect(replaceContactId([7n, 9n, 8n], 7, 9)).toEqual([9, 8]);
  });

  it("still replaces a number id and keeps the other ids in order", () => {
    expect(replaceContactId([4, 7, 8], 7, 3)).toEqual([4, 8, 3]);
  });
});
