const UNITS: [number, string][] = [[1e15, "Qd"], [1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]];

export function honey(n: number, places?: number): string {
  const a = Math.abs(n);
  for (const [size, u] of UNITS) if (a >= size * 0.9995) {
    const v = n / size;
    return v.toFixed(places ?? (Math.abs(v) >= 99.95 ? 0 : Math.abs(v) >= 9.995 ? 1 : 2)) + u;
  }
  return String(Math.round(n));
}

export function span(secs: number): string {
  const s = Math.max(0, Math.round(secs));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${String(m % 60).padStart(2, "0")}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
}

const clockFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
const dateFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const hourFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric" });
export const clock = (t: number) => clockFmt.format(t * 1000);
export const day = (t: number) => dayFmt.format(t * 1000);
export const date = (t: number) => dateFmt.format(t * 1000);
export const hour = (t: number) => hourFmt.format(t * 1000);
export const percent = (x: number) => (x > 0 && x < 0.01 ? "<1%" : `${Math.round(x * 100)}%`);

export const startOfDay = (t: number) => new Date(t * 1000).setHours(0, 0, 0, 0) / 1000;

/** Nectar is estimated, so tenths of an hour are as exact as it gets. */
export const hours = (h: number) => `${h >= 9.95 ? Math.round(h) : +h.toFixed(1)}h`;

/** Round axis steps: 1, 2 or 5 times a power of ten. */
export function ticks(max: number, count = 4): number[] {
  if (max <= 0) return [0];
  const raw = max / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

export const ago = (t: number) => { const s = Date.now() / 1000 - t; return s < 60 ? "just now" : `${span(s)} ago`; };
export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
