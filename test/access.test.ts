import { expect, test } from "bun:test";
import { origin } from "../src/server/access.ts";
const who = (h: Record<string, string>) => origin(new Headers(h), 4747);
const via = { "x-forwarded-for": "100.64.10.10" };
test("who may use the server", () => {
  expect(who({ host: "localhost:4747", origin: "http://localhost:4747" })).toBe("local");
  expect(who({ host: "pc.tail1.ts.net:4747", origin: "http://pc.tail1.ts.net:4747", ...via })).toBe("tailnet");
  expect(who({ host: "localhost:4747", ...via })).toBe("tailnet"); // a faked Host does not make a remote device local
  expect(who({ host: "pc:4747", ...via })).toBe("tailnet");
  expect(who({ host: "pc.tail1.ts.net:4747" })).toBe("refused");
  expect(who({ host: "evil.test:4747", ...via })).toBe("refused");
  expect(who({ host: "localhost:4747", origin: "http://evil.test" })).toBe("refused");
});
