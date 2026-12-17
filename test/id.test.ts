import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import { newId } from "../src/id";

const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("newId", () => {
  it("uses randomUUID where the browser has it", () => {
    expect(newId({ randomUUID: () => "a-b-c-d-e", getRandomValues: (b) => webcrypto.getRandomValues(b) })).toBe("a-b-c-d-e");
  });

  it("builds a v4 UUID without randomUUID, as on plain HTTP away from localhost", () => {
    const insecure = { getRandomValues: (b: Uint8Array<ArrayBuffer>) => webcrypto.getRandomValues(b) };
    const ids = Array.from({ length: 50 }, () => newId(insecure));
    for (const id of ids) expect(id).toMatch(uuidV4);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
