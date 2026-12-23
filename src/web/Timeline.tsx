import { memo, useCallback, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight";
import type { HourReport } from "../shared.ts";
import { Art } from "./Art.tsx";
import { clock, honey, span, ticks } from "./format.ts";
import type { Track } from "./tracks.ts";
import { KINDS } from "./ui.tsx";
import { useWidth } from "./useWidth.ts";

const PAD = 17; // panel padding and border, so every row shares one time axis
const LANE = 14;
const colorOf = (kind: string | null) => KINDS.find((k) => k.kind === kind)?.color ?? "var(--color-edge)";

interface Layout { t0: number; w: number; gutter: number; narrow: boolean }
const x = (l: Layout, t: number) => ((t - l.t0) / 3600) * l.w;

function Axis({ l }: { l: Layout }) {
  const step = l.narrow ? 1200 : 600;
  return (
    <svg width={l.w} height={20} className="block overflow-visible" style={{ marginLeft: l.gutter }} aria-hidden>
      {Array.from({ length: 3600 / step + 1 }, (_, i) => l.t0 + i * step).map((t, i, all) =>
        <text key={t} x={x(l, t)} y={15} textAnchor={i === 0 ? "start" : i === all.length - 1 ? "end" : "middle"} className="num" fontSize={11} fill="var(--color-faint)">{clock(t)}</text>)}
    </svg>
  );
}
const Grid = ({ l, height }: { l: Layout; height: number }) => <>{[600, 1200, 1800, 2400, 3000].map((s) => <line key={s} x1={x(l, l.t0 + s)} x2={x(l, l.t0 + s)} y1={0} y2={height} stroke="var(--color-line)" />)}</>;

function HoneyChart({ r, l, height }: { r: HourReport; l: Layout; height: number }) {
  const rates = r.flow.map((f) => ({ ...f, v: f.gain / (f.t1 - f.t) }));
  const yT = ticks(Math.max(0, ...rates.map((f) => f.v)), 4), max = yT.at(-1) || 1, y = (v: number) => 6 + (height - 6) * (1 - v / max);
  return (
    <svg width={l.w} height={height + LANE + 10} className="block overflow-visible" style={{ marginLeft: l.gutter }} aria-hidden>
      <defs><pattern id="hatch-hour" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="var(--color-down)" /><rect width="1.6" height="5" fill="var(--color-surface)" /></pattern></defs>
      {yT.map((v) => <g key={v}><line x1={0} x2={l.w} y1={y(v)} y2={y(v)} stroke="var(--color-line)" /><text x={-8} y={y(v) + 4} textAnchor="end" className="num" fontSize={11} fill="var(--color-faint)">{honey(v)}</text></g>)}
      {rates.filter((f) => f.v > 0).map((f) => <rect key={f.t} x={x(l, f.t)} width={Math.max(1, x(l, f.t1) - x(l, f.t))} y={y(f.v)} height={height - y(f.v)} fill={colorOf(f.kind)} />)}
      <g transform={`translate(0 ${height + 10})`}>
        <rect width={l.w} height={LANE} fill="var(--color-raised)" />
        {r.segments.map((s) => <rect key={s.t} x={x(l, s.t)} width={Math.max(1, x(l, s.t1) - x(l, s.t))} height={LANE} fill={s.kind === "down" ? "url(#hatch-hour)" : colorOf(s.kind)} />)}
      </g>
    </svg>
  );
}

function Row({ track, l, height, onStudy }: { track: Track; l: Layout; height: number; onStudy?: (id: string) => void }) {
  const peak = Math.max(1, ...(track.steps ?? []).map((s) => s.v)), lane = Math.min(18, height - 12);
  const label = <><Art of={track.name} size={22} />{!l.narrow && <span className="min-w-0 flex-1 text-left leading-tight">{track.name}</span>}<span className={`num shrink-0 text-dim ${l.narrow ? "text-[11px]" : "text-xs"}`}>{track.value}</span></>;
  const box = `flex h-full items-center rounded-[4px] text-[13px] ${l.narrow ? "flex-col justify-center gap-0" : "gap-2 pr-3 pl-1"}`;
  return (
    <div className="flex items-center border-t border-line first:border-t-0" style={{ height }}>
      <div className="h-full shrink-0 py-1" style={{ width: l.gutter }}>
        {onStudy ? <button className={box + " w-full hover:bg-raised"} aria-label={`Study ${track.name}, ${track.value}`} onClick={() => onStudy(track.id)}>{label}</button> : <div className={box}>{label}</div>}
      </div>
      <svg width={l.w} height={height - 1} className="block" aria-hidden>
        <Grid l={l} height={height} />
        {track.steps?.map((s) => { const h = (s.v / peak) * (height - 12); return <rect key={s.t} x={x(l, s.t)} width={Math.max(0.5, x(l, s.t1) - x(l, s.t) + 0.3)} y={height - 4 - h} height={h} fill="var(--color-buff)" />; })}
        {track.spans && <rect y={(height - lane) / 2} width={l.w} height={lane} fill="var(--color-raised)" opacity={0.6} />}
        {track.spans?.map(([a, b]) => <rect key={a} x={x(l, a)} width={Math.max(1.5, x(l, b) - x(l, a))} y={(height - lane) / 2} height={lane} fill="var(--color-buff)" />)}
        {track.steps && <line x1={0} x2={l.w} y1={height - 4} y2={height - 4} stroke="var(--color-edge)" />}
      </svg>
    </div>
  );
}

const Heading = ({ title, note, onClick }: { title: string; note: string; onClick?: () => void }) => (
  <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
    <h2>{onClick ? <button className="flex items-center gap-1.5 hover:underline" onClick={onClick}>{title}<CaretRightIcon weight="fill" size={11} className="text-faint" /></button> : title}</h2>
    <p className="text-[13px] text-faint">{note}</p>
  </div>
);
const Legend = () => <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-dim">{KINDS.map((k) => <li key={k.kind} className="flex items-center gap-1.5"><i className="size-2.5 rounded-[2px]" style={{ background: k.color }} />{k.label}</li>)}</ul>;

const Rows = memo(function Rows({ r, list, l, only, study }: { r: HourReport; list: Track[]; l: Layout; only: string | null; study: (id: string) => void }) {
  const one = only ? list.find((t) => t.id === only) : null;
  if (one) return <section className="panel p-4"><Heading title={one.name} note={`${clock(r.t)} to ${clock(r.t + 3600)}`} /><Row track={one} l={l} height={one.steps ? 200 : 72} /><Axis l={l} /></section>;
  const honeyPanel = (
    <section className="panel p-4">
      <Heading title="Honey per second" note="Coloured by what the macro was mostly doing" onClick={only ? undefined : () => study("honey")} />
      {r.flow.length ? <HoneyChart r={r} l={l} height={only ? 300 : 200} /> : <p className="py-8 text-center text-[14px] text-faint">No honey readings in this hour.</p>}
      <Axis l={l} /><Legend />
    </section>);
  if (only) return honeyPanel;
  const group = (id: Track["group"], title: string, note: string, height: number) => { const g = list.filter((t) => t.group === id); return (
    <section className="panel p-4"><Heading title={title} note={note} />{g.length ? <>{g.map((t) => <Row key={t.id} track={t} l={l} height={height} onStudy={study} />)}<Axis l={l} /></> : <p className="py-4 text-[14px] text-faint">None logged in this hour.</p>}</section>); };
  return <div className="flex flex-col gap-5">{honeyPanel}{group("buff", "Buffs", "Average level, or share of the time active", 60)}{group("ability", "Abilities", "Times triggered, and how long each stayed active", 40)}</div>;
});

/** Every chart for one hour on one time axis, with a single crosshair through all of them. */
export function Timeline({ r, list, only, study }: { r: HourReport; list: Track[]; only: string | null; study: (id: string) => void }) {
  const [ref, full] = useWidth<HTMLDivElement>();
  const [at, setAt] = useState<number | null>(null);
  const narrow = full < 620, gutter = narrow ? 46 : 176, w = Math.max(0, full - 2 * PAD - gutter);
  const l = useMemo(() => ({ t0: r.t, w, gutter, narrow }), [r.t, w, gutter, narrow]);
  const shown = only && only !== "honey" ? list.filter((t) => t.id === only) : only ? [] : list;

  const move = useCallback((e: PointerEvent<HTMLDivElement>) => {
    const p = e.clientX - e.currentTarget.getBoundingClientRect().left - PAD - gutter;
    setAt(p < 0 || p > w ? null : r.t + (p / w) * 3600);
  }, [gutter, w, r.t]);
  const key = (e: KeyboardEvent) => {
    const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (e.key === "Escape") setAt(null);
    if (!dir) return;
    e.preventDefault();
    setAt((a) => Math.min(r.t + 3599, Math.max(r.t, (a ?? (dir > 0 ? r.t : r.t + 3600)) + dir * 15)));
  };
  const flow = at === null ? null : r.flow.find((f) => f.t <= at && at < f.t1), doing = at === null ? null : r.segments.find((s) => s.t <= at && at < s.t1);
  const left = at === null ? 0 : PAD + gutter + x(l, at);
  const line = (k: string, v: string) => <div key={k} className="flex justify-between gap-4"><span className="text-dim">{k}</span><span className="num truncate">{v}</span></div>;
  return (
    <div ref={ref} className="relative touch-pan-y" tabIndex={0} role="group" aria-label={`Charts from ${clock(r.t)} to ${clock(r.t + 3600)}. Use the left and right arrow keys to read values.`}
      onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)} onKeyDown={key} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setAt(null); }}>
      {w > 0 && <Rows r={r} list={list} l={l} only={only} study={study} />}
      {at !== null && <>
        <div className="pointer-events-none absolute inset-y-0 w-px bg-ink/60" style={{ left }} />
        <div role="status" className="pointer-events-none absolute top-12 z-10 w-60 rounded-[5px] border border-edge bg-raised p-3 text-[13px] shadow-lg" style={{ left: left > full / 2 ? left - 252 : left + 12 }}>
          <div className="num mb-1 text-xs text-dim">{clock(at)}</div>
          {(!only || only === "honey") && <>
            {line("Honey per second", flow ? honey(flow.gain / (flow.t1 - flow.t)) : "No reading")}
            {line(KINDS.find((k) => k.kind === doing?.kind)?.label ?? "No activity logged", doing ? doing.detail ?? span(doing.t1 - doing.t) : "")}
          </>}
          {shown.filter((t) => t.group === "buff").map((t) => line(t.name, t.at(at) ?? (t.steps ? "Not read" : "None")))}
          {shown.some((t) => t.group === "ability") && <div className="mt-1 border-t border-line pt-1 text-dim">{shown.filter((t) => t.group === "ability" && t.at(at)).map((t) => t.name).join(", ") || "No abilities active"}</div>}
        </div>
      </>}
    </div>
  );
}
