import { CaretLeftIcon } from "@phosphor-icons/react/dist/csr/CaretLeft";
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight";
import type { ExploreAnswer, Metric, Series } from "../../shared.ts";
import { useApi, useShared } from "../api.ts";
import { Art } from "../Art.tsx";
import { type Bar, Bars, Spark } from "../Bars.tsx";
import { clock, date, day, honey, hour, hours, percent, span, startOfDay } from "../format.ts";
import { Link, navigate, setQuery, useLocation } from "../router.tsx";
import { AccountPicker, Empty, Figure, Line, Loading, PageHead, Problem, right, td, th, TimeSplit } from "../ui.tsx";

const RANGES = { "24h": "24 hours", "7d": "7 days", "14d": "14 days", "30d": "30 days", "90d": "90 days" };
type Range = keyof typeof RANGES;

const count = (v: number) => Math.round(v).toLocaleString(), tenths = (v: number) => v.toFixed(1);
interface Kind { title: string; /** Whose icon stands for all of them. */ of: string; total: string; format: (v: number) => string; average?: (v: number) => string; name?: (n: string) => string; none: string }
const METRICS: Record<Metric, Kind> = {
  kills: { title: "Kills", of: "Kills", total: "killed", format: count, average: tenths, name: (n) => (n === "Spider" ? "Spider bug" : n), none: "No kills logged." }, // the field has the same name
  planters: { title: "Planters", of: "planter", total: "harvested", format: count, average: tenths, name: (n) => n.replace(/ Planter$/, ""), none: "No harvests logged." },
  nectar: { title: "Nectar", of: "Satisfying", total: "from planters, estimated", format: hours, none: "No nectar from planters." },
  fields: { title: "Fields", of: "Pine Tree", total: "gathering", format: span, none: "No gathering logged." },
  abilities: { title: "Abilities", of: "Pop Star", total: "triggered", format: count, none: "No abilities logged." },
  bears: { title: "Bear Morph", of: "Bear Morph", total: "active", format: span, name: (n) => (/bear/i.test(n) ? n : `${n} Bear`), none: "No bear morph logged." },
  quests: { title: "Quests", of: "Quest", total: "taken", format: count, average: tenths, none: "No quests logged." },
  collected: { title: "Collected", of: "Collected", total: "collected", format: count, average: tenths, none: "Nothing collected." },
};
const ORDER = Object.keys(METRICS) as Metric[];
const sum = (v: number[]) => v.reduce((a, x) => a + x, 0);
const totalOf = (s: Series[]) => sum(s.map((x) => x.total));

/** Where each column begins, in this browser's time zone. The last edge is the end of the range. */
function edgesFor(range: Range, end: number | null): number[] {
  if (range === "24h") { const last = end ?? Math.floor(Date.now() / 3.6e6) * 3600 + 3600; return Array.from({ length: 25 }, (_, i) => last - (24 - i) * 3600); }
  const n = parseInt(range), last = new Date(startOfDay(end ?? Date.now() / 1000) * 1000);
  if (end === null) last.setDate(last.getDate() + 1);
  return Array.from({ length: n + 1 }, (_, i) => { const d = new Date(last); d.setDate(d.getDate() - (n - i)); return d.getTime() / 1000; });
}

function Versus({ now, then }: { now: number; then: number | undefined }) {
  if (!then) return null;
  const by = now / then - 1;
  return <>{Math.abs(by) < 0.005 ? "Same as" : by > 9.99 ? `${Math.round(now / then)} times` : `${percent(Math.abs(by))} ${by > 0 ? "more than" : "less than"}`} the period before</>;
}

