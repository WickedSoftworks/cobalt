import { useState } from "react";
import type { Segment } from "../shared.ts";
import { clock, ticks } from "./format.ts";
import { KINDS } from "./ui.tsx";

export interface Bar {
  key: number;
  /** Under the bar. */
  tick: string;
  /** In full, for the reading above the chart. */
  label: string;
  value: number;
  /** The part of it being looked at. */
  part?: number;
  /** Nothing was recorded, which isn't the same as zero. */
  empty?: boolean;
}

/** Bars over time. Each one is a button when `onPick` is given. */
export function Bars({ bars, format, onPick, height = 144, read, hint }: {
  bars: Bar[]; format: (v: number) => string; onPick?: (key: number) => void; height?: number; read?: (b: Bar) => React.ReactNode; hint?: string;
}) {
  const [over, setOver] = useState<number | null>(null);
  const yT = ticks(Math.max(0, ...bars.map((b) => b.value)), 3), max = yT.at(-1) || 1, lit = bars.find((b) => b.key === over);
  const every = Math.ceil(bars.length / 8), few = every * 2;
  const column = "flex w-full items-end justify-center rounded-[3px] hover:bg-raised/70 disabled:cursor-default disabled:hover:bg-transparent";
  return (
    <div onPointerLeave={() => setOver(null)}>
      <p className="mb-2 min-h-5 text-[13px] text-dim" aria-live="polite">{lit ? <>{lit.label}: {lit.empty ? "nothing recorded" : read ? read(lit) : <span className="num text-ink">{format(lit.value)}</span>}</> : hint}</p>
      <div className="flex">
        <div className="relative w-12 shrink-0" style={{ height }} aria-hidden>{yT.map((v) => <span key={v} className="num absolute right-2 translate-y-1/2 text-[11px] leading-none text-faint" style={{ bottom: `${(v / max) * 100}%` }}>{format(v)}</span>)}</div>
        <div className="relative min-w-0 flex-1">
          <div className="absolute inset-x-0 top-0" style={{ height }} aria-hidden>{yT.map((v) => <i key={v} className="absolute inset-x-0 h-px bg-line" style={{ bottom: `${(v / max) * 100}%` }} />)}</div>
          <div className={`relative flex ${bars.length > 40 ? "gap-px" : "gap-0.5"}`}>{bars.map((b, i) => {
            const label = `${b.label}: ${b.empty ? "nothing recorded" : format(b.value)}`;
            const see = { onPointerEnter: () => setOver(b.key), onFocus: () => setOver(b.key), onBlur: () => setOver(null), style: { height }, className: column };
            const bar = (
              <span className="relative block w-full max-w-7 overflow-hidden rounded-t-[4px]" style={{ height: `${(b.value / max) * 100}%`, minHeight: b.value > 0 ? 2 : 0 }}>
                <i className={`absolute inset-0 bg-honey ${b.part !== undefined ? "opacity-30" : ""}`} />
                {b.part !== undefined && <i className="absolute inset-x-0 bottom-0 bg-honey" style={{ height: `${b.value ? (b.part / b.value) * 100 : 0}%` }} />}
              </span>);
            return (
              <div key={b.key} className="min-w-0 flex-1">
                {onPick ? <button {...see} disabled={b.empty} aria-label={label} onClick={() => onPick(b.key)}>{bar}</button> : <div {...see} tabIndex={0} role="img" aria-label={label}>{bar}</div>}
                <div className="relative h-6" aria-hidden>{i % every === 0 && <span className={`num absolute top-1.5 left-1/2 -translate-x-1/2 text-[11px] whitespace-nowrap text-faint ${i % few ? "max-sm:hidden" : ""}`}>{b.tick}</span>}</div>
              </div>);
          })}</div>
        </div>
      </div>
    </div>
  );
}

/** A shape without numbers, for cards that state the total beside it. */
export function Spark({ values }: { values: number[] }) {
  const max = Math.max(...values, 0) || 1;
  return (
    <span className={`flex h-9 items-end ${values.length > 40 ? "gap-px" : "gap-0.5"}`} aria-hidden>
      {values.map((v, i) => <i key={i} className="min-w-0 flex-1 rounded-t-[2px] bg-buff" style={{ height: v > 0 ? `max(2px, ${(v / max) * 100}%)` : 1, opacity: v > 0 ? 1 : 0.35 }} />)}
    </span>);
}

type Minute = { gain: number; kind: Segment["kind"] | null };
/** The past hour, one bar a minute, coloured by what the macro mostly did. `mark` is where the clock hour began. */
export function Minutes({ minutes, from, mark, height, format }: { minutes: Minute[]; from: number; mark: number; height: number; format?: (v: number) => string }) {
  const [over, setOver] = useState<number | null>(null);
  const max = Math.max(...minutes.map((m) => m.gain), 0) || 1, m = over === null ? null : minutes[over]!, at = (mark - from) / 3600;
  const kind = (k: Minute["kind"]) => KINDS.find((x) => x.kind === k);
  return (
    <span className="block" onPointerLeave={() => setOver(null)}>
      {format && <span className="mb-2 block min-h-5 text-[13px] text-dim">{m ? <>{clock(from + over! * 60)}: <span className="num text-ink">{format(m.gain)}</span>, {(kind(m.kind)?.label ?? "Nothing logged").toLowerCase()}</> : "Point at a minute to read it"}</span>}
      <span className="relative flex items-end gap-px rounded-[3px] bg-raised/50" style={{ height }} role="img" aria-label="Honey made in each of the past 60 minutes">
        {minutes.map((x, i) => (
          <span key={i} className={`flex h-full min-w-0 flex-1 items-end ${format ? "hover:bg-raised" : ""}`} onPointerEnter={format && (() => setOver(i))}>
            <i className="block w-full" style={{ height: x.gain > 0 ? `max(2px, ${(x.gain / max) * 100}%)` : x.kind ? 2 : 0, background: kind(x.kind)?.color ?? "var(--color-edge)", opacity: x.gain > 0 ? 1 : 0.6 }} />
          </span>))}
        {at > 0 && at < 1 && <i className="pointer-events-none absolute inset-y-0 border-l border-dashed border-edge" style={{ left: `${at * 100}%` }} />}
      </span>
      {format && <span className="num mt-1.5 flex justify-between text-[11px] text-faint" aria-hidden><span>{clock(from)}</span><span>{clock(from + 1800)}</span><span>{clock(from + 3600)}</span></span>}
    </span>
  );
}
