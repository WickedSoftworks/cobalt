/**
 * Log lines only carry [HH:MM:SS]. Some lines also embed an absolute time
 * (ability expiry, gather deadline), which pins the clock to a real date.
 */
const DAY = 86400;
const STAMP = /^\[?(\d\d):(\d\d):(\d\d)\] /;
const PULSE = /duration_s=(\d+) until=(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)/;
const DEADLINE = /maxTime=(\d+) deadlineUnix=(\d+)/;

export function clockSeconds(line: string): number | null {
  const m = STAMP.exec(line);
  return m ? +m[1]! * 3600 + +m[2]! * 60 + +m[3]! : null;
}

/** Absolute unix time of the line itself, when it embeds one. */
export function anchorOf(line: string): number | null {
  let m = PULSE.exec(line);
  if (m) return Date.parse(m[2]!) / 1000 - +m[1]!;
  m = DEADLINE.exec(line);
  return m ? +m[2]! - +m[1]! : null;
}

export interface ClockState {
  /** unix time = clock seconds + base */
  base: number | null;
  last: number | null;
}

export interface Tick {
  t: number;
  /** Set when the PC's clock was corrected: everything earlier must move by this many seconds. */
  shiftEarlier?: number;
}

/**
 * Time went backwards. Either midnight passed, or the PC's clock was corrected.
 * `nextAnchorBase` (from a later line) settles it; otherwise only a late-night to
 * early-morning step counts as midnight.
 */
export function stepBack(prev: number, now: number, base: number, nextAnchorBase: number | null) {
  const wrapped = nextAnchorBase !== null
    ? nextAnchorBase - base > DAY / 2
    : prev > 22 * 3600 && now < 2 * 3600;
  if (wrapped) return { base: base + DAY, shift: 0 };
  // Clock corrections are whole half-hours; what is left over is real elapsed time.
  // A step of a few minutes is an ordinary time sync, taken as is.
  const back = prev - now;
  const shift = back < 900 ? -back : -Math.ceil(back / 1800) * 1800;
  return { base, shift };
}

export class Clock {
  constructor(public state: ClockState = { base: null, last: null }) {}

  tick(line: string, lookahead: () => number | null, fallbackBase: () => number): Tick | null {
    const s = clockSeconds(line);
    if (s === null) return null;
    const st = this.state;
    if (st.base === null) st.base = lookahead() ?? fallbackBase();
    let shiftEarlier: number | undefined;
    if (st.last !== null && s < st.last) {
      if (st.last - s <= 5) return { t: st.base + st.last }; // lines written slightly out of order
      const r = stepBack(st.last, s, st.base, lookahead());
      st.base = r.base;
      if (r.shift) shiftEarlier = r.shift;
    }
    st.last = s;
    return { t: st.base + s, shiftEarlier };
  }
}