export function Explore() {
  const { account } = useShared();
  const { query } = useLocation();
  const asked = query.get("range") ?? "", range: Range = asked in RANGES ? (asked as Range) : "7d", hourly = range === "24h";
  const end = Number(query.get("to")) || null, edges = edgesFor(range, end), from = edges[0]!, to = edges.at(-1)!;
  const m = query.get("metric") ?? "", metric = m === "honey" || m in METRICS ? (m as Metric | "honey") : null;
  const { data: e, error, stale } = useApi<ExploreAnswer>(`/api/explore?edges=${edges.join()}${account ? `&account=${account}` : ""}`);
  const move = (dir: number) => {
    const next = new Date(to * 1000);
    next.setDate(next.getDate() + dir * (hourly ? 1 : parseInt(range)));
    const t = next.getTime() / 1000;
    setQuery({ to: t >= edgesFor(range, null).at(-1)! ? null : t });
  };
  const arrow = "grid size-8 place-items-center rounded-[4px] border border-edge hover:bg-raised disabled:opacity-40 disabled:hover:bg-transparent";
  return (
    <>
      <PageHead title="Explore" note={hourly ? `${day(from)}, ${hour(from)} to ${day(to)}, ${hour(to)}` : `${day(from)} to ${day(to - 1)}`}>
        <AccountPicker />
        <div className="flex rounded-[4px] border border-edge p-0.5" role="group" aria-label="Range">{(Object.keys(RANGES) as Range[]).map((r) =>
          <button key={r} aria-pressed={r === range} aria-label={RANGES[r]} onClick={() => setQuery({ range: r, to: null })} className={`rounded-[3px] px-2.5 py-1 text-[13px] ${r === range ? "bg-raised font-medium text-ink" : "text-dim hover:text-ink"}`}>{r}</button>)}</div>
        <div className="flex gap-1.5">
          <button className={arrow} aria-label={`Previous ${RANGES[range]}`} onClick={() => move(-1)}><CaretLeftIcon weight="fill" size={13} /></button>
          <button className={arrow} aria-label={`Next ${RANGES[range]}`} disabled={end === null} onClick={() => move(1)}><CaretRightIcon weight="fill" size={13} /></button>
        </div>
      </PageHead>
      {error && <Problem>{error}</Problem>}
      {!e ? !error && <Loading /> : <div className={`flex flex-col gap-5 transition-opacity ${stale ? "opacity-60" : ""}`}>
        {!e.sessions.length ? <div className="panel px-5 py-3"><Empty>Nothing was recorded in this range. Try a longer one, or go back with the arrow above.</Empty></div>
          : metric ? <Study e={e} metric={metric} hourly={hourly} item={query.get("item")} /> : <Report e={e} hourly={hourly} />}
      </div>}
    </>
  );
}

/** Turn values into bars. A column nobody played in is empty, not zero. */
const bars = (e: ExploreAnswer, hourly: boolean, value: (i: number) => number, part?: (i: number) => number): Bar[] => e.edges.slice(0, -1).map((t, i) => (
  { key: t, tick: hourly ? hour(t) : date(t), label: hourly ? `${day(t)}, ${hour(t)}` : day(t), value: value(i), part: part?.(i), empty: !e.playing[i] && !value(i) }));
/** Graphs shows 24 hours at a time, so a day opens whole and an hour opens by itself. */
const inGraphs = (t: number, hourly: boolean) => (hourly ? `/graphs?hour=${t}` : `/graphs?from=${t}`);

