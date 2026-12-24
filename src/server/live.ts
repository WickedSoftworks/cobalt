import type { Alert, Fleet, FleetAccount, Live, Segment } from "../shared.ts";
import * as accounts from "./accounts.ts";
import { planters, sessions } from "./queries.ts";
import { nectarTotals, report } from "./reports.ts";
import type { Store } from "./store.ts";

/** Seconds without a log line before a macro stops counting as running. */
const QUIET = 180;
/** What is worth an alert. On a real log, honey never took more than 90 seconds to go up during play. */
const DOWN = 180, SILENT = 300, NO_HONEY = 600;

/** What one account's macro is doing, from its newest session. */
function state(store: Store, account: number, now: number): Pick<FleetAccount, "state" | "since" | "heard" | "doing" | "honey"> {
  const s = sessions(store).filter((x) => x.account === account).reduce<ReturnType<typeof sessions>[number] | null>((a, x) => (!a || x.t1 > a.t1 ? x : a), null);
  if (!s) return { state: "stopped", since: null, heard: null, doing: null, honey: null };
  const act = store.db.query("SELECT t, kind, detail FROM activity WHERE session = ? AND open = 1 ORDER BY id DESC LIMIT 1").get(s.id) as { t: number; kind: Segment["kind"]; detail: string | null } | null;
  const honey = store.db.query("SELECT t, v FROM honey WHERE session = ? ORDER BY t DESC LIMIT 1").get(s.id) as { t: number; v: number } | null;
  const heard = Math.max(s.t1, act?.t ?? 0, honey?.t ?? 0); // the session's own end is only moved twice a minute
  return { state: !s.open ? "stopped" : now - heard < QUIET ? "running" : "silent", since: s.t, heard, doing: s.open ? act : null, honey: honey?.v ?? null };
}

/** Every account, with its past hour minute by minute. `day` is when the viewer's day began. */
export function fleet(store: Store, day: number, now = Date.now() / 1000): Fleet {
  const from = Math.floor(now / 60) * 60 - 59 * 60, hour = Math.floor(now / 3600) * 3600;
  const mine = "session IN (SELECT id FROM session WHERE account = ?1)";
  const list = accounts.list(store).map(({ id, name }): FleetAccount => {
    const sum = (since: number) => (store.db.query(`SELECT COALESCE(SUM(gain), 0) AS n FROM honey WHERE ${mine} AND t >= ?2`).get(id, since) as { n: number }).n;
    const gains = new Map((store.db.query(`SELECT CAST(t / 60 AS INTEGER) * 60 AS m, SUM(gain) AS n FROM honey WHERE ${mine} AND t >= ?2 GROUP BY 1`).all(id, from) as { m: number; n: number }[]).map((r) => [r.m, r.n]));
    const acts = store.db.query(`SELECT t, t1, kind FROM activity WHERE ${mine} AND t1 > ?2 ORDER BY t`).all(id, from) as { t: number; t1: number; kind: Segment["kind"] }[];
    const minutes = Array.from({ length: 60 }, (_, i) => {
      const t = from + i * 60, spent = new Map<Segment["kind"], number>();
      for (const a of acts) { const secs = Math.min(a.t1, t + 60) - Math.max(a.t, t); if (secs > 0) spent.set(a.kind, (spent.get(a.kind) ?? 0) + secs); }
      return { gain: gains.get(t) ?? 0, kind: [...spent].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null };
    });
    return { id, name, ...state(store, id, now), minutes, pastHour: sum(from), today: sum(day), thisHour: sum(hour) };
  });
  return { from, hour, accounts: list };
}

