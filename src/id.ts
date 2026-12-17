// crypto.randomUUID only exists in secure contexts (HTTPS or localhost), so the app
// opened over plain HTTP on another host has to build the id from getRandomValues,
// which every context has.
type Random = { randomUUID?: () => string; getRandomValues: (b: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer> };

export function newId(c: Random = crypto): string {
  if (typeof c.randomUUID === "function") return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40; // version 4
  b[8] = (b[8]! & 0x3f) | 0x80; // RFC 4122 variant
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
