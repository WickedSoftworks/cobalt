import type { Count, DayHour, Graphs, HourReport, NectarTotal, Planter, Segment, Step, Totals } from "../shared.ts";
import { KINDS, level } from "./nectar.ts";
import { coverage, planters, sessions } from "./queries.ts";
import type { Store } from "./store.ts";

const HOUR = 3600;
/** Rows from sessions of one account, or of every account when it is null. */
const MINE = "session IN (SELECT id FROM session WHERE ?1 IS NULL OR account = ?1)";

export function nectarTotals(all: Planter[], now: number): NectarTotal[] {
  const mixed = new Set(all.map((p) => p.account)).size > 1;
  return KINDS.map((kind) => {
    const of = all.filter((p) => p.nectar?.kind === kind), done = of.filter((p) => p.harvested);
    const gains = done.filter((p) => p.nectar!.hours !== null).map((p) => ({ t: p.harvested!, hours: p.nectar!.hours! }));
    return { kind, harvests: done.length, unknown: done.length - gains.length, gained: gains.reduce((a, g) => a + g.hours, 0), left: mixed ? null : level(gains, now),
      filling: of.filter((p) => !p.harvested).reduce((a, p) => a + (p.nectar!.hours ?? 0), 0) };
  });
}

export function totals(store: Store, account: number | null, now = Date.now() / 1000): Totals {
  const { db } = store;
  const all = sessions(store).filter((s) => account === null || s.account === account);
  const kinds = Object.fromEntries((db.query(`SELECT kind, SUM(t1 - t) AS secs FROM activity WHERE ${MINE} GROUP BY kind`).all(account) as
    { kind: Segment["kind"]; secs: number }[]).filter((k) => k.secs > 0).map((k) => [k.kind, k.secs])) as Totals["kinds"];
  const count = (kind: string, a: string, b: string, extra = "") => db.query(
    `SELECT ${a} AS a, ${b} AS b, COUNT(*) AS n FROM event WHERE kind = ?2 AND ${MINE} ${extra} GROUP BY 1, 2 ORDER BY n DESC, 1, 2`).all(account, kind) as Count[];
  const balloon = db.query(`SELECT COUNT(*) AS n, COALESCE(SUM(json_extract(detail, '$.honey')), 0) AS honey FROM event WHERE kind = 'balloon' AND ${MINE}`)
    .get(account) as { n: number; honey: number };
  const length = all.reduce((a, s) => a + s.t1 - s.t, 0), down = kinds.down ?? 0;
  const planted = new Map<string, Count>();
  const allPlanters = planters(store, account);
  for (const p of allPlanters) if (p.harvested && !p.unconfirmed) {
    const a = p.planter.replace(/ Planter$/, ""), key = `${a}|${p.field}`;
    const c = planted.get(key) ?? { a, b: p.field, n: 0 };
    c.n++; planted.set(key, c);
  }
  const nectar = nectarTotals(allPlanters, now);
  return {
    nectar,
    honey: all.reduce((a, s) => a + s.before + s.gain, 0),
    recorded: all.reduce((a, s) => a + s.gain, 0),
    playing: Math.max(0, length - down), down,
    sessions: all.length, ended: all.filter((s) => !s.open).length, averageLength: all.length ? length / all.length : 0,
    disconnects: count("disconnect", "'x'", "NULL")[0]?.n ?? 0,
    kinds, balloons: balloon.n, balloonHoney: balloon.honey,
    planters: [...planted.values()].sort((a, b) => b.n - a.n),
    kills: count("kill", "title", "detail"),
    quests: count("quest", "detail", "substr(title, 12)", "AND title LIKE 'New quest: %'"),
    collected: count("collect", "title", "NULL"),
    growing: allPlanters.filter((p) => !p.harvested),
  };
}

