import type { Explore, ExploreTotals, Metric, Segment, Series } from "../shared.ts";
import { planters, sessions } from "./queries.ts";
import type { Store } from "./store.ts";

const MINE = "session IN (SELECT id FROM session WHERE ?1 IS NULL OR account = ?1) AND t >= ?2 AND t < ?3";
/** Every time zone is a whole number of these from UTC, so days can be added up from them. */
const SLOT = 900;

/** The page sends where each day or hour begins, because only it knows the viewer's time zone. */
export function readEdges(text: string | null): number[] | null {
  const e = (text ?? "").split(",").map(Number);
  return e.length >= 2 && e.length <= 100 && e.every((t, i) => Number.isInteger(t) && t > 0 && t % SLOT === 0 && (!i || t > e[i - 1]!)) ? e : null;
}

/** Everything Cobalt counts, split into the stretches between `edges`. */
export function explore(store: Store, account: number | null, edges: number[]): Explore {
  const { db } = store, n = edges.length - 1, from = edges[0]!, to = edges[n]!;
  const zeros = () => new Array<number>(n).fill(0);
  const at = (t: number) => { let lo = 0, hi = n - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (edges[mid]! <= t) lo = mid; else hi = mid - 1; } return lo; };
  /** Share a stretch of time out over the columns it touches. */
  const spread = (values: number[], t: number, t1: number, sign = 1) => {
    if (t1 <= from || t >= to) return;
    for (let i = at(Math.max(t, from)); i < n && edges[i]! < t1; i++) values[i]! += sign * Math.max(0, Math.min(t1, edges[i + 1]!) - Math.max(t, edges[i]!));
  };
  const group = () => {
    const m = new Map<string, number[]>(), row = (name: string) => m.get(name) ?? m.set(name, zeros()).get(name)!;
    const list = (): Series[] => [...m].map(([name, values]) => ({ name, values, total: values.reduce((a, v) => a + v, 0) })).filter((s) => s.total > 0).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    return { row, list };
  };
  const counted = (sql: string) => {
    const g = group();
    for (const r of db.query(`SELECT CAST(t / ${SLOT} AS INTEGER) * ${SLOT} AS q, ${sql} GROUP BY 1, 2`).all(account, from, to) as { q: number; name: string | null; n: number }[]) g.row(r.name ?? "Not recorded")[at(r.q)]! += r.n;
    return g.list();
  };

  const mine = sessions(store).filter((s) => (account === null || s.account === account) && s.t1 > from && s.t < to);
  const honey = zeros(), playing = zeros(), balloons = zeros(), balloonHoney = zeros();
  for (const r of db.query(`SELECT CAST(t / ${SLOT} AS INTEGER) * ${SLOT} AS q, SUM(gain) AS n FROM honey WHERE ${MINE} GROUP BY 1`).all(account, from, to) as { q: number; n: number }[]) honey[at(r.q)]! += r.n;
  for (const r of db.query(`SELECT t, json_extract(detail, '$.honey') AS n FROM event WHERE kind = 'balloon' AND ${MINE}`).all(account, from, to) as { t: number; n: number | null }[]) { balloons[at(r.t)]!++; balloonHoney[at(r.t)]! += r.n ?? 0; }
  for (const s of mine) spread(playing, s.t, s.t1);

  const time = group(), fields = group();
  for (const a of db.query(`SELECT t, t1, kind, detail FROM activity WHERE session IN (SELECT id FROM session WHERE ?1 IS NULL OR account = ?1) AND t1 > ?2 AND t < ?3 AND t1 > t`).all(account, from, to) as Segment[]) {
    spread(time.row(a.kind), a.t, a.t1);
    if (a.kind === "down") spread(playing, a.t, a.t1, -1);
    if (a.kind === "gather" && a.detail) spread(fields.row(a.detail), a.t, a.t1);
  }

  // A reading holds until the next one, but a long silence is a lost reading, not a long buff.
  let hasteSecs = 0, hasteSum = 0;
  const bears = group();
  for (const h of db.query(`SELECT t, stacks, bear, LEAD(t) OVER (PARTITION BY session ORDER BY t) AS next FROM haste WHERE ${MINE}`).all(account, from, to) as { t: number; stacks: number; bear: string | null; next: number | null }[]) {
    const secs = Math.min(h.next === null ? 15 : h.next - h.t, 300);
    hasteSecs += secs; hasteSum += secs * h.stacks;
    if (h.bear) spread(bears.row(h.bear), h.t, h.t + secs);
  }

  const grown = group(), nectar = group();
  for (const p of planters(store, account)) {
    if (!p.harvested || p.unconfirmed || p.harvested < from || p.harvested >= to) continue;
    grown.row(p.planter)[at(p.harvested)]!++;
    if (p.nectar?.hours) nectar.row(p.nectar.kind)[at(p.harvested)]! += p.nectar.hours;
  }

  const metrics: Record<Metric, Series[]> = {
    kills: counted(`title AS name, COUNT(*) AS n FROM event WHERE kind = 'kill' AND ${MINE}`),
    quests: counted(`detail AS name, COUNT(*) AS n FROM event WHERE kind = 'quest' AND title LIKE 'New quest: %' AND ${MINE}`),
    collected: counted(`title AS name, COUNT(*) AS n FROM event WHERE kind = 'collect' AND ${MINE}`),
    abilities: counted(`name, COUNT(*) AS n FROM pulse WHERE ${MINE}`),
    bears: bears.list(), planters: grown.list(), nectar: nectar.list(), fields: fields.list(),
  };
  return {
    edges, honey, playing: playing.map((v) => Math.max(0, v)), balloons, balloonHoney, metrics,
    time: Object.fromEntries(time.list().map((s) => [s.name, s.total])) as Explore["time"],
    haste: hasteSecs ? hasteSum / hasteSecs : null, sessions: mine,
  };
}

/** Just the totals, for comparing with the same length of time before. Null when nothing was recorded then. */
export function totalsOf(e: Explore): ExploreTotals | null {
  const sum = (v: number[]) => v.reduce((a, x) => a + x, 0), playing = sum(e.playing);
  if (!e.sessions.length) return null;
  return { honey: sum(e.honey), playing, sessions: e.sessions.length, metrics: Object.fromEntries(Object.entries(e.metrics).map(([k, s]) => [k, s.reduce((a, x) => a + x.total, 0)])) as ExploreTotals["metrics"] };
}
