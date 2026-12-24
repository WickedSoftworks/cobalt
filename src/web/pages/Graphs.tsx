import { useMemo, useState } from "react";
import { CaretLeftIcon } from "@phosphor-icons/react/dist/csr/CaretLeft";
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight";
import type { Graphs as Data, HourReport, Metric, Planter } from "../../shared.ts";
import { copy, problem, send, useApi, useShared } from "../api.ts";
import { Art } from "../Art.tsx";
import { clock, day, honey, hour, ordinal, percent, span, ticks } from "../format.ts";
import { Link, setQuery, useLocation } from "../router.tsx";
import { Timeline } from "../Timeline.tsx";
import { csv, recorded, type Track, tracks } from "../tracks.ts";
import { AccountPicker, button, Empty, Figure, KINDS, Line, NectarOf, Loading, PageHead, Problem } from "../ui.tsx";

const study = (id: string | null) => setQuery({ chart: id });

export function Graphs() {
  const { account, say } = useShared();
  const { query } = useLocation();
  const ask = new URLSearchParams();
  if (account) ask.set("account", String(account));
  for (const k of ["hour", "from"]) if (query.get(k)) ask.set(k, query.get(k)!);
  const { data, error, stale } = useApi<Data>(`/api/graphs?${ask}`);
  const r = data?.hour ?? null;
  const list = useMemo(() => (r ? tracks(r) : []), [r]);
  const share = async () => {
    try {
      const { url } = await send<{ url: string }>("POST", "/api/shares", { hour: r!.t, account });
      say((await copy(url)) ? "Link copied. Shared Links has them all." : `Link: ${url}`);
    } catch (e) { say(problem(e)); }
  };
  const over = !!r && r.t + 3600 <= Date.now() / 1000;
  if (!data) return error ? <Problem>{error}</Problem> : <Loading />;
  return (
    <>
      <PageHead title="Graphs" note={r ? `${day(r.t)}, ${clock(r.t)} to ${clock(r.t + 3600)}` : undefined}>
        <AccountPicker />
        {r && <button className={button} onClick={async () => say((await copy(csv(r))) ? "Copied this hour as CSV" : "The browser blocked copying")}>Copy hour as CSV</button>}
        {r && <button className={button} disabled={!over} title={over ? undefined : "You can share this hour once it's over"} onClick={share}>Share</button>}
      </PageHead>
      {error && <Problem>{error}</Problem>}
      {data.earliest === null ? <Empty>This account has no sessions yet.</Empty> : (
        <div className={`flex flex-col gap-5 transition-opacity ${stale ? "opacity-60" : ""}`}>
          <Day data={data} />
          {!r ? <Empty>Nothing was recorded in these 24 hours. Use the arrows above to find a day with data.</Empty> : <HourBody r={r} list={list} asked={query.get("chart")} study={study} linked />}
        </div>)}
    </>
  );
}