/** Honey and recorded seconds for each clock hour in [from, to). */
function hourly(store: Store, account: number | null, from: number, to: number): DayHour[] {
  const gains = new Map((store.db.query(`SELECT CAST(t / 3600 AS INTEGER) * 3600 AS h, SUM(gain) AS gain FROM honey WHERE ${MINE} AND t >= ?2 AND t < ?3 GROUP BY 1`)
    .all(account, from, to) as { h: number; gain: number }[]).map((r) => [r.h, r.gain]));
  const live = sessions(store).filter((s) => (account === null || s.account === account) && s.t1 > from && s.t < to);
  const breaks = store.db.query(`SELECT t, t1 FROM activity WHERE kind = 'down' AND ${MINE} AND t < ?3 AND t1 > ?2`).all(account, from, to) as { t: number; t1: number }[];
  const out: DayHour[] = [];
  for (let t = from; t < to; t += HOUR) {
    const within = (rows: { t: number; t1: number }[]) => rows.reduce((a, s) => a + Math.max(0, Math.min(s.t1, t + HOUR) - Math.max(s.t, t)), 0);
    const secs = within(live);
    out.push({ t, gain: gains.get(t) ?? 0, secs, playing: Math.max(0, secs - within(breaks)) });
  }
  return out;
}

/** The 24-hour strip, plus the full report for one of its hours. */
export function graphs(store: Store, account: number | null, wantHour: number | null, wantFrom: number | null): Graphs {
  const mine = sessions(store).filter((s) => account === null || s.account === account);
  if (!mine.length) return { from: 0, hours: [], earliest: null, latest: null, hour: null };
  const floor = (t: number) => Math.floor(t / HOUR) * HOUR;
  const earliest = floor(Math.min(...mine.map((s) => s.t))), latest = floor(Math.max(...mine.map((s) => s.t1)));
  let from = wantFrom !== null ? floor(wantFrom) : (wantHour !== null && (wantHour > latest || wantHour <= latest - 24 * HOUR) ? floor(wantHour) - 23 * HOUR : latest - 23 * HOUR);
  from = Math.max(earliest - 23 * HOUR, Math.min(from, latest));
  const hours = hourly(store, account, from, from + 24 * HOUR);
  let hour = wantHour !== null ? floor(wantHour) : null;
  if (hour === null || !hours.some((h) => h.t === hour)) {
    // Newest hour with a worthwhile stretch in it, not the first few seconds of a restart.
    hour = (hours.findLast((h) => h.playing >= 600 && h.gain > 0) ?? hours.findLast((h) => h.secs > 0))?.t ?? null;
  }
  return { from, hours, earliest, latest, hour: hour === null ? null : report(store, account, hour) };
}

/** Turn readings that hold until the next one, or until play stops, into steps inside [t0, t1]. */
export function steps(rows: { t: number; v: number }[], t0: number, t1: number, breaks: { t: number }[] = [], hold = 300): Step[] {
  const out: Step[] = [];
  rows.forEach((r, i) => {
    const s = Math.max(r.t, t0), e = Math.min(rows[i + 1]?.t ?? t1, r.t + hold, breaks.find((b) => b.t >= r.t)?.t ?? t1, t1);
    if (e <= s) return;
    const p = out.at(-1);
    if (p && p.v === r.v && s - p.t1 < 1) p.t1 = e; else out.push({ t: s, t1: e, v: r.v });
  });
  return out;
}

