import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm, stat, utimes } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { Engine, freshState } from "../src/parser/engine.ts";
import * as accounts from "../src/server/accounts.ts";
import { explore, readEdges, totalsOf } from "../src/server/explore.ts";
import { ingestFile } from "../src/server/ingest.ts";
import { alerts, fleet, live } from "../src/server/live.ts";
import { sessions } from "../src/server/queries.ts";
import { totals } from "../src/server/reports.ts";
import { Store } from "../src/server/store.ts";

const base = 1_798_000_000 - (1_798_000_000 % 86400);
const load = (store: Store, name: string, lines: string[]) => {
  const src = store.source(name), e = new Engine(freshState());
  store.apply(src.id, e.feed(lines, () => base), 0, new Uint8Array(), e.state);
};
const stamp = (s: number) => [s / 3600, (s / 60) % 60, s % 60].map((v) => String(Math.floor(v)).padStart(2, "0")).join(":");
/** A log that gathers from `from` to `to`, gaining 10 honey every 15 seconds. */
const playing = (from: number, to: number, start = 0) => {
  const out = [`[${stamp(from)}] INFO: Travelling To: Pine Tree Field`, `[${stamp(from)}] INFO: Gathering: Pine Tree`];
  for (let t = from, i = 0; t <= to; t += 15, i++) { const v = 1000 + (start + i) * 10; out.push(`[${stamp(t)}] DEBUG: Detected Honey: ${v} (${v})`); }
  return out;
};
const H = 3600, at = (s: number) => alertsBase + s;
/** When the first line of a log really was, whatever this PC's time zone. */
let alertsBase = 0;
const begin = (store: Store, first: number) => { alertsBase = Math.min(...sessions(store).map((s) => s.t)) - first; };

test("an outage alerts while it lasts, and stays on the list after", () => {
  const store = new Store(":memory:"), lines = ["[01:00:00] INFO: Starting Macro", ...playing(H + 1, H + 601), `[${stamp(H + 610)}] WARNING: Disconnection Detected`];
  load(store, "a.log", lines); begin(store, H);
  expect(alerts(store, at(H + 700))).toEqual([]); // under three minutes is just a rejoin
  const [now, ...rest] = alerts(store, at(H + 1210));
  expect(rest).toEqual([]);
  expect(now).toMatchObject({ kind: "down", title: "Disconnected", live: true });
  expect(now!.t1 - now!.t).toBeCloseTo(600, 0);

  const back = new Store(":memory:");
  load(back, "a.log", [...lines, `[${stamp(H + 1200)}] INFO: Opening Roblox`, ...playing(H + 1212, H + 1500, 50)]); begin(back, H);
  const after = alerts(back, at(H + 1505));
  expect(after.length).toBe(1);
  expect(after[0]).toMatchObject({ kind: "down", title: "Disconnected", live: false, id: now!.id }); // the same alert, so nobody is told twice
});

test("silence and stuck honey alert, a finished session doesn't", () => {
  const store = new Store(":memory:");
  load(store, "a.log", ["[01:00:00] INFO: Starting Macro", ...playing(H + 1, H + 601)]); begin(store, H);
  expect(alerts(store, at(H + 700))).toEqual([]);
  expect(alerts(store, at(H + 1000)).map((a) => [a.kind, a.live])).toEqual([["silent", true]]);

  const stuck = new Store(":memory:"), same = Array.from({ length: 60 }, (_, i) => `[${stamp(H + 616 + i * 15)}] DEBUG: Detected Honey: 1400 (1400)`);
  load(stuck, "a.log", ["[01:00:00] INFO: Starting Macro", ...playing(H + 1, H + 601), ...same]); begin(stuck, H);
  expect(alerts(stuck, at(H + 1510)).map((a) => [a.kind, a.live])).toEqual([["honey", true]]);

  const done = new Store(":memory:");
  load(done, "a.log", ["[01:00:00] INFO: Starting Macro", ...playing(H + 1, H + 601), `[${stamp(H + 602)}] INFO: Macro Stopped`]); begin(done, H);
  expect(alerts(done, at(H + 5000))).toEqual([]);
});

test("a pause ends when the macro moves again, even if the log never says so", () => {
  const store = new Store(":memory:"), pause = ["[01:00:00] INFO: Starting Macro", ...playing(H + 1, H + 61), `[${stamp(H + 70)}] INFO: Macro Paused`, `[${stamp(H + 70)}] DEBUG: Walk: speed 72.00, remaining: 6.25`, `[${stamp(H + 85)}] DEBUG: Detected Honey: 1050 (1050)`];
  load(store, "a.log", pause); begin(store, H);
  expect(live(store, null, at(H + 86))!.doing).toMatchObject({ kind: "down", detail: "Paused" }); // the last step and honey still coming in don't count
  const back = new Store(":memory:");
  load(back, "a.log", [...pause, `[${stamp(H + 100)}] DEBUG: Key Press: 5`, `[${stamp(H + 400)}] DEBUG: Detected Honey: 1060 (1060)`]); begin(back, H);
  expect(live(back, null, at(H + 401))!.doing).toMatchObject({ kind: "gather", detail: "Pine Tree" });
  expect(alerts(back, at(H + 401))).toEqual([]);
  expect(back.db.query("SELECT t1 - t AS s FROM activity WHERE detail = 'Paused'").get()).toEqual({ s: 30 });
});

