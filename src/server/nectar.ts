/**
 * Works out nectar from planters, because the macro's log never mentions it.
 *
 * Hours of nectar = how far the planter grew x its base growing time x its bonus for that nectar.
 * The field decides which nectar it is. Each nectar holds 24 hours and runs down in real time.
 *
 * Fields and nectar bonuses: https://bee-swarm-simulator.fandom.com/wiki/Nectar
 * Growing speeds by field: Natro Macro's planter tables, https://github.com/NatroTeam/NatroMacroDev
 * On a sample log they predict the growth the macro read within 3 points where no bees were sipping.
 * Bees sip while you gather in the planter's field, which grows it faster by an amount that depends on
 * the bees, so `learn` works it out from harvests whose growth was read. The nectar those sips give
 * directly isn't known. Tired fields grow slower and aren't accounted for.
 */
import type { Nectar, NectarKind } from "../shared.ts";

export const KINDS: NectarKind[] = ["Comforting", "Invigorating", "Motivating", "Refreshing", "Satisfying"];
export const CAP = 24;

/** Hours to grow with no bonus, and what the planter does to each nectar. */
const PLANTERS: Record<string, { hours: number; all?: number; bonus?: Partial<Record<NectarKind, number>> }> = {
  paper: { hours: 1, all: 0.75 },
  plastic: { hours: 2 },
  ticket: { hours: 2, all: 2 },
  sticker: { hours: 3, all: 2 },
  candy: { hours: 4, bonus: { Motivating: 1.2 } },
  festive: { hours: 4, all: 3 },
  blueclay: { hours: 6, bonus: { Comforting: 1.2, Refreshing: 1.2 } },
  redclay: { hours: 6, bonus: { Invigorating: 1.2, Satisfying: 1.2 } },
  tacky: { hours: 8, bonus: { Comforting: 1.25, Satisfying: 1.25 } },
  pesticide: { hours: 10, bonus: { Motivating: 1.3, Satisfying: 1.3 } },
  heattreated: { hours: 12, bonus: { Invigorating: 1.4, Motivating: 1.4 } },
  hydroponic: { hours: 12, bonus: { Comforting: 1.4, Refreshing: 1.4 } },
  petal: { hours: 14, bonus: { Comforting: 1.5, Satisfying: 1.5 } },
  ofplenty: { hours: 16, all: 1.5 },
};

/** Each field's nectar, and the planters that grow faster there. */
const FIELDS: Record<string, { kind: NectarKind; speed: Record<string, number> }> = {
  bamboo: { kind: "Comforting", speed: { hydroponic: 1.375, petal: 1.125, pesticide: 1.6, blueclay: 1.1875 } },
  dandelion: { kind: "Comforting", speed: { petal: 1.4235, tacky: 1.5, hydroponic: 1.0485, blueclay: 1.02425, heattreated: 1.028, redclay: 1.014 } },
  pinetree: { kind: "Comforting", speed: { hydroponic: 1.42, petal: 1.08, blueclay: 1.21 } },
  cactus: { kind: "Invigorating", speed: { heattreated: 1.215, redclay: 1.1075, hydroponic: 1.25, blueclay: 1.125, petal: 1.035 } },
  clover: { kind: "Invigorating", speed: { heattreated: 1.17, tacky: 1.5, redclay: 1.085, hydroponic: 1.17, petal: 1.16, blueclay: 1.085 } },
  mountaintop: { kind: "Invigorating", speed: { ofplenty: 1.5, heattreated: 1.25, redclay: 1.125, hydroponic: 1.25, blueclay: 1.125 } },
  pepper: { kind: "Invigorating", speed: { ofplenty: 1.5, heattreated: 1.46, redclay: 1.23, petal: 1.04 } },
  mushroom: { kind: "Motivating", speed: { heattreated: 1.3425, tacky: 1.5, redclay: 1.17125, petal: 1.1575 } },
  rose: { kind: "Motivating", speed: { heattreated: 1.41, redclay: 1.205, petal: 1.09 } },
  spider: { kind: "Motivating", speed: { pesticide: 1.6, petal: 1.5 } },
  stump: { kind: "Motivating", speed: { ofplenty: 1.5, heattreated: 1.03, hydroponic: 1.375, blueclay: 1.1875, petal: 1.095, redclay: 1.015 } },
  blueflower: { kind: "Refreshing", speed: { hydroponic: 1.345, tacky: 1.5, blueclay: 1.1725, petal: 1.155 } },
  coconut: { kind: "Refreshing", speed: { ofplenty: 1.5, candy: 1.5, petal: 1.447, hydroponic: 1.023, blueclay: 1.0115, heattreated: 1.03, redclay: 1.015 } },
  strawberry: { kind: "Refreshing", speed: { pesticide: 1.6, candy: 1.5, heattreated: 1.345, redclay: 1.1725, petal: 1.155 } },
  pineapple: { kind: "Satisfying", speed: { petal: 1.445, candy: 1.5, redclay: 1.015, heattreated: 1.03, hydroponic: 1.025, blueclay: 1.0125 } },
  pumpkin: { kind: "Satisfying", speed: { petal: 1.285, redclay: 1.055, heattreated: 1.11, hydroponic: 1.105, blueclay: 1.0525 } },
  sunflower: { kind: "Satisfying", speed: { petal: 1.3415, tacky: 1.5, redclay: 1.04175, heattreated: 1.0835, hydroponic: 1.075, blueclay: 1.0375 } },
};

