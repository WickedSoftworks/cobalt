import { useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Overview, Segment } from "../shared.ts";
import { clock, honey, percent, span, ticks } from "./format.ts";
import { useWidth } from "./useWidth.ts";

export const KINDS: { kind: Segment["kind"]; label: string; color: string }[] = [
  { kind: "gather", label: "Gathering", color: "var(--color-gather)" },
  { kind: "convert", label: "Converting", color: "var(--color-convert)" },
  { kind: "combat", label: "Bugs", color: "var(--color-combat)" },
  { kind: "chores", label: "Planters, quests", color: "var(--color-chores)" },
  { kind: "travel", label: "Travelling", color: "var(--color-travel)" },
  { kind: "down", label: "Not playing", color: "var(--color-down)" },
];

const CURVE = 188, LANE = 20, BAR = 12, GAP = 22, AXIS = 24, TOP = 10;

function timeTicks(t0: number, t1: number, room: number): number[] {
  const step = [300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400].find((s) => (t1 - t0) / s <= room) ?? 86400;
  const tz = new Date(t0 * 1000).getTimezoneOffset() * 60;
  const out: number[] = [];
  for (let t = Math.ceil((t0 - tz) / step) * step + tz; t <= t1; t += step) out.push(t);
  return out;
}

export function Recorder({ data }: { data: Overview }) {
  const [ref, full] = useWidth<HTMLDivElement>();
  const [at, setAt] = useState<number | null>(null);
  const narrow = full < 620;
  const left = narrow ? 0 : 148, right = narrow ? 44 : 60;
  const w = Math.max(0, full - left - right);
  const t0 = data.session.t, t1 = Math.max(data.session.t1, t0 + 60);
  const x = (t: number) => ((t - t0) / (t1 - t0)) * w;

  // Honey is banked in bursts at the hive, so raw slices swing between zero and a spike.
  // Averaging over a few gather-and-convert rounds shows the actual pace.
  const windowSecs = t1 - t0 > 2 * 3600 ? 1800 : Math.max(data.bucket, 300);
  const perHour = useMemo(() => data.rate.map((b) => {
    const mid = Math.min(t1, Math.max(t0, b.t + data.bucket / 2));
    const from = Math.max(t0, mid - windowSecs / 2), to = Math.min(t1, mid + windowSecs / 2);
    let gain = 0;
    for (const r of data.rate) {
      const a = Math.max(r.t, t0), z = Math.min(r.t + data.bucket, t1);
      const shared = Math.min(z, to) - Math.max(a, from);
      if (shared > 0) gain += (r.gain * shared) / (z - a);
    }
    return { t: mid, v: to > from ? (gain / (to - from)) * 3600 : 0 };
  }), [data, t0, t1, windowSecs]);

  const yTicks = ticks(Math.max(...perHour.map((p) => p.v), 0), 4);
  const yMax = yTicks.at(-1) || 1;
  const y = (v: number) => TOP + (CURVE - TOP) * (1 - v / yMax);
  const path = perHour.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join("");

  const total = t1 - t0;
  const lanes = KINDS.filter((k) => data.kinds[k.kind]);
  const lanesTop = CURVE + GAP;
  const abilitiesTop = lanesTop + lanes.length * LANE + (data.abilities.length ? GAP : 0);
  const bottom = abilitiesTop + data.abilities.length * LANE;
  const height = bottom + AXIS;

  const segment = at === null ? null : data.segments.find((s) => s.t <= at && at < s.t1);
  const nearest = at === null ? null : perHour.reduce<{ t: number; v: number } | null>((a, p) => (!a || Math.abs(p.t - at) < Math.abs(a.t - at) ? p : a), null);
  const up = at === null ? [] : data.abilities.filter((a) => a.spans.some(([s, e]) => s <= at && at <= e));

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    setAt(t0 + Math.min(1, Math.max(0, px / w)) * (t1 - t0));
  };
  const key = (e: KeyboardEvent) => {
    const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (e.key === "Escape") setAt(null);
    if (!dir) return;
    e.preventDefault();
    setAt((a) => Math.min(t1, Math.max(t0, (a ?? (dir > 0 ? t0 : t1)) + dir * data.bucket)));
  };

  const label = (text: string, share: string, top: number) => (
    <div key={text} className="absolute left-0 flex items-center justify-between pr-4 text-[13px] text-dim" style={{ top, height: LANE, width: left }}>
      <span className="truncate">{text}</span><span className="num text-xs text-faint">{share}</span>
    </div>
  );

  return (
    <section aria-labelledby="rec" className="panel p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 id="rec">Recorder</h2>
        <p className="text-[13px] text-faint">Honey per hour ({span(windowSecs)} average), what the macro was doing, and which abilities were up</p>
      </div>
      <div ref={ref} className="relative" style={{ height }}>
        {!narrow && w > 0 && <>
          <div className="absolute left-0 text-[13px] text-dim" style={{ top: TOP - 8 }}>Honey per hour</div>
          {lanes.map((k, i) => label(k.label, percent(data.kinds[k.kind]! / total), lanesTop + i * LANE))}
          {data.abilities.map((a, i) => label(a.name, percent(a.secs / total), abilitiesTop + i * LANE))}
        </>}
        {w > 0 && (
          <svg width={w + right} height={height} className="absolute top-0 touch-pan-y" style={{ left }} tabIndex={0} role="img"
            aria-label={`Timeline from ${clock(t0)} to ${clock(t1)}. Use the left and right arrow keys to read values.`}
            onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)} onKeyDown={key} onBlur={() => setAt(null)}>
            <defs>
              <pattern id="hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="5" height="5" fill="var(--color-down)" /><rect width="1.6" height="5" fill="var(--color-surface)" />
              </pattern>
            </defs>
            {yTicks.map((v) => (
              <g key={v}>
                <line x1={0} x2={w} y1={y(v)} y2={y(v)} stroke="var(--color-line)" />
                <text x={w + 8} y={y(v) + 4} className="num" fontSize={11} fill="var(--color-faint)">{honey(v)}</text>
              </g>
            ))}
            {data.outages.filter((o) => o.t1 - o.t > total / 400).map((o) => (
              <rect key={o.t} x={x(o.t)} width={x(o.t1) - x(o.t)} y={TOP} height={CURVE - TOP} fill="var(--color-down)" opacity={0.09} />
            ))}
            <path d={path} fill="none" stroke="var(--color-honey)" strokeWidth={2} strokeLinejoin="round" />
            {lanes.map((k, i) => (
              <g key={k.kind} transform={`translate(0 ${lanesTop + i * LANE + (LANE - BAR) / 2})`}>
                <rect width={w} height={BAR} fill="var(--color-raised)" opacity={0.6} />
                {data.segments.filter((s) => s.kind === k.kind).map((s) => (
                  <rect key={s.t} x={x(s.t)} width={Math.max(1.5, x(s.t1) - x(s.t))} height={BAR} fill={k.kind === "down" ? "url(#hatch)" : k.color} />
                ))}
              </g>
            ))}
            {data.abilities.map((a, i) => (
              <g key={a.name} transform={`translate(0 ${abilitiesTop + i * LANE + (LANE - BAR) / 2})`}>
                <rect width={w} height={BAR} fill="var(--color-raised)" opacity={0.6} />
                {a.spans.map(([s, e]) => <rect key={s} x={x(s)} width={Math.max(1.5, x(e) - x(s))} height={BAR} fill="var(--color-edge)" />)}
              </g>
            ))}
            {timeTicks(t0, t1, narrow ? 3 : Math.floor(w / 90)).map((t) => (
              <g key={t}>
                <line x1={x(t)} x2={x(t)} y1={bottom + 2} y2={bottom + 7} stroke="var(--color-edge)" />
                <text x={x(t)} y={bottom + 20} textAnchor={x(t) < 24 ? "start" : "middle"} className="num" fontSize={11} fill="var(--color-faint)">{clock(t)}</text>
              </g>
            ))}
            {at !== null && <>
              <line x1={x(at)} x2={x(at)} y1={TOP} y2={bottom} stroke="var(--color-ink)" strokeOpacity={0.6} />
              {nearest && <circle cx={x(nearest.t)} cy={y(nearest.v)} r={4.5} fill="var(--color-honey)" stroke="var(--color-surface)" strokeWidth={2} />}
            </>}
          </svg>
        )}
        {at !== null && (
          <div role="status" className="pointer-events-none absolute z-10 w-56 rounded-[5px] border border-edge bg-raised p-3 text-[13px] shadow-lg"
            style={{ top: TOP, left: x(at) + left + (x(at) > w / 2 ? -240 : 16) }}>
            <div className="num text-xs text-dim">{clock(at)}</div>
            {nearest && <div className="mt-1 flex justify-between"><span className="text-dim">Honey per hour</span><span className="num">{honey(nearest.v)}</span></div>}
            <div className="flex justify-between gap-3"><span className="text-dim">{KINDS.find((k) => k.kind === segment?.kind)?.label ?? "No activity logged"}</span>
              <span className="truncate">{segment?.detail ?? (segment ? span(segment.t1 - segment.t) : "")}</span></div>
            {data.abilities.length > 0 && <div className="mt-1 border-t border-line pt-1 text-dim">{up.length ? up.map((a) => a.name).join(", ") : "No abilities up"}</div>}
          </div>
        )}
      </div>
      {narrow && (
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-dim">
          {lanes.map((k) => <li key={k.kind} className="flex items-center gap-1.5"><i className="size-2.5 rounded-[2px]" style={{ background: k.color }} />{k.label} <span className="num text-xs text-faint">{percent(data.kinds[k.kind]! / total)}</span></li>)}
          {data.abilities.length > 0 && <li className="w-full text-faint">Then abilities, top to bottom: {data.abilities.map((a) => a.name).join(", ")}</li>}
        </ul>
      )}
    </section>
  );
}