test("fleet and live follow each account on its own", () => {
  const store = new Store(":memory:");
  load(store, "a.log", ["[01:00:00] INFO: Starting Macro", ...playing(H + 1, H + 1801)]); begin(store, H);
  accounts.create(store, "Alt");
  const now = at(H + 1810), f = fleet(store, at(0), now), [a, b] = f.accounts;
  expect(a).toMatchObject({ state: "running", doing: { kind: "gather", detail: "Pine Tree" }, today: 1200, pastHour: 1200 });
  expect(a!.minutes.length).toBe(60);
  expect(a!.minutes.reduce((n, m) => n + m.gain, 0)).toBe(a!.pastHour);
  expect(a!.minutes.at(-5)!.kind).toBe("gather");
  expect(b).toMatchObject({ name: "Alt", state: "stopped", heard: null, today: 0 });
  expect(fleet(store, at(0), now + 600).accounts[0]!.state).toBe("silent");

  const l = live(store, null, now)!;
  expect(l).toMatchObject({ id: 1, state: "running", honey: 2200 });
  expect(l.hour!.gain).toBe(1200);
  expect(l.rate).toBeCloseTo(2400, -2); // 10 every 15 seconds
  expect(live(store, 2, now)).toMatchObject({ name: "Alt", hour: null, events: [] });
  expect(live(store, 9, now)).toBeNull();
});

test("explore needs edges in order", () => {
  expect(readEdges("900,1800,3600")).toEqual([900, 1800, 3600]);
  for (const bad of [null, "", "900", "1800,900", "900,900", "900,1000", "900,x", "0,900", Array.from({ length: 101 }, (_, i) => (i + 1) * 900).join()]) expect(readEdges(bad)).toBeNull();
});

test("explore splits play across days and leaves nothing out", () => {
  const store = new Store(":memory:");
  load(store, "a.log", ["[01:00:00] INFO: Starting Macro", ...playing(H + 1, H + 1801), `[${stamp(H + 1802)}] SUCCESS: Bug Killed: Mantis`, `[${stamp(H + 1810)}] WARNING: Disconnection Detected`, `[${stamp(H + 2410)}] INFO: Opening Roblox`, ...playing(H + 2420, H + 2720, 121)]);
  const s = sessions(store)[0]!, first = Math.floor(s.t / 900) * 900, edges = Array.from({ length: 5 }, (_, i) => first + i * 900);
  const e = explore(store, null, edges), t = totals(store, null), sum = (v: number[]) => v.reduce((a, x) => a + x, 0);
  expect(sum(e.honey)).toBe(t.recorded);
  expect(sum(e.playing)).toBeCloseTo(t.playing, 3);
  expect(e.metrics.kills).toEqual([{ name: "Mantis", values: expect.any(Array), total: 1 }]);
  expect(sum(e.metrics.fields[0]!.values)).toBeCloseTo(e.time.gather!, 3);
  expect(totalsOf(e)).toMatchObject({ honey: t.recorded, sessions: 1 });
  expect(totalsOf(explore(store, null, [first - 900, first]))).toBeNull(); // nothing recorded is not zero
  accounts.create(store, "Alt");
  expect(sum(explore(store, 2, edges).honey)).toBe(0);
});

const sample = join(homedir(), "Downloads/2026-12-22-21-0424-14136.log");
test.skipIf(!existsSync(sample))("the sample log adds up in Explore, by day and by hour", async () => {
  const store = new Store(":memory:");
  await ingestFile(store, sample);
  const all = sessions(store), from = Math.floor(Math.min(...all.map((s) => s.t)) / H) * H, to = Math.ceil(Math.max(...all.map((s) => s.t1)) / H) * H, t = totals(store, null);
  for (const step of [H, 6 * H]) {
    const edges = [from]; while (edges.at(-1)! < to) edges.push(edges.at(-1)! + step);
    const e = explore(store, null, edges), total = (m: { total: number }[]) => m.reduce((a, x) => a + x.total, 0), n = (c: { n: number }[]) => c.reduce((a, x) => a + x.n, 0);
    expect(e.honey.reduce((a, v) => a + v, 0)).toBe(t.recorded);
    expect(total(e.metrics.kills)).toBe(n(t.kills));
    expect(total(e.metrics.quests)).toBe(n(t.quests));
    expect(total(e.metrics.collected)).toBe(n(t.collected));
    expect(total(e.metrics.planters)).toBe(n(t.planters));
  }
});

test.skipIf(!existsSync(sample))("replaying the real 2:52 PM outage alerts three minutes in, by its right name", async () => {
  const lines = (await Bun.file(sample).text()).split(/\r?\n/), end = lines.findIndex((l) => l.startsWith("[19:52:") && l.includes("Disconnection Detected"));
  const dir = await mkdtemp(join(tmpdir(), "cobalt-replay-")), file = join(dir, basename(sample)), { atime, mtime } = await stat(sample), store = new Store(":memory:");
  try {
    await Bun.write(file, lines.slice(0, end + 1).join("\n") + "\n"); await utimes(file, atime, mtime);
    await ingestFile(store, file);
  } finally { await rm(dir, { recursive: true, force: true }); }
  // The macro paused for 26 seconds and then found it was disconnected, which is one outage.
  const start = alerts(store, sessions(store)[0]!.t1 + 1000)[0]!.t, now = (after: number) => alerts(store, start + after).filter((a) => a.live).map((a) => a.title);
  expect(now(179)).toEqual([]);
  expect(now(181)).toEqual(["Disconnected"]);
});