/** Everything about the hour that starts at `t0`, which can be any moment. */
export function report(store: Store, account: number | null, t0: number): HourReport {
  const { db } = store, t1 = t0 + HOUR;
  const end = Math.min(t1, (db.query(`SELECT MAX(t1) AS t FROM session WHERE ?1 IS NULL OR account = ?1`).get(account) as { t: number }).t);
  const clip = <T extends { t: number; t1: number }>(r: T): T => ({ ...r, t: Math.max(r.t, t0), t1: Math.min(r.t1, end) });
  const overlap = `${MINE} AND t < ?3 AND t1 > ?2`;

  const segments = (db.query(`SELECT t, t1, kind, detail FROM activity WHERE ${overlap} ORDER BY t`).all(account, t0, end) as Segment[]).map(clip).filter((s) => s.t1 > s.t);
  const kinds: HourReport["kinds"] = {};
  for (const s of segments) kinds[s.kind] = (kinds[s.kind] ?? 0) + s.t1 - s.t;

  const readings = db.query(`SELECT session, t, gain FROM honey WHERE ${MINE} AND t >= ?2 AND t < ?3 ORDER BY session, t`).all(account, t0 - 120, t1) as
    { session: number; t: number; gain: number }[];
  const flow: HourReport["flow"] = [];
  let gain = 0, si = 0;
  readings.forEach((r, i) => {
    if (r.t < t0) return;
    gain += r.gain;
    const prev = readings[i - 1];
    if (!prev || prev.session !== r.session || r.t <= prev.t) return;
    const from = Math.max(prev.t, t0);
    const spent: Partial<Record<Segment["kind"], number>> = {};
    while (si < segments.length && segments[si]!.t1 <= from) si++;
    for (let k = si; k < segments.length && segments[k]!.t < r.t; k++) {
      const s = segments[k]!;
      spent[s.kind] = (spent[s.kind] ?? 0) + Math.min(s.t1, r.t) - Math.max(s.t, from);
    }
    const kind = (Object.entries(spent) as [Segment["kind"], number][]).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    if (r.t > from) flow.push({ t: from, t1: r.t, gain: r.gain, secs: r.t - prev.t, kind });
  });

  const haste = db.query(`SELECT t, stacks AS v, bear FROM haste WHERE ${MINE} AND t >= ?2 AND t < ?3 ORDER BY t`).all(account, t0 - 300, end) as { t: number; v: number; bear: string | null }[];
  const breaks = segments.filter((s) => s.kind === "down");
  const bears: HourReport["bears"] = [];
  haste.forEach((h, i) => {
    if (!h.bear) return;
    const s = Math.max(h.t, t0), e = Math.min(haste[i + 1]?.t ?? end, h.t + 300, breaks.find((b) => b.t >= h.t)?.t ?? end, end), p = bears.at(-1);
    if (e <= s) return;
    if (p && p.name === h.bear && s - p.t1 < 1) p.t1 = e; else bears.push({ t: s, t1: e, name: h.bear });
  });

  const stackRows = db.query(`SELECT t, name, v FROM stack WHERE ${MINE} AND t >= ?2 AND t < ?3 ORDER BY t`).all(account, t0 - 300, end) as { t: number; name: string; v: number }[];
  const pulses = db.query(`SELECT t, t1, name FROM pulse WHERE ${overlap} ORDER BY t`).all(account, t0, end) as { t: number; t1: number; name: string }[];
  const abilities = [...Map.groupBy(pulses, (p) => p.name)].map(([name, rows]) => {
    const spans: [number, number][] = [];
    for (const r of rows.map(clip)) {
      const p = spans.at(-1);
      if (p && r.t <= p[1]) p[1] = Math.max(p[1], r.t1); else spans.push([r.t, r.t1]);
    }
    const starts = rows.filter((r) => r.t >= t0).map((r) => r.t);
    return { name, count: starts.length, secs: coverage(rows.map(clip), end), starts, spans };
  }).sort((a, b) => a.name.localeCompare(b.name));

  const counts = db.query(`SELECT kind AS a, title AS b, COUNT(*) AS n FROM event WHERE ${MINE} AND t >= ?2 AND t < ?3 AND kind IN ('kill', 'collect', 'disconnect', 'stall', 'death') GROUP BY 1, 2 ORDER BY n DESC`)
    .all(account, t0, t1) as Count[];
  const balloons = db.query(`SELECT COUNT(*) AS n, COALESCE(SUM(json_extract(detail, '$.honey')), 0) AS honey FROM event WHERE kind = 'balloon' AND ${MINE} AND t >= ?2 AND t < ?3`)
    .get(account, t0, t1) as { n: number; honey: number };
  const day = hourly(store, account, t0 - 23 * HOUR, t1).filter((h) => h.secs > 0);
  const length = sessions(store).filter((s) => account === null || s.account === account).reduce((a, s) => a + Math.max(0, Math.min(s.t1, t1) - Math.max(s.t, t0)), 0);

  return {
    t: t0, gain, playing: Math.max(0, length - (kinds.down ?? 0)), kinds, flow, segments, bears, abilities, counts, balloons,
    rank: 1 + day.filter((h) => h.gain > gain).length, of: day.length,
    haste: steps(haste, t0, end, breaks),
    stacks: [...Map.groupBy(stackRows, (s) => s.name)].map(([name, rows]) => ({ name, steps: steps(rows, t0, end, breaks) })),
    planters: planters(store, account).filter((p) => (p.planted ?? 0) < end && (p.harvested ?? Infinity) >= t0 && (p.planted !== null || p.harvested! < t1)),
  };
}
