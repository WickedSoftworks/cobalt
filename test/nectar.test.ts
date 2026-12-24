import { expect, test } from "bun:test";
import { Engine, freshState } from "../src/parser/engine.ts";
import { growSecs, learn, level, nectar } from "../src/server/nectar.ts";
import { planters } from "../src/server/queries.ts";
import { totals } from "../src/server/reports.ts";
import { Store } from "../src/server/store.ts";

test("the field picks the nectar and the planter its amount", () => {
  expect(nectar("Petal Planter", "Dandelion", 100, null)).toEqual({ kind: "Comforting", growth: 1, read: true, hours: 21, full: 21 });
  expect(nectar("Festive Planter", "Rose", 100, null)!.hours).toBe(12); // players report about 12 hours
  expect(nectar("Heat-Treated Planter", "Pepper Patch", 50, null)).toMatchObject({ kind: "Invigorating", hours: expect.closeTo(8.4) });
  expect(nectar("The Planter Of Plenty", "Mountain Top Field", 100, null)!.hours).toBe(24);
  expect(nectar("Red Clay Planter", "Rose", 90, null)!.hours).toBeCloseTo(5.4); // no bonus for this nectar
  expect(nectar("Hydroponic Planter", "Blue Flower", null, null)).toMatchObject({ kind: "Refreshing", hours: null });
  expect(nectar("Petal Planter", null, 50, null)).toBeNull();
  expect(nectar("New Planter", "Rose", 50, null)).toBeNull();
});

test("growing time alone predicts the growth the macro read", () => {
  // Hours and readings from a real log, in fields that weren't tired.
  for (const [planter, field, hours, read] of [
    ["Pesticide Planter", "Spider", 3.3, 50], ["Petal Planter", "Sunflower", 3.3, 32], ["Petal Planter", "Dandelion", 3.6, 36],
    ["Petal Planter", "Sunflower", 3.9, 38], ["Red Clay Planter", "Rose", 4.4, 90],
  ] as const) expect(Math.abs(nectar(planter, field, null, hours * 3600)!.growth! * 100 - read)).toBeLessThan(3);
  expect(nectar("Paper Planter", "Rose", null, 1e6)!.growth).toBe(1);
});

test("sipping and offline growth are learned from harvests that were read", () => {
  const h = 3600, r = (planter: string, field: string, read: number, ground: number, away: number, gathered: number) => ({ grows: growSecs(planter, field)!, read, ground: ground * h, away: away * h, gathered: gathered * h });
  expect(learn([])).toEqual({ offline: false, sip: null });
  // From a real log: an hour offline still counted, and gathering in Pine Tree sped up both planters there.
  const petal = r("Petal Planter", "Sunflower", 21, 2.18, 1.09, 0), blue = r("Blue Clay Planter", "Pine Tree", 93, 2.19, 0, 1.51), hydro = r("Hydroponic Planter", "Pine Tree", 46, 2.2, 1.09, 0.88);
  expect(learn([petal])).toEqual({ offline: true, sip: null });
  expect(learn([{ ...petal, read: 10 }]).offline).toBe(false);
  // Each one predicts the other from its own rate.
  for (const [from, to] of [[blue, hydro], [hydro, blue]] as const) {
    const { sip } = learn([petal, from]);
    expect(Math.abs(Math.min(1, (to.ground + to.gathered * sip!) / to.grows) * 100 - to.read)).toBeLessThan(8);
  }
  expect(learn([petal, { ...blue, read: 100 }]).sip).toBeNull(); // full: no telling when it got there
  expect(learn([petal, { ...blue, read: 20 }]).sip).toBe(0);
});

test("nectar runs down in real time and stops at 24 hours", () => {
  const h = 3600;
  expect(level([], 100 * h)).toBe(0);
  expect(level([{ t: 0, hours: 10 }], 4 * h)).toBe(6);
  expect(level([{ t: 0, hours: 10 }, { t: 12 * h, hours: 3 }], 13 * h)).toBe(2);
  expect(level([{ t: 0, hours: 20 }, { t: h, hours: 20 }], h)).toBe(24);
  expect(level([{ t: 5 * h, hours: 10 }], h)).toBe(0);
});

test("disconnected time doesn't grow a planter, and a replanted one isn't counted", () => {
  const store = new Store(":memory:"), base = 1_798_000_000 - (1_798_000_000 % 86400);
  const feed = (lines: string[]) => { const s = store.source("a.log"), e = new Engine(freshState()); store.apply(s.id, e.feed(lines, () => base), 0, new Uint8Array(), e.state); };
  feed(["[01:00:00] INFO: Starting Macro", "[01:00:10] INFO: Travelling To: Planting Plastic Planter (Rose)", "[01:00:20] INFO: Planted: Plastic Planter",
    "[01:30:20] DEBUG: Detected Honey: 100 (100)", "[02:00:20] INFO: Travelling To: Harvesting Plastic Planter (Rose)", "[02:00:20] INFO: Harvesting: Plastic Planter", "[02:00:20] INFO: Harvested: Plastic Planter",
    "[02:00:30] INFO: Travelling To: Planting Candy Planter (Clover)", "[02:00:30] INFO: Planted: Candy Planter", "[02:00:40] INFO: Travelling To: Planting Candy Planter (Clover)", "[02:00:40] INFO: Planted: Candy Planter"]);
  const plastic = () => planters(store, null).find((p) => p.planter === "Plastic Planter")!;
  expect(plastic().nectar).toMatchObject({ kind: "Motivating", growth: 0.5, hours: 1, read: false });
  store.db.query("INSERT INTO activity (source, session, t, t1, kind, detail, open) SELECT source, session, t + 600, t + 2400, 'down', 'Disconnected', 0 FROM planter LIMIT 1").run();
  expect(plastic().nectar!.growth).toBe(0.25);
  const n = totals(store, null, base + 3 * 3600 + 20).nectar;
  expect(n.find((k) => k.kind === "Motivating")).toMatchObject({ harvests: 1, gained: 0.5, left: 0 });
  expect(n.find((k) => k.kind === "Invigorating")).toMatchObject({ harvests: 0, gained: 0 });
});
