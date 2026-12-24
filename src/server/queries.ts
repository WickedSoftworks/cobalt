import type { Store } from "./store.ts";
import type { Overview, Planter, SessionSummary } from "../shared.ts";
import { fieldKey, growSecs, learn, nectar, type Reading } from "./nectar.ts";

const BUCKETS = [60, 120, 300, 600, 900, 1800, 3600];

export function sessions(store: Store): SessionSummary[] {
  return store.db.query(`
    SELECT s.id, s.t, s.t1, s.open, s.partial, s.account,
      COALESCE(MAX(0, s.first - s.initial), 0) AS before,
      COALESCE((SELECT SUM(gain) FROM honey h WHERE h.session = s.id), 0) AS gain
    FROM session s ORDER BY s.t DESC, s.id DESC`).all() as SessionSummary[];
}

/** Length of the union of [t, t1] ranges, so overlapping triggers are not counted twice. */
export function coverage(rows: { t: number; t1: number }[], end: number): number {
  let total = 0, reach = -Infinity;
  for (const r of rows) {
    const t1 = Math.min(r.t1, end);
    if (t1 <= reach) continue;
    total += t1 - Math.max(r.t, reach);
    reach = t1;
  }
  return total;
}

export function overview(store: Store, id: number): Overview | null {
  const db = store.db;
  const session = sessions(store).find((s) => s.id === id);
  if (!session) return null;
  const { t: t0, t1 } = session;
  const span = Math.max(60, t1 - t0);

  const honey = db.query("SELECT t, v, gain FROM honey WHERE session = ? ORDER BY t").all(id) as { t: number; v: number; gain: number }[];
  const segments = db.query("SELECT t, t1, kind, detail FROM activity WHERE session = ? AND t1 > t ORDER BY t").all(id) as Overview["segments"];

  const width = BUCKETS.find((b) => span / b <= 300) ?? 3600;
  const first = Math.floor(t0 / width) * width;
  const rate = Array.from({ length: Math.floor((t1 - first) / width) + 1 }, (_, i) => ({ t: first + i * width, gain: 0 }));
  const hours = new Map<number, { gain: number; secs: number; down: number }>();
  const hour = (t: number) => {
    const h = Math.floor(t / 3600) * 3600;
    if (!hours.has(h)) hours.set(h, { gain: 0, secs: 0, down: 0 });
    return hours.get(h)!;
  };
  for (let h = Math.floor(t0 / 3600) * 3600; h <= t1; h += 3600) hour(h).secs = Math.max(0, Math.min(t1, h + 3600) - Math.max(t0, h));

  // Honey is mostly banked at the hive after gathering, so credit it to the last field visited.
  const fields = new Map<string, { secs: number; gain: number; visits: number }>();
  const kinds: Record<string, number> = {};
  const gathers = segments.filter((s) => s.kind === "gather" && s.detail);
  for (const s of segments) {
    kinds[s.kind] = (kinds[s.kind] ?? 0) + s.t1 - s.t;
    if (s.kind === "down") for (let h = Math.floor(s.t / 3600) * 3600; h < s.t1; h += 3600) {
      hour(h).down += Math.max(0, Math.min(s.t1, h + 3600) - Math.max(s.t, h));
    }
  }
  for (const g of gathers) {
    const f = fields.get(g.detail!) ?? { secs: 0, gain: 0, visits: 0 };
    f.secs += g.t1 - g.t; f.visits++; fields.set(g.detail!, f);
  }
  let gi = -1;
  for (const h of honey) {
    const b = rate[Math.floor((h.t - first) / width)];
    if (b) b.gain += h.gain;
    hour(h.t).gain += h.gain;
    while (gi + 1 < gathers.length && gathers[gi + 1]!.t <= h.t) gi++;
    if (gi >= 0) fields.get(gathers[gi]!.detail!)!.gain += h.gain;
  }

  const pulses = db.query("SELECT t, t1, name FROM pulse WHERE session = ? ORDER BY t").all(id) as { t: number; t1: number; name: string }[];
  const byName = Map.groupBy(pulses, (p) => p.name);
  const abilities = [...byName].map(([name, rows]) => ({ name, count: rows.length, secs: coverage(rows, t1), spans: merge(rows, t1, span / 600) }))
    .sort((a, b) => b.secs - a.secs);

  const hasteRows = db.query("SELECT t, stacks, bear FROM haste WHERE session = ? ORDER BY t").all(id) as { t: number; stacks: number; bear: string | null }[];
  let stackSecs = 0, seen = 0; const bears: Record<string, number> = {};
  hasteRows.forEach((r, i) => {
    const d = Math.min((hasteRows[i + 1]?.t ?? t1) - r.t, 300); // a long silence is a lost reading, not a long buff
    seen += d; stackSecs += r.stacks * d;
    if (r.bear) bears[r.bear] = (bears[r.bear] ?? 0) + d;
  });

  const events = db.query("SELECT id, t, level, kind, title, detail FROM event WHERE session = ? ORDER BY t DESC, id DESC LIMIT 5000").all(id) as Overview["events"];
  const outages = segments.filter((s) => s.kind === "down").reduce<{ t: number; t1: number }[]>((a, s) => {
    const p = a.at(-1);
    if (p && s.t - p.t1 < 5) p.t1 = s.t1; else a.push({ t: s.t, t1: s.t1 });
    return a;
  }, []);

  return {
    session, kinds, segments, bucket: width, rate, abilities, events, outages,
    hours: [...hours].sort((a, b) => a[0] - b[0]).map(([t, h]) => ({ t, ...h })),
    fields: [...fields].map(([name, f]) => ({ name, ...f })).sort((a, b) => b.secs - a.secs),
    haste: seen ? { average: stackSecs / seen, bears: Object.entries(bears).map(([name, secs]) => ({ name, share: secs / seen })).sort((a, b) => b.share - a.share) } : null,
    planters: planters(store, session.account).slice(0, 40),
    honeyNow: honey.at(-1) ?? null,
  };
}