function Report({ e, hourly }: { e: ExploreAnswer; hourly: boolean }) {
  const gain = sum(e.honey), playing = sum(e.playing), b = e.before, unit = hourly ? "hour" : "day";
  // A few minutes of play say nothing about pace.
  const pace = (i: number) => (e.playing[i]! >= 300 ? (e.honey[i]! / e.playing[i]!) * 3600 : 0);
  return (
    <>
      <section className="panel p-5">
        <h2><button className="flex items-center gap-1.5 hover:underline" onClick={() => setQuery({ metric: "honey" })}>Honey by {unit}<CaretRightIcon weight="fill" size={11} className="text-faint" /></button></h2>
        <Bars bars={bars(e, hourly, (i) => e.honey[i]!)} format={honey} height={180} onPick={(t) => navigate(inGraphs(t, hourly))} hint={`Pick ${hourly ? "an hour" : "a day"} to open it in Graphs`} />
      </section>
      <dl className="panel grid grid-cols-2 gap-x-8 gap-y-5 p-5 lg:grid-cols-4">
        <Figure label="Honey per hour" value={honey((gain / Math.max(1, playing)) * 3600)} sub={b ? <Versus now={gain / Math.max(1, playing)} then={b.honey / Math.max(1, b.playing)} /> : "Nothing recorded in the period before"} />
        <Figure label="Honey" value={honey(gain, 2)} sub={b && <Versus now={gain} then={b.honey} />} />
        <Figure label="Active time" value={span(playing)} sub={b && <Versus now={playing} then={b.playing} />} />
        <Figure label="Sessions" value={String(e.sessions.length)} sub={b && `${b.sessions} in the period before`} />
      </dl>
      <section className="panel p-5"><h2>Honey per hour of play</h2><Bars bars={bars(e, hourly, pace)} format={honey} hint={`The pace, however long you played that ${unit}`} /></section>
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">{ORDER.map((id) => <Card key={id} m={METRICS[id]} s={e.metrics[id]} n={e.honey.length} onOpen={() => setQuery({ metric: id, item: null })} />)}</div>
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="panel p-5"><h2 className="mb-3">Where the time went</h2><TimeSplit kinds={e.time} total={sum(Object.values(e.time))} />
          <dl className="mt-3 border-t border-line">
            <Line label={<><Art of="balloon" />Balloons converted</>} value={`${count(sum(e.balloons))}, ${honey(sum(e.balloonHoney))}`} />
            {e.haste !== null && <Line label={<><Art of="Haste" />Average Haste</>} value={`${e.haste.toFixed(1)}x`} />}
          </dl>
        </section>
        <section className="panel min-w-0 p-5"><h2 className="mb-3">Sessions</h2><div className="max-h-80 overflow-auto"><table className="w-full text-[14px]">
          <thead><tr><th className={th}>Started</th><th className={th}>Length</th><th className={th + right}>Honey</th></tr></thead>
          <tbody>{e.sessions.map((s) => <tr key={s.id}>
            <td className={td}><Link href={`/sessions?id=${s.id}`} className="underline decoration-edge underline-offset-4 hover:decoration-ink">{day(s.t)}, {clock(s.t)}</Link></td>
            <td className={td + " text-dim"}>{span(s.t1 - s.t)}{s.open ? ", going on" : ""}</td><td className={td + right + " num"}>{honey(s.gain)}</td></tr>)}</tbody>
        </table></div></section>
      </div>
    </>
  );
}

function Card({ m, s, n, onOpen }: { m: Kind; s: Series[]; n: number; onOpen: () => void }) {
  const name = (x: Series) => m.name?.(x.name) ?? x.name;
  return (
    <button onClick={onOpen} disabled={!s.length} className="panel flex min-w-0 flex-col p-5 text-left enabled:hover:border-edge! disabled:cursor-default">
      <span className="flex w-full items-center gap-3"><Art of={m.of} size={28} />
        <span className="min-w-0"><span className="block font-semibold">{m.title}</span><span className="block truncate text-[13px] text-dim"><span className="num text-ink">{m.format(totalOf(s))}</span> {m.total}</span></span>
        {s.length > 0 && <CaretRightIcon weight="fill" size={11} className="ml-auto shrink-0 text-faint" />}</span>
      {!s.length ? <span className="pt-4 text-[14px] text-faint">{m.none}</span> : <>
        <span className="mt-3 mb-2 block w-full"><Spark values={Array.from({ length: n }, (_, i) => sum(s.map((x) => x.values[i]!)))} /></span>
        {s.slice(0, 3).map((x) => <span key={x.name} className="flex w-full items-center gap-2 border-t border-line py-1.5 text-[14px]"><Art of={name(x)} size={18} /><span className="truncate">{name(x)}</span><span className="num ml-auto text-dim">{m.format(x.total)}</span></span>)}
        {s.length > 3 && <span className="w-full border-t border-line pt-1.5 text-[13px] text-faint">{s.length - 3} more</span>}</>}
    </button>);
}