const letters = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
const typeOf = (planter: string) => letters(planter).replace(/^the/, "").replace(/planter/, "");
export const fieldKey = (field: string | null) => letters((field ?? "").replace(/ (field|patch|forest)$/i, ""));

/** Seconds to grow fully with nobody sipping, or null for a planter or field that isn't in the tables. */
export function growSecs(planter: string, field: string | null): number | null {
  const type = typeOf(planter), p = PLANTERS[type], f = FIELDS[fieldKey(field)];
  return p && f ? (p.hours * 3600) / (f.speed[type] ?? 1) : null;
}

/** One harvest whose growth the macro read. Times are in seconds. */
export interface Reading { grows: number; read: number; ground: number; away: number; gathered: number }
export interface Habits { /** Planters keep growing while disconnected, as with an Offline Voucher. */ offline: boolean;
  /** Extra seconds of growth for each second of gathering beside the planter. Null until a harvest shows it. */ sip: number | null }

/** What one player's harvests say about how their planters grow. */
export function learn(all: Reading[]): Habits {
  const usable = all.filter((r) => r.read < 100), miss = (r: Reading, secs: number) => Math.abs(Math.min(1, secs / r.grows) - r.read / 100);
  const sum = (of: Reading[], f: (r: Reading) => number) => of.reduce((a, r) => a + f(r), 0);
  const left = usable.filter((r) => r.away >= 600 && r.gathered < 300);
  const offline = left.length > 0 && sum(left, (r) => miss(r, r.ground)) < sum(left, (r) => miss(r, r.ground - r.away));
  const sipped = usable.filter((r) => r.gathered >= 900);
  const extra = sum(sipped, (r) => (r.read / 100) * r.grows - (offline ? r.ground : r.ground - r.away));
  return { offline, sip: sipped.length ? Math.max(0, extra / sum(sipped, (r) => r.gathered)) : null };
}

/**
 * `read` is the growth the macro saw, in percent. Without it, growth comes from `secs`, the time
 * spent growing, sipping included. With neither, only the nectar and the most it could give are known.
 */
export function nectar(planter: string, field: string | null, read: number | null, secs: number | null): Nectar | null {
  const p = PLANTERS[typeOf(planter)], f = FIELDS[fieldKey(field)], grows = growSecs(planter, field);
  if (!p || !f || !grows) return null;
  const full = p.hours * (p.all ?? p.bonus?.[f.kind] ?? 1);
  const growth = read !== null ? Math.min(1, read / 100) : secs !== null ? Math.min(1, Math.max(0, secs) / grows) : null;
  return { kind: f.kind, growth, read: read !== null, hours: growth === null ? null : growth * full, full };
}

/** Hours left of one nectar at `now`, from the harvests that added to it. Anything from elsewhere is missing. */
export function level(gains: { t: number; hours: number }[], now: number): number {
  let left = 0, at = 0;
  for (const g of [...gains].sort((a, b) => a.t - b.t)) {
    if (g.t > now) break;
    left = Math.min(CAP, Math.max(0, left - (g.t - at) / 3600) + g.hours); at = g.t;
  }
  return Math.max(0, left - (now - at) / 3600);
}
