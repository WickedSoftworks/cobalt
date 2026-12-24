import { describe, expect, test } from "bun:test";
import { Engine, freshState, parseShort, type Op } from "../src/parser/engine.ts";
import { redact } from "../src/parser/redact.ts";
import { Store } from "../src/server/store.ts";
import { ingestBuffer, findResume, sourceName } from "../src/server/ingest.ts";
import { coverage, overview, sessions } from "../src/server/queries.ts";

const midnight = 1_798_000_000 - (1_798_000_000 % 86400);
const feed = (lines: string[]) => new Engine(freshState()).feed(lines, () => midnight);
const of = <K extends Op["op"]>(ops: Op[], k: K) => ops.filter((o) => o.op === k) as Extract<Op, { op: K }>[];
const honey = (t: string, v: number) => `[${t}] DEBUG: Detected Honey: ${v} (${v})`;
const iso = (secs: number) => new Date((midnight + secs) * 1000).toISOString().replace(".000Z", "Z");

describe("clock", () => {
  test("midnight adds a day", () => {
    const h = of(feed([honey("23:59:50", 1000), honey("00:00:05", 1001)]), "honey");
    expect(h[1]!.t - h[0]!.t).toBe(15);
  });
  test("a clock corrected by 8 hours moves the earlier lines, not the later ones", () => {
    const anchor = `[13:00:00] [Ability] INFO: Pulse detected Pop Star duration_s=60 until=${iso(13 * 3600 + 60)}`;
    const ops = feed([honey("19:56:23", 1000), honey("11:56:58", 1001), anchor]);
    expect(of(ops, "shift")).toEqual([{ op: "shift", by: -28800 }]);
    const [a, b] = of(ops, "honey");
    expect(b!.t - (a!.t - 28800)).toBe(35);
  });
  test("a first line cut in half still parses", () => {
    expect(of(feed([honey("05:00:00", 5).slice(1)]), "honey").length).toBe(1);
  });
});

describe("honey", () => {
  test("one misread number is dropped", () => {
    const h = of(feed([honey("01:00:00", 1000), honey("01:00:15", 10), honey("01:00:30", 1010)]), "honey");
    expect(h.map((x) => x.gain)).toEqual([0, 10]);
  });
  test("spending honey is not negative income", () => {
    const h = of(feed([honey("01:00:00", 1000), honey("01:00:15", 400), honey("01:00:30", 401), honey("01:00:45", 405)]), "honey");
    expect(h.map((x) => x.gain)).toEqual([0, 0, 4]);
  });
  test("a restart with a different total is a new session, not a loss", () => {
    const ops = feed([honey("01:00:00", 9000), "[01:00:05] INFO: Macro Stopped",
      "[01:00:06] DEBUG: computeSessionTotal: using initialHoney, current=9000 - initial=1 = session=8999",
      "[01:00:10] INFO: Starting Macro", honey("01:00:20", 100), honey("01:00:35", 103)]);
    expect(of(ops, "session-start").length).toBe(2);
    expect(of(ops, "honey").map((x) => x.gain)).toEqual([0, 0, 3]);
  });
  test("short numbers", () => { expect(parseShort("128.5B")).toBe(128.5e9); expect(parseShort("nope")).toBeNull(); });
});

test("private links, tokens and names are hidden", () => {
  const s = redact(String.raw`roblox://placeId=1&linkCode=16115 https://discord.com/api/webhooks/1/abc token=xyz C:\Users\someone\x 10.0.0.1`);
  for (const secret of ["16115", "abc", "xyz", "someone", "10.0.0.1"]) expect(s).not.toContain(secret);
});

test("overlapping triggers count once", () => {
  expect(coverage([{ t: 0, t1: 45 }, { t: 30, t1: 75 }, { t: 100, t1: 145 }], 120)).toBe(95);
});

describe("following a log", () => {
  const text = (n: number) => Array.from({ length: n }, (_, i) => honey(`02:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`, 1000 + i) + "\n").join("");
  test("reads only new lines, and finds its place after the log is trimmed", () => {
    const store = new Store(":memory:");
    const first = Buffer.from(text(100));
    ingestBuffer(store, "a.log", first, 0, midnight * 1000);
    const trimmed = Buffer.from(text(150)).subarray(2000); // oldest lines gone
    const at = findResume(trimmed, store.source("a.log").tail!)!;
    expect(ingestBuffer(store, "a.log", trimmed.subarray(at), at, midnight * 1000)).toBe(50);
    const s = sessions(store);
    expect(s.length).toBe(1);
    expect(s[0]!.gain).toBe(149);
    expect(overview(store, s[0]!.id)!.honeyNow!.v).toBe(1149);
  });
  test("an unfinished last line waits", () => {
    const store = new Store(":memory:");
    expect(ingestBuffer(store, "a.log", Buffer.from(text(2) + "[02:00:0"), 0, midnight * 1000)).toBe(2);
  });
  test("a second download is the same log", () => expect(sourceName("C:\\x\\2026-a (1).log")).toBe("2026-a.log"));
});

test("Cobalt Link and the server hide the same things", async () => {
  const cases = (await Bun.file(import.meta.dir + "/redact.json").json()) as [string, string][];
  for (const [line, hidden] of cases) {
    expect(redact(line)).toBe(hidden);
    expect(redact(hidden)).toBe(hidden); // doing it twice changes nothing
  }
});