/** One account right now: its last hour of play, its newest events and its nectar. */
export function live(store: Store, want: number | null, now = Date.now() / 1000): Live | null {
  const past = sessions(store), known = accounts.list(store);
  const id = want ?? past.reduce<(typeof past)[number] | null>((a, s) => (!a || s.t1 > a.t1 ? s : a), null)?.account ?? null;
  const name = known.find((a) => a.id === id)?.name;
  if (id === null || !name) return null;
  const s = state(store, id, now);
  if (s.heard === null) return { id, name, ...s, hour: null, rate: null, events: [], nectar: [], growing: [] };
  const end = Math.ceil(s.heard / 60) * 60, mine = "session IN (SELECT id FROM session WHERE account = ?1)";
  // Honey arrives in bursts at the hive, so the pace is taken over a few rounds.
  const { n, t } = store.db.query(`SELECT COALESCE(SUM(gain), 0) AS n, MIN(t) AS t FROM honey WHERE ${mine} AND t > ?2`).get(id, s.heard - 900) as { n: number; t: number | null };
  const all = planters(store, id);
  return {
    id, name, ...s, hour: report(store, id, end - 3600),
    rate: t !== null && s.heard - t >= 60 ? (n / (s.heard - t)) * 3600 : null,
    events: store.db.query(`SELECT id, t, level, kind, title, detail FROM event WHERE ${mine} ORDER BY t DESC, id DESC LIMIT 150`).all(id) as Live["events"],
    nectar: nectarTotals(all, now), growing: all.filter((p) => !p.harvested),
  };
}

/** Things that went wrong since `since`, newest first. Worked out from the log each time, so an old log gives the same answer as a live one. */
export function alerts(store: Store, now = Date.now() / 1000, since = now - 3 * 86400): Alert[] {
  const out: Alert[] = [], all = sessions(store), newest = new Map<number, number>();
  for (const s of all) if (s.t1 > (all.find((x) => x.id === newest.get(s.account))?.t1 ?? -Infinity)) newest.set(s.account, s.id);
  for (const s of all.filter((x) => x.t1 > since)) {
    const current = !!s.open && newest.get(s.account) === s.id;
    const add = (kind: Alert["kind"], title: string, t: number, t1: number, live: boolean) => { if (t1 > since) out.push({ id: `${s.id}:${kind}:${Math.round(t)}`, account: s.account, kind, title, t, t1, live }); };

    // Pausing, disconnecting and rejoining in a row are one outage, named after its longest part.
    const downs: { t: number; t1: number; last: string; open: number; parts: Map<string, number> }[] = [];
    for (const d of store.db.query("SELECT t, t1, detail, open FROM activity WHERE session = ? AND kind = 'down' ORDER BY t").all(s.id) as { t: number; t1: number; detail: string | null; open: number }[]) {
      let p = downs.at(-1);
      if (p && d.t - p.t1 < 5) p.t1 = d.t1; else downs.push(p = { t: d.t, t1: d.t1, last: "", open: 0, parts: new Map() });
      p.open = d.open;
      const name = p.last = d.detail ?? "Not playing";
      p.parts.set(name, (p.parts.get(name) ?? 0) + d.t1 - d.t);
    }
    let down = false;
    for (const d of downs) {
      const still = current && !!d.open, t1 = still ? Math.max(d.t1, now) : d.t1;
      if (t1 - d.t < DOWN) continue;
      d.parts.set(d.last, d.parts.get(d.last)! + t1 - d.t1); // the part still going on has no end in the log yet
      add("down", [...d.parts].sort((a, b) => b[1] - a[1])[0]![0], d.t, t1, still);
      down ||= still;
    }

    const quiet = current && !down && now - s.t1 >= SILENT;
    if (quiet) add("silent", "No word from the macro", s.t1, now, true);

    const gains = store.db.query(`SELECT t, prev FROM (SELECT t, LAG(t) OVER (ORDER BY t) AS prev FROM honey WHERE session = ?1 AND gain > 0) WHERE t - prev >= ?2
      UNION ALL SELECT ?3, MAX(t) FROM honey WHERE session = ?1 AND gain > 0`).all(s.id, NO_HONEY, s.t1) as { t: number; prev: number | null }[];
    for (const g of gains) {
      if (g.prev === null) continue;
      const away = downs.reduce((a, d) => a + Math.max(0, Math.min(d.t1, g.t) - Math.max(d.t, g.prev!)), 0);
      if (g.t - g.prev - away >= NO_HONEY) add("honey", "No new honey", g.prev, g.t, current && !down && !quiet && g.t === s.t1);
    }
  }
  return out.sort((a, b) => Number(b.live) - Number(a.live) || b.t - a.t).slice(0, 30);
}
