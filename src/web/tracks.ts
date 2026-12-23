import type { HourReport, Step } from "../shared.ts";
import { percent, span } from "./format.ts";

/** One row on the hour's time axis: either a level that changes, or stretches when something was up. */
export interface Track {
  id: string; name: string; group: "buff" | "ability";
  steps?: Step[]; spans?: [number, number][];
  /** Short figure beside the name, then the figures for the detail view. */
  value: string;
  stats: [label: string, value: string, sub?: string][];
  at: (t: number) => string | null;
}

export const recorded = (r: HourReport) => r.playing + (r.kinds.down ?? 0);

function level(id: string, name: string, steps: Step[], extra: Track["stats"] = []): Track {
  const secs = steps.reduce((a, s) => a + s.t1 - s.t, 0), peak = Math.max(0, ...steps.map((s) => s.v));
  const average = secs ? steps.reduce((a, s) => a + s.v * (s.t1 - s.t), 0) / secs : 0;
  const atPeak = steps.filter((s) => s.v === peak).reduce((a, s) => a + s.t1 - s.t, 0);
  return {
    id, name, group: "buff", steps, value: `${average.toFixed(1)}x`,
    stats: [["Average", `${average.toFixed(1)}x`, "Weighted by time"], ["Peak", `${peak}x`, `Held for ${span(atPeak)}`], ["At zero", percent(secs ? steps.filter((s) => !s.v).reduce((a, s) => a + s.t1 - s.t, 0) / secs : 0), "Of the time it was read"], ...extra],
    at: (t) => { const s = steps.find((x) => x.t <= t && t < x.t1); return s ? `${s.v}x` : null; },
  };
}

export function tracks(r: HourReport): Track[] {
  const total = Math.max(1, recorded(r)), out: Track[] = [];
  if (r.haste.length) out.push(level("haste", "Haste", r.haste));
  for (const s of r.stacks) {
    const fired = r.abilities.find((a) => a.name === s.name)?.count;
    out.push(level(`stacks:${s.name}`, `${s.name} stacks`, s.steps, fired === undefined ? [] : [["Triggered", `${fired}x`]]));
  }
  if (r.bears.length) {
    const up = (name?: string) => r.bears.filter((b) => !name || b.name === name).reduce((a, b) => a + b.t1 - b.t, 0);
    out.push({
      id: "bear", name: "Bear Morph", group: "buff", spans: r.bears.map((b) => [b.t, b.t1]), value: percent(up() / total),
      stats: [["Active", percent(up() / total), span(up())], ...[...new Set(r.bears.map((b) => b.name))].map((n): Track["stats"][number] => [n, span(up(n))])],
      at: (t) => r.bears.find((b) => b.t <= t && t < b.t1)?.name ?? null,
    });
  }
  for (const a of r.abilities) {
    const gaps = a.starts.slice(1).map((t, i) => t - a.starts[i]!);
    out.push({
      id: `ability:${a.name}`, name: a.name, group: "ability", spans: a.spans, value: `${a.count}x`,
      stats: [["Triggered", `${a.count}x`], ["Active", percent(a.secs / total), span(a.secs)],
        ["Average gap", gaps.length ? span(gaps.reduce((x, y) => x + y, 0) / gaps.length) : "None", "From one trigger to the next"], ["Longest gap", gaps.length ? span(Math.max(...gaps)) : "None"]],
      at: (t) => a.spans.some(([s, e]) => s <= t && t <= e) ? "Active" : null,
    });
  }
  return out;
}

/** One line per honey reading, with everything else known at that moment. */
export function csv(r: HourReport): string {
  const list = tracks(r), pad = (n: number) => String(n).padStart(2, "0"), cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
  const stamp = (t: number) => { const d = new Date(t * 1000); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
  const rows = r.flow.map((f) => [stamp(f.t1), String(f.gain), String(Math.round(f.gain / (f.t1 - f.t))), f.kind ?? "", ...list.map((x) => (x.at((f.t + f.t1) / 2) ?? "").replace(/x$/, ""))]);
  return [["time", "honey", "honey_per_sec", "activity", ...list.map((x) => x.name)], ...rows].map((l) => l.map(cell).join(",")).join("\r\n") + "\r\n";
}
