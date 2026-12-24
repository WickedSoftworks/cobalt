import { expect, test } from "bun:test";
import { allowed } from "../src/server/access.ts";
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
