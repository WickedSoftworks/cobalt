import { useMemo, useState } from "react";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import type { LogEvent, Overview } from "../shared.ts";
import { clock, day, honey, hour, percent, span, ticks } from "./format.ts";
import { useWidth } from "./useWidth.ts";

const Panel = ({ title, note, action, children, className = "" }: { title: string; note?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) => (
  <section className={`panel flex min-w-0 flex-col p-5 ${className}`}>
    <div className="mb-3 flex items-start justify-between gap-4">
      <div><h2>{title}</h2>{note && <p className="mt-0.5 text-[13px] text-faint">{note}</p>}</div>{action}
    </div>
    {children}
  </section>
);
const Empty = ({ children }: { children: string }) => <p className="py-4 text-[14px] text-faint">{children}</p>;
const th = "pb-2 text-left text-[13px] font-normal text-faint", td = "border-t border-line py-2 pr-3";
const right = " text-right! pr-0!";
const toggle = "rounded-[4px] px-2.5 py-1 text-[13px] text-dim hover:text-ink data-[pressed]:bg-raised data-[pressed]:text-ink";

export function Hours({ data }: { data: Overview }) {
  const [view, setView] = useState("chart");
  const [ref, w] = useWidth<HTMLDivElement>();
  const [over, setOver] = useState<number | null>(null);
  const H = w > 620 ? 330 : 200, base = H - 22, left = 44;
  const yT = ticks(Math.max(...data.hours.map((h) => h.gain), 0), 4), max = yT.at(-1) || 1;
  const slot = (w - left) / Math.max(1, data.hours.length), bar = Math.min(28, Math.max(2, slot - 2));
  const every = Math.ceil(46 / Math.max(1, slot));
  const o = over === null ? null : data.hours[over];
  return (
    <Panel title="Honey by hour" className="lg:col-span-2" action={
      <ToggleGroup value={[view]} onValueChange={(v) => v[0] && setView(v[0] as string)} className="flex" aria-label="Show hours as">
        <Toggle value="chart" className={toggle}>Chart</Toggle><Toggle value="table" className={toggle}>Table</Toggle>
      </ToggleGroup>}>
      <div ref={ref} className="relative min-h-[200px]">
        {view === "chart" ? w > 0 && (
          <svg width={w} height={H} role="img" aria-label="Honey made in each hour. The table view has the same numbers." onPointerLeave={() => setOver(null)}>
            {yT.map((v) => { const y = 8 + (base - 8) * (1 - v / max); return (
              <g key={v}><line x1={left} x2={w} y1={y} y2={y} stroke="var(--color-line)" /><text x={0} y={y + 4} fontSize={11} className="num" fill="var(--color-faint)">{honey(v)}</text></g>); })}
            {data.hours.map((h, i) => {
              const bh = (h.gain / max) * (base - 8), x = left + i * slot + (slot - bar) / 2, r = Math.min(4, bh, bar / 2);
              return (
                <g key={h.t} onPointerEnter={() => setOver(i)}>
                  <rect x={left + i * slot} width={slot} height={base} fill={over === i ? "var(--color-raised)" : "transparent"} />
                  {bh > 0 && <path fill="var(--color-honey)" d={`M${x},${base}v${-(bh - r)}q0,${-r} ${r},${-r}h${bar - 2 * r}q${r},0 ${r},${r}v${bh - r}z`} />}
                  {i % every === 0 && <text x={left + i * slot + slot / 2} y={H - 5} textAnchor="middle" fontSize={11} className="num" fill="var(--color-faint)">{hour(h.t)}</text>}
                </g>);
            })}
          </svg>
        ) : (
          <div className="max-h-[330px] overflow-auto"><table className="w-full text-[14px]">
            <thead><tr><th className={th}>Hour</th><th className={th + right}>Honey</th><th className={th + right}>Recorded</th><th className={th + right}>Not playing</th></tr></thead>
            <tbody>{data.hours.map((h) => <tr key={h.t}><td className={td}>{day(h.t)}, {hour(h.t)}</td><td className={td + right + " num"}>{honey(h.gain)}</td><td className={td + right + " num text-dim"}>{span(h.secs)}</td><td className={td + right + " num text-dim"}>{h.down ? span(h.down) : "0"}</td></tr>)}</tbody>
          </table></div>
        )}
        {o && view === "chart" && (
          <div className="pointer-events-none absolute top-0 z-10 w-44 rounded-[5px] border border-edge bg-raised p-3 text-[13px]"
            style={{ left: Math.min(w - 176, Math.max(0, left + over! * slot + (over! > data.hours.length / 2 ? -180 : slot + 4))) }}>
            <div className="num text-xs text-dim">{clock(o.t)} to {clock(o.t + 3600)}</div>
            <div className="num mt-1 text-[15px]">{honey(o.gain)}</div>
            {o.secs < 3590 && <div className="text-dim">Only {span(o.secs)} recorded</div>}
            {o.down > 30 && <div className="text-dim">{span(o.down)} not playing</div>}
          </div>
        )}
      </div>
    </Panel>
  );
}

export function Fields({ data }: { data: Overview }) {
  const top = data.fields[0]?.secs ?? 1;
  return (
    <Panel title="Fields" note="Honey is counted toward the last field visited">
      {!data.fields.length ? <Empty>No gathering logged in this session.</Empty> : (
        <table className="w-full text-[14px]">
          <thead><tr><th className={th}>Field</th><th className={th + right}>Time</th><th className={th + right}>Honey</th></tr></thead>
          <tbody>{data.fields.map((f) => (
            <tr key={f.name}>
              <td className={td}>{f.name}{f.secs / top > 0.02 && <div className="mt-1 h-1 rounded-[2px] bg-gather" style={{ width: `${(f.secs / top) * 100}%` }} />}</td>
              <td className={td + right + " num text-dim"}>{span(f.secs)}</td><td className={td + right + " num"}>{honey(f.gain)}</td>
            </tr>))}</tbody>
        </table>)}
    </Panel>
  );
}

export function Planters({ data }: { data: Overview }) {
  const now = data.session.open ? data.session.t1 : Math.max(data.session.t1, ...data.planters.map((p) => p.planted ?? 0));
  const growing = data.planters.filter((p) => !p.harvested), done = data.planters.filter((p) => p.harvested).slice(0, 7);
  const name = (s: string) => s.replace(/ Planter$/, "");
  return (
    <Panel title="Planters" note="Across all sessions">
      {!data.planters.length ? <Empty>No planters logged yet.</Empty> : (
        <table className="w-full text-[14px]">
          <thead><tr><th className={th}>Planter</th><th className={th}>Field</th><th className={th + right}>Growth</th></tr></thead>
          <tbody>
            {growing.map((p) => <tr key={p.planter + p.planted}><td className={td}>{name(p.planter)}</td><td className={td + " text-dim"}>{p.field}</td><td className={td + right + " text-chores"}>Growing {span(now - p.planted!)}</td></tr>)}
            {done.map((p) => <tr key={p.planter + p.harvested} className="text-dim"><td className={td}>{name(p.planter)}</td><td className={td}>{p.field ?? "Unknown"}</td>
              <td className={td + right}>{p.unconfirmed ? "Harvest not confirmed" : <span className="num">{p.growth === null ? "Harvested" : `${p.growth}%`} at {clock(p.harvested!)}</span>}</td></tr>)}
          </tbody>
        </table>)}
    </Panel>
  );
}

const tally = (events: LogEvent[], kind: string) => {
  const m = new Map<string, number>();
  for (const e of events) if (e.kind === kind) m.set(e.title, (m.get(e.title) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
};

export function Tallies({ data }: { data: Overview }) {
  const kills = tally(data.events, "kill"), collected = tally(data.events, "collect");
  const quests = data.events.filter((e) => e.kind === "quest" && e.title.startsWith("New quest")).length;
  const balloons = data.events.filter((e) => e.kind === "balloon").map((e) => JSON.parse(e.detail!) as { honey: number });
  const rows: [string, string][] = [
    ...kills.map(([n, c]): [string, string] => [n, `${c} killed`]),
    ...collected.map(([n, c]): [string, string] => [n, `${c} collected`]),
    ...(quests ? [["Quests taken", String(quests)] as [string, string]] : []),
    ...(balloons.length ? [["Balloons", `${balloons.length}, ${honey(balloons.reduce((a, b) => a + b.honey, 0) / balloons.length)} each`] as [string, string]] : []),
  ];
  return (
    <Panel title="Counts">
      {rows.length ? <dl className="text-[14px]">{rows.map(([k, v]) => <div key={k} className="flex justify-between border-t border-line py-2 first:border-t-0"><dt>{k}</dt><dd className="num text-dim">{v}</dd></div>)}</dl> : <Empty>Nothing to count yet.</Empty>}
      {data.haste && <div className="mt-3 border-t border-line pt-3 text-[14px]">
        <div className="flex justify-between"><span>Average Haste</span><span className="num">{data.haste.average.toFixed(1)} stacks</span></div>
        {data.haste.bears.length > 0 && <p className="mt-1 text-[13px] text-faint">Bear buff active {percent(data.haste.bears.reduce((a, b) => a + b.share, 0))} of the time</p>}
      </div>}
    </Panel>
  );
}

const GROUPS: { id: string; label: string; test: (e: LogEvent) => boolean }[] = [
  { id: "all", label: "All", test: () => true },
  { id: "problems", label: "Problems", test: (e) => e.level === "warn" || e.level === "bad" },
  { id: "honey", label: "Honey", test: (e) => e.kind === "balloon" || e.kind === "honey" || e.kind === "gather" },
  { id: "chores", label: "Bugs, planters, quests", test: (e) => ["kill", "planter", "quest", "collect"].includes(e.kind) },
];
const DOT = { info: "bg-edge", good: "bg-good", warn: "bg-convert", bad: "bg-down" };
const LEVEL = { info: "", good: "", warn: "Warning: ", bad: "Problem: " };

function detail(e: LogEvent): string | null {
  if (!e.detail) return null;
  if (e.kind === "balloon") { const d = JSON.parse(e.detail) as { honey: number; seconds: number | null }; return honey(d.honey) + (d.seconds ? ` in ${span(d.seconds)}` : ""); }
  if (e.kind === "honey") { const d = JSON.parse(e.detail) as { from: number; to: number }; return `${honey(d.from)} to ${honey(d.to)}`; }
  return e.detail;
}

export function Events({ data }: { data: Overview }) {
  const [group, setGroup] = useState("all");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(60);
  const list = useMemo(() => {
    const g = GROUPS.find((x) => x.id === group)!, s = q.trim().toLowerCase();
    return data.events.filter((e) => g.test(e) && (!s || `${e.title} ${e.kind} ${e.detail ?? ""}`.toLowerCase().includes(s)));
  }, [data, group, q]);
  return (
    <Panel title="Events" className="lg:col-span-2">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <ToggleGroup value={[group]} onValueChange={(v) => v[0] && setGroup(v[0] as string)} className="flex flex-wrap" aria-label="Filter events">
          {GROUPS.map((g) => <Toggle key={g.id} value={g.id} className={toggle}>{g.label}</Toggle>)}
        </ToggleGroup>
        <input value={q} onChange={(e) => setQ(e.target.value)} type="search" placeholder="Search events" aria-label="Search events"
          className="min-w-40 flex-1 rounded-[4px] border border-edge bg-bg px-3 py-1.5 text-[14px] placeholder:text-faint" />
      </div>
      {!list.length ? <Empty>No events match.</Empty> : (
        <ol className="max-h-[440px] overflow-auto lg:max-h-[860px] text-[14px]" tabIndex={0} aria-label="Event list">
          {list.slice(0, limit).map((e) => (
            <li key={e.id} className="relative flex items-baseline gap-3 border-t border-line py-1.5">
              <time className="num w-18 shrink-0 text-xs text-faint">{clock(e.t)}</time>
              <i className={`size-2 shrink-0 rounded-full ${DOT[e.level]}`} />
              <span className="min-w-0"><span className="sr-only">{LEVEL[e.level]}</span>{e.kind === "kill" ? `Killed ${e.title}` : e.kind === "collect" ? `Collected ${e.title}` : e.title}</span>
              <span className="ml-auto shrink-0 pl-3 text-dim">{detail(e)}</span>
            </li>))}
          {list.length > limit && <li className="pt-3"><button className={toggle + " border border-edge"} onClick={() => setLimit(limit + 200)}>Show more ({list.length - limit} left)</button></li>}
        </ol>)}
    </Panel>
  );
}
