import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Engine, freshState } from "../src/parser/engine.ts";
import * as accounts from "../src/server/accounts.ts";
import { ingestFile } from "../src/server/ingest.ts";
import { sessions } from "../src/server/queries.ts";
import { graphs, steps, totals } from "../src/server/reports.ts";
import { Store } from "../src/server/store.ts";

const base = 1_798_000_000 - (1_798_000_000 % 86400);
const load = (store: Store, name: string, lines: string[]) => {
  const src = store.source(name), e = new Engine(freshState());
  store.apply(src.id, e.feed(lines, () => base), 0, new Uint8Array(), e.state);
};

test("kills keep their field, quests their giver, stacks reset when an ability fires", () => {
  const store = new Store(":memory:");
  load(store, "a.log", [
    "[01:00:00] INFO: Starting Macro",
    "[01:00:01] INFO: Travelling To: Kill Mantis in Pine Tree (Polar Bear)", "[01:00:05] SUCCESS: Bug Killed: Mantis",
    "[01:00:06] INFO: Travelling To: Pine Tree Field", "[01:00:07] SUCCESS: Bug Killed: Rhino Beetle",
    "[01:00:08] INFO: Travelling To: Convert At Hive", "[01:00:09] SUCCESS: Bug Killed: Spider",
    "[01:00:10] INFO: Receiving Quest: Polar Bear", "[01:00:11] SUCCESS: Quest Received: Pumpkin Pie",
    "[01:00:12] [Ability] INFO: Pop Star: stack 28 -> 29", "[01:00:13] [Ability] INFO: Pop Star: stack 29 -> -1 (activated)",
  ]);
  const t = totals(store, null);
  expect(t.kills.map((k) => [k.a, k.b])).toEqual([["Mantis", "Pine Tree"], ["Rhino Beetle", "Pine Tree"], ["Spider", null]]);
  expect(t.quests).toEqual([{ a: "Polar Bear", b: "Pumpkin Pie", n: 1 }]);
  expect(store.db.query("SELECT v FROM stack ORDER BY t").all()).toEqual([{ v: 29 }, { v: 0 }]);
});

test("a reading holds until the next one, but not through a long silence", () => {
  expect(steps([{ t: 0, v: 3 }, { t: 100, v: 3 }, { t: 200, v: 5 }], 50, 1000)).toEqual([{ t: 50, t1: 200, v: 3 }, { t: 200, t1: 500, v: 5 }]);
  expect(steps([{ t: 0, v: 3 }], 0, 1000, [{ t: 120 }])).toEqual([{ t: 0, t1: 120, v: 3 }]);
});

test("accounts keep their own sessions and cannot be deleted while they have any", () => {
  const store = new Store(":memory:");
  load(store, "a.log", ["[01:00:00] INFO: Starting Macro", "[01:00:15] DEBUG: Detected Honey: 100 (100)", "[01:00:30] DEBUG: Detected Honey: 105 (105)"]);
  expect(accounts.create(store, "Alt")).toBeNull();
  expect(accounts.create(store, " alt ")).toContain("already");
  expect(accounts.move(store, 1, 2)).toBeNull();
  expect([totals(store, 1).honey, totals(store, 2).honey, totals(store, null).honey]).toEqual([0, 5, 5]);
  expect(accounts.remove(store, 2)).toContain("Move its sessions");
  expect(accounts.remove(store, 1)).toBeNull();
  load(store, "a.log", ["[02:00:00] INFO: Starting Macro"]); // new sessions follow the log's account
  expect(sessions(store)[0]!.account).toBe(2);
});

// Runs only where the sample log is present.
const sample = join(homedir(), "Downloads/2026-12-22-21-0424-14136.log");
test.skipIf(!existsSync(sample))("the sample log adds up everywhere", async () => {
  const store = new Store(":memory:");
  await ingestFile(store, sample);
  const long = sessions(store).find((s) => s.t1 - s.t > HOUR)!;
  expect(long.before + long.gain).toBe(13_099_189_569_489);
  const t = totals(store, null);
  expect(t.honey).toBe(13_099_189_569_489 + 12_572);
  const g = graphs(store, null, null, null);
  expect(g.hours.reduce((a, h) => a + h.gain, 0)).toBe(t.recorded);
  let sum = 0;
  for (const h of g.hours.filter((x) => x.secs)) { const r = graphs(store, null, h.t, null).hour!; expect(r.gain).toBe(h.gain); sum += r.gain; }
  expect(sum).toBe(t.recorded);
});
const HOUR = 3600;
