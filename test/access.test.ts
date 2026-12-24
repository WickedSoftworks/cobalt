import { expect, test } from "bun:test";
import { allowed, isPublic } from "../src/server/access.ts";
const local = (h: Record<string, string>) => allowed(new Headers(h), "local");
const tailnet = (h: Record<string, string>) => allowed(new Headers(h), "outside");
test("this PC", () => {
  expect(local({ host: "localhost:4747", origin: "http://localhost:4747" })).toBe(true);
  expect(local({ host: "evil.test:4747" })).toBe(false);
  expect(local({ host: "localhost:4747", origin: "http://evil.test" })).toBe(false);
});
test("other devices", () => {
  for (const host of ["pc:4747", "PC:4747", "pc.tail1.ts.net:4747", "pc.tail1.ts.net.:4747", "100.101.102.103:4747", "[fd7a:115c:a1e0::1234:5678]:4747"]) {
    expect(tailnet({ host, origin: `http://${host.toLowerCase()}` })).toBe(true);
  }
  for (const host of ["evil.test:4747", "localhost:4747", "192.168.1.5:4747", "100.1.2.3:4747"]) expect(tailnet({ host })).toBe(false);
  expect(tailnet({ host: "pc:4747", origin: "http://evil.test" })).toBe(false);
});
test("telling the public address from someone's own Cobalt", () => {
  const at = (h: Record<string, string>, host: string | null = "cobalt.example.com") => isPublic(new Headers(h), host);
  for (const host of ["cobalt.example.com", "Cobalt.Example.com"]) expect(at({ host })).toBe(true);
  expect(at({ host: "pc:4747", "x-forwarded-for": "203.0.113.1" })).toBe(true); // a proxy that changes the name
  expect(at({ host: "pc:4747", "cf-connecting-ip": "203.0.113.1" })).toBe(true);
  for (const host of ["localhost:4747", "pc:4747", "100.101.102.103:4747"]) { expect(at({ host })).toBe(false); expect(at({ host, "x-forwarded-for": "100.101.102.103" }, null)).toBe(false); }
  expect(at({ host: "pc.tail1.ts.net", "tailscale-funnel-request": "?1" }, null)).toBe(true);
});