function merge(rows: { t: number; t1: number }[], end: number, gap: number): [number, number][] {
  const out: [number, number][] = [];
  for (const r of rows) {
    const t1 = Math.min(r.t1, end), p = out.at(-1);
    if (p && r.t - p[1] <= gap) p[1] = Math.max(p[1], t1); else out.push([r.t, t1]);
  }
  return out;
}

export function planters(store: Store, account: number | null): Overview["planters"] {
  const rows = store.db.query(`SELECT p.t, p.action, p.planter, p.field, p.growth, COALESCE(s.account, 0) AS account
    FROM planter p LEFT JOIN session s ON s.id = p.session WHERE ?1 IS NULL OR s.account = ?1 ORDER BY p.t, p.id`).all(account) as
    { t: number; action: string; planter: string; field: string | null; growth: number | null; account: number }[];
  const growing = new Map<string, Planter>();
  const out: Planter[] = [];
  for (const r of rows) {
    const key = `${r.account} ${r.planter}`, p = growing.get(key);
    if (r.action === "planted") {
      if (p) { p.harvested = r.t; p.unconfirmed = true; }
      const next: Planter = { planter: r.planter, field: r.field, planted: r.t, harvested: null, growth: null, account: r.account, nectar: null };
      growing.set(key, next); out.push(next);
    } else if (p) { p.harvested = r.t; p.growth = r.growth; growing.delete(key); }
    else out.push({ planter: r.planter, field: r.field, planted: null, harvested: r.t, growth: r.growth, account: r.account, nectar: null });
  }
  // Growth depends on time in the ground, time disconnected, and time gathering beside the planter.
  const spans = store.db.query(`SELECT a.t, a.t1, a.kind, a.detail, COALESCE(s.account, 0) AS account FROM activity a LEFT JOIN session s ON s.id = a.session
    WHERE (a.kind = 'down' AND a.detail = 'Disconnected') OR (a.kind = 'gather' AND a.detail IS NOT NULL)`).all() as { t: number; t1: number; kind: string; detail: string; account: number }[];
  const last = new Map((store.db.query("SELECT account, MAX(t1) AS t FROM session GROUP BY account").all() as { account: number; t: number }[]).map((r) => [r.account, r.t]));
  const times = new Map<Planter, { ground: number; away: number; gathered: number }>();
  for (const p of out) {
    if (p.planted === null || p.unconfirmed) continue;
    const from = p.planted, end = p.harvested ?? last.get(p.account) ?? from, field = fieldKey(p.field);
    const during = (kind: string) => spans.reduce((a, d) => a + (d.account === p.account && d.kind === kind && (kind === "down" || fieldKey(d.detail) === field)
      ? Math.max(0, Math.min(d.t1, end) - Math.max(d.t, from)) : 0), 0);
    times.set(p, { ground: Math.max(0, end - from), away: during("down"), gathered: during("gather") });
  }
  const habits = new Map([...Map.groupBy(out, (p) => p.account)].map(([id, mine]) => [id, learn(mine.flatMap((p): Reading[] => {
    const time = times.get(p), grows = growSecs(p.planter, p.field);
    return time && grows && p.harvested && p.growth !== null ? [{ ...time, grows, read: p.growth }] : [];
  }))]));
  for (const p of out) {
    if (p.unconfirmed) continue;
    const time = times.get(p), { offline, sip } = habits.get(p.account)!;
    p.nectar = nectar(p.planter, p.field, p.growth, time ? time.ground - (offline ? 0 : time.away) + time.gathered * (sip ?? 0) : null);
    if (p.nectar && time && time.gathered >= 300) p.nectar.sipped = sip === null ? "unknown" : "counted";
  }
  return out.sort((a, b) => (b.harvested ?? Infinity) - (a.harvested ?? Infinity) || (b.planted ?? 0) - (a.planted ?? 0));
}