/** One number up close: its totals, its bars, and what it's made of. */
function Study({ e, metric, hourly, item }: { e: ExploreAnswer; metric: Metric | "honey"; hourly: boolean; item: string | null }) {
  const m = metric === "honey" ? null : METRICS[metric], s = metric === "honey" ? [] : e.metrics[metric];
  const one = s.find((x) => x.name === item), name = (x: Series) => m?.name?.(x.name) ?? x.name;
  const values = metric === "honey" ? e.honey : e.honey.map((_, i) => sum(s.map((x) => x.values[i]!))), shown = one?.values ?? values;
  const format = m?.format ?? honey, average = m?.average ?? format, unit = hourly ? "hour" : "day", title = m?.title ?? "Honey";
  const total = sum(shown), played = e.playing.filter((p, i) => p > 0 || values[i]! > 0).length;
  const top = shown.reduce((a, v, i) => (v > shown[a]! ? i : a), 0), t = e.edges[top]!;
  const before = one || !e.before ? undefined : metric === "honey" ? e.before.honey : e.before.metrics[metric];
  return (
    <>
      <nav aria-label="Metric" className="flex items-center gap-2 text-[14px]">
        <button className="flex items-center gap-1.5 text-dim hover:text-ink" onClick={() => setQuery({ metric: null, item: null })}><CaretLeftIcon weight="fill" size={11} />Whole range</button>
        <span className="text-faint">/</span><span>{title}{one && `, ${name(one)}`}</span></nav>
      <dl className="panel grid grid-cols-2 gap-x-8 gap-y-5 p-5 lg:grid-cols-4">
        <Figure label="Total" value={format(total)} sub={<Versus now={total} then={before} />} />
        <Figure label={`Average per ${unit}`} value={average(total / Math.max(1, played))} sub={`Over ${played} ${unit}${played === 1 ? "" : "s"} with play`} />
        <Figure label={`Best ${unit}`} value={format(shown[top]!)} sub={total > 0 && <Link href={inGraphs(t, hourly)} className="underline underline-offset-4">{hourly ? `${day(t)}, ${hour(t)}` : day(t)} in Graphs</Link>} />
        <Figure label="Per hour of play" value={average((total / Math.max(1, sum(e.playing))) * 3600)} />
      </dl>
      <section className="panel p-5"><h2>{title} by {unit}</h2>
        <Bars bars={bars(e, hourly, (i) => values[i]!, one && ((i) => one.values[i]!))} format={format} height={240} onPick={(k) => navigate(inGraphs(k, hourly))}
          hint={one ? `Bright: ${name(one)}. Pale: the rest.` : `Pick ${hourly ? "an hour" : "a day"} to open it in Graphs`}
          read={one && ((b) => <><span className="num text-ink">{format(b.part!)}</span> of {format(b.value)}</>)} />
      </section>
      {m && s.length > 0 && <section className="panel p-5"><h2>Made up of</h2><p className="mb-2 text-[13px] text-faint">Pick one to see its share in the chart</p>
        {s.map((x) => (
          <button key={x.name} aria-pressed={x === one} onClick={() => setQuery({ item: x === one ? null : x.name })} className={`flex w-full items-center gap-2.5 border-t border-line py-2 pr-2 pl-1 text-left text-[14px] ${x === one ? "bg-raised" : "hover:bg-raised/60"}`}>
            <Art of={name(x)} size={22} /><span className="w-40 truncate max-sm:w-24">{name(x)}</span>
            <span className="h-1.5 min-w-0 flex-1"><i className="block h-full rounded-[2px] bg-buff" style={{ width: `${(x.total / s[0]!.total) * 100}%` }} /></span>
            <span className="num w-20 text-right">{m.format(x.total)}</span><span className="num w-10 text-right text-xs text-faint">{percent(x.total / totalOf(s))}</span>
          </button>))}
      </section>}
    </>
  );
}