/** The report for one hour, or one of its charts up close. Shared links show this too, without the way out to Explore. */
export function HourBody({ r, list, asked, study, linked }: { r: HourReport; list: Track[]; asked: string | null; study: (id: string | null) => void; linked?: boolean }) {
  const track = list.find((t) => t.id === asked), chart = asked === "honey" || asked === "planters" || track ? asked : null;
  const more: Metric | "honey" | null = chart === "honey" || chart === "planters" ? chart : chart === "bear" ? "bears" : track?.group === "ability" ? "abilities" : null;
  return (
    <>
      {chart && <nav aria-label="Chart" className="flex items-center gap-2 text-[14px]">
        <button className="flex items-center gap-1.5 text-dim hover:text-ink" onClick={() => study(null)}><CaretLeftIcon weight="fill" size={11} />Hour report</button>
        <span className="text-faint">/</span><span>{track?.name ?? (chart === "honey" ? "Honey per second" : "Planters")}</span>
        {linked && more && <Link href={`/explore?metric=${more}${more === "abilities" ? `&item=${encodeURIComponent(track!.name)}` : ""}`} className="ml-auto underline underline-offset-4">See over time</Link>}</nav>}
      {chart === "planters" ? <PlanterStudy r={r} /> : <>
        {!chart && <Summary r={r} study={study} />}
        <Timeline r={r} list={list} only={chart} study={study} />
        {chart && <dl className="panel grid grid-cols-2 gap-x-8 gap-y-5 p-5 lg:grid-cols-4">
          {chart === "honey" ? <HoneyStats r={r} /> : track!.stats.map(([label, value, sub]) => <Figure key={label} label={label} value={value} sub={sub} />)}</dl>}
      </>}
      {!chart && <p className="text-[13px] text-faint">The macro's log doesn't include pollen or other buffs such as Focus and Boost, so they aren't shown. Nectar is estimated from planters.</p>}
    </>
  );
}

/** 24 hours of honey. Each bar is a button that opens its hour. */
function Day({ data }: { data: Data }) {
  const [over, setOver] = useState<number | null>(null);
  const yT = ticks(Math.max(0, ...data.hours.map((h) => h.gain)), 3), max = yT.at(-1) || 1, end = data.from + 86400;
  const lit = data.hours.find((h) => h.t === over) ?? data.hours.find((h) => h.t === data.hour?.t);
  const go = (days: number) => setQuery({ from: data.from + days * 86400, hour: null });
  const arrow = "grid size-8 place-items-center rounded-[4px] border border-edge hover:bg-raised disabled:opacity-40 disabled:hover:bg-transparent";
  return (
    <section className="panel p-4" aria-labelledby="day">
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="day">Hourly honey</h2>
        <p className="mr-auto text-[13px] text-dim" aria-live="polite">{lit && <>{hour(lit.t)}: <span className="num text-ink">{honey(lit.gain)}</span>{lit.playing < 3540 && ` in ${span(lit.playing)} of play`}</>}</p>
        <div className="flex items-center gap-3"><p className="num text-xs text-dim">{day(data.from)}, {hour(data.from)} to {day(end)}, {hour(end)}</p>
        <div className="flex gap-1.5">
          <button className={arrow} aria-label="Previous 24 hours" disabled={data.from <= data.earliest!} onClick={() => go(-1)}><CaretLeftIcon weight="fill" size={13} /></button>
          <button className={arrow} aria-label="Next 24 hours" disabled={end > data.latest!} onClick={() => go(1)}><CaretRightIcon weight="fill" size={13} /></button>
        </div></div>
      </div>
      <div className="flex" onPointerLeave={() => setOver(null)}>
        <div className="relative mb-6 h-36 w-11 shrink-0" aria-hidden>{yT.map((v) => <span key={v} className="num absolute right-2 translate-y-1/2 text-[11px] leading-none text-faint" style={{ bottom: `${(v / max) * 100}%` }}>{honey(v)}</span>)}</div>
        <div className="relative min-w-0 flex-1">
          <div className="absolute inset-x-0 top-0 h-36" aria-hidden>{yT.map((v) => <i key={v} className="absolute inset-x-0 h-px bg-line" style={{ bottom: `${(v / max) * 100}%` }} />)}</div>
          <div className="relative flex gap-0.5">{data.hours.map((h, i) => {
            const on = h.t === data.hour?.t; return (
              <div key={h.t} className="min-w-0 flex-1">
                <button disabled={!h.secs} aria-pressed={on} aria-label={`${hour(h.t)}, ${h.secs ? `${honey(h.gain)} honey, ${span(h.playing)} of play` : "not recorded"}`}
                  onPointerEnter={() => setOver(h.secs ? h.t : null)} onFocus={() => setOver(h.t)} onBlur={() => setOver(null)} onClick={() => setQuery({ hour: h.t, from: data.from })}
                  className={`flex h-36 w-full items-end justify-center rounded-[3px] disabled:cursor-default ${on ? "bg-raised" : "enabled:hover:bg-raised/70"}`}>
                  <i className={`block w-full max-w-7 rounded-t-[4px] bg-honey ${on ? "" : "opacity-50"}`} style={{ height: `${(h.gain / max) * 100}%`, minHeight: h.gain ? 2 : 0 }} />
                </button>
                <div className="relative h-6">{i % 3 === 0 && <span className={`num absolute top-1.5 left-1/2 -translate-x-1/2 text-[11px] whitespace-nowrap text-faint ${i % 6 ? "max-sm:hidden" : ""}`}>{hour(h.t)}</span>}</div>
              </div>);
          })}</div>
        </div>
      </div>
    </section>
  );
}

const harvestedIn = (r: HourReport) => r.planters.filter((p) => p.harvested !== null && p.harvested >= r.t && p.harvested < r.t + 3600);
const growth = (p: Planter, r: HourReport) => harvestedIn(r).includes(p)
  ? p.unconfirmed ? "Harvest not confirmed" : p.growth === null ? "Harvested" : `Harvested at ${p.growth}%`
  : p.planted! >= r.t ? `Planted ${clock(p.planted!)}` : `Growing for ${span(r.t + recordedEnd(r) - p.planted!)}`;
const recordedEnd = (r: HourReport) => Math.min(3600, Math.max(60, ...r.segments.map((s) => s.t1 - r.t)));

const PlanterList = ({ r }: { r: HourReport }) => !r.planters.length ? <Empty>No planters in this hour.</Empty> : (
  <dl>{r.planters.map((p) => <Line key={p.planter + p.planted + p.harvested} value={<span className="flex items-center gap-3 font-sans text-[13px] tracking-normal">{harvestedIn(r).includes(p) && <NectarOf n={p.nectar} />}{growth(p, r)}</span>}
    label={<><Art of={p.planter} /><span className="truncate">{p.planter.replace(/ Planter$/, "")}</span><span className="truncate text-faint">{p.field ?? "Unknown field"}</span></>} />)}</dl>);

const Title = ({ children, onClick }: { children: string; onClick?: () => void }) => <h2 className="mb-2">{onClick ? <button className="flex items-center gap-1.5 hover:underline" onClick={onClick}>{children}<CaretRightIcon weight="fill" size={11} className="text-faint" /></button> : children}</h2>;

function Summary({ r, study }: { r: HourReport; study: (id: string) => void }) {
  const n = (kind: string) => r.counts.filter((c) => c.a === kind).reduce((a, c) => a + c.n, 0);
  return (
    <section className="panel grid gap-x-10 gap-y-6 p-5 md:grid-cols-2 xl:grid-cols-[1fr_1.5fr_1fr]" aria-label="Summary">
      <div>
        <Title onClick={() => study("honey")}>Honey</Title>
        <p className="mb-3 flex items-center gap-2.5 text-[2.2rem] leading-none font-medium tracking-[-0.02em]"><Art of="Honey" size={32} />{honey(r.gain, 2)}</p>
        <dl><Line label="Per hour while playing" value={r.playing ? honey((r.gain / r.playing) * 3600) : "0"} /><Line label="Active time" value={span(r.playing)} /><Line label="Rank in 24 hours" value={`${ordinal(r.rank)} of ${r.of}`} /></dl>
      </div>
      <div><Title onClick={() => study("planters")}>Planters</Title><PlanterList r={r} /></div>
      <div>
        <Title>Counts</Title>
        <dl>
          <Line label={<><Art of="balloon" />Balloons</>} value={r.balloons.n ? `${r.balloons.n}, ${honey(r.balloons.honey)}` : 0} />
          <Line label={<><Art of="Kills" />Bugs killed</>} value={n("kill")} />
          {r.counts.filter((c) => c.a === "collect").map((c) => <Line key={c.b} label={<><Art of={c.b!} />{c.b}</>} value={c.n} />)}
          {n("disconnect") > 0 && <Line label={<><Art of="disconnect" />Disconnects</>} value={n("disconnect")} />}
        </dl>
      </div>
    </section>
  );
}

function HoneyStats({ r }: { r: HourReport }) {
  const read = r.flow.reduce((a, f) => a + f.secs, 0), peak = Math.max(0, ...r.flow.map((f) => f.gain / f.secs));
  return (
    <>
      <Figure label="Average per second" value={honey(read ? r.gain / read : 0)} sub={`Highest reading ${honey(peak)}`} />
      <Figure label="Earned" value={honey(r.gain, 2)} sub={r.balloons.n ? `${honey(r.balloons.honey)} from ${r.balloons.n} ${r.balloons.n === 1 ? "balloon" : "balloons"}` : "No balloons"} />
      <Figure label="Active time" value={span(r.playing)} sub={KINDS.filter((k) => r.kinds[k.kind]).map((k) => `${k.label} ${percent(r.kinds[k.kind]! / Math.max(1, recorded(r)))}`).join(", ")} />
      <Figure label="Rank" value={ordinal(r.rank)} sub={`Of ${r.of} recorded hours in the 24 ending here`} />
    </>
  );
}

function PlanterStudy({ r }: { r: HourReport }) {
  const done = harvestedIn(r), sure = done.filter((p) => !p.unconfirmed);
  return (
    <section className="panel p-5">
      <h2 className="mb-3">Planters</h2><PlanterList r={r} />
      <dl className="mt-5 grid grid-cols-2 gap-x-8 gap-y-5 border-t border-line pt-5 lg:grid-cols-4">
        <Figure label="Harvested" value={String(sure.length)} sub={sure.map((p) => `${p.planter.replace(/ Planter$/, "")} in ${p.field ?? "an unknown field"}`).join(", ") || undefined} />
        <Figure label="Not confirmed" value={String(done.length - sure.length)} sub="Planted again with no harvest in the log" />
        <Figure label="Planted" value={String(r.planters.filter((p) => p.planted !== null && p.planted >= r.t && p.planted < r.t + 3600).length)} />
      </dl>
    </section>
  );
}
