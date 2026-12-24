import { Clock, anchorOf, clockSeconds, type ClockState } from "./clock.ts";
import { redact } from "./redact.ts";

export type Activity = "gather" | "convert" | "travel" | "combat" | "chores" | "down";
export type Level = "info" | "good" | "warn" | "bad";

/** What the parser tells the store to do. Order matters. */
export type Op =
  | { op: "shift"; by: number }
  | { op: "session-start"; t: number; initial: number | null; partial: boolean }
  | { op: "session-initial"; initial: number }
  | { op: "session-end"; t: number }
  | { op: "honey"; t: number; v: number; gain: number }
  | { op: "activity"; t: number; kind: Activity; detail: string | null }
  | { op: "activity-end"; t: number }
  | { op: "event"; t: number; level: Level; kind: string; title: string; detail: string | null }
  | { op: "pulse"; t: number; name: string; until: number }
  | { op: "stack"; t: number; name: string; v: number }
  | { op: "haste"; t: number; stacks: number; bear: string | null }
  | { op: "planted"; t: number; planter: string; field: string | null }
  | { op: "harvested"; t: number; planter: string; field: string | null; growth: number | null }
  | { op: "alive"; t: number };

export interface EngineState {
  clock: ClockState;
  inSession: boolean;
  /** Stopped by the user: a stray total logged afterwards is not a new session. */
  stopped: boolean;
  initial: number | null;
  honey: number | null;
  /** A reading far from the last one, held until the next reading agrees with it. */
  suspect: { t: number; v: number } | null;
  activity: string | null;
  /** When the macro was paused, and what it was doing. Missing in states saved before 2026-12-24. */
  paused?: { t: number; before: string | null } | null;
  convertStarted: number | null;
  convertSeconds: number | null;
  /** Field the macro last headed for, so kills can be placed. */
  place: string | null;
  questGiver: string | null;
  planterField: string | null;
  planterGrowth: number | null;
  haste: string | null;
  alive: number;
  lastT: number;
}

export const freshState = (): EngineState => ({
  clock: { base: null, last: null },
  inSession: false, stopped: false, initial: null, honey: null, suspect: null, activity: null,
  convertStarted: null, convertSeconds: null, place: null, questGiver: null, planterField: null, planterGrowth: null,
  haste: null, alive: 0, lastT: 0,
});

/** More than this fraction away from the last reading needs a second reading to confirm it. */
const JUMP = 0.1;
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(a, b) * 0.02;

const UNIT: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12, Qd: 1e15 };
export const parseShort = (s: string): number | null => {
  const m = /^([\d.]+)\s*(K|M|B|T|Qd)?$/.exec(s.trim());
  return m ? Math.round(+m[1]! * (m[2] ? UNIT[m[2]]! : 1)) : null;
};

const BEARS = /\b(Brown|Black|Panda|Polar|Science|Mother)Bear\b/;
/** Logged as errors, but part of normal running. */
const ROUTINE = /^Interrupted|^No Bugs Detected|movement cancelled$|macro stopped$|while waiting$/;
const NOISE = /^\[[\d:]{8}\] DEBUG: (Walk:|Key |Moving |Mouse |Setting |Destination |Frame |Passed )/;
const ACTING = /^\[[\d:]{8}\] DEBUG: (Walk|Key Press): /, PAUSED = "down|Paused";

export class Engine {
  private clock: Clock;
  private out: Op[] = [];
  constructor(public state: EngineState = freshState()) { this.clock = new Clock(state.clock); }

  /**
   * Feed complete lines. `fallbackBase` gives midnight (unix seconds) of the day to
   * assume when the log has not embedded an absolute time yet.
   */
  feed(lines: string[], fallbackBase: () => number): Op[] {
    this.out = [];
    // Absolute times in this batch, so a line before the first one can still be dated.
    const anchors: { i: number; base: number }[] = [];
    for (let i = 0; i < lines.length; i++) {
      const a = anchorOf(lines[i]!);
      if (a !== null) {
        const s = clockSeconds(lines[i]!);
        if (s !== null) anchors.push({ i, base: Math.round((a - s) / 60) * 60 });
      }
    }
    let ai = 0;
    for (let i = 0; i < lines.length; i++) {
      while (ai < anchors.length && anchors[ai]!.i < i) ai++;
      this.line(lines[i]!, () => anchors[ai]?.base ?? null, fallbackBase);
    }
    return this.out;
  }

  private emit(o: Op) { this.out.push(o); }

  private line(raw: string, look: () => number | null, fallback: () => number) {
    const st = this.state;
    if (raw.startsWith(":honey: Balloon Honey: ")) {
      const v = parseShort(raw.slice(23));
      if (v !== null && st.lastT) {
        this.event(st.lastT, "good", "balloon", "Balloon converted", JSON.stringify({ honey: v, seconds: st.convertSeconds }));
      }
      return;
    }
    const tick = this.clock.tick(raw, look, fallback);
    if (!tick) return;
    if (tick.shiftEarlier) {
      this.emit({ op: "shift", by: tick.shiftEarlier });
      st.lastT += tick.shiftEarlier;
      st.alive += tick.shiftEarlier;
      if (st.convertStarted) st.convertStarted += tick.shiftEarlier;
      if (st.suspect) st.suspect.t += tick.shiftEarlier;
    }
    const t = tick.t;
    st.lastT = t;
    if (t - st.alive >= 30) { st.alive = t; this.emit({ op: "alive", t }); }
    if (NOISE.test(raw)) {
      // The log doesn't always say when a pause ends, but a paused macro never walks or presses keys.
      if (st.activity === PAUSED && ACTING.test(raw) && t - (st.paused?.t ?? 0) >= 2) this.resume(t);
      return;
    }

    const body = raw.replace(/^\[?[\d:]{8}\] /, "");
    let m: RegExpExecArray | null;

    if (body.startsWith("DEBUG: ")) return this.debug(t, body.slice(7));
    if (body.startsWith("[Ability] INFO: ")) {
      if ((m = /^Pulse started (.+?) stack=\S+ until=(\S+)/.exec(body.slice(16)))) {
        // Expiry comes from the same clock as the line, so keep only the duration.
        const len = Date.parse(m[2]!) / 1000 - t;
        this.emit({ op: "pulse", t, name: m[1]!, until: t + (len > 0 && len < 600 ? len : 45) });
      } else if ((m = /^(.+?): stack -?\d+ -> (-?\d+)/.exec(body.slice(16)))) {
        this.emit({ op: "stack", t, name: m[1]!, v: Math.max(0, +m[2]!) }); // -1 means it just fired
      }
      return;
    }
    if (body.startsWith("[Buff] DEBUG: ")) {
      const s = body.slice(14);
      if (s.startsWith("Move-speed")) return;
      const stacks = +(/\bHaste-x(\d+)/.exec(s)?.[1] ?? (/\bHaste\b/.test(s) ? 1 : 0));
      const bear = BEARS.exec(s)?.[1] ?? null;
      const key = `${stacks}|${bear}`;
      if (key !== st.haste) { st.haste = key; this.emit({ op: "haste", t, stacks, bear }); }
      return;
    }
    if ((m = /^(INFO|SUCCESS|WARNING|ERROR): (.*)$/.exec(body))) this.status(t, m[1]!, m[2]!);
  }

  private debug(t: number, s: string) {
    const st = this.state;
    let m: RegExpExecArray | null;
    if ((m = /^Detected Honey: (\d+)/.exec(s))) return this.honey(t, +m[1]!);
    if ((m = /^computeSessionTotal: using initialHoney, current=\d+ - initial=(\d+)/.exec(s))) {
      const initial = +m[1]!;
      if (initial === st.initial || st.stopped) return;
      if (!st.inSession) this.startSession(t, initial, true);
      else if (st.initial === null) { st.initial = initial; this.emit({ op: "session-initial", initial }); }
      else { this.emit({ op: "session-end", t }); this.startSession(t, initial, false); }
    }
  }

  private startSession(t: number, initial: number | null, partial: boolean) {
    const st = this.state;
    st.inSession = true; st.stopped = false; st.initial = initial; st.honey = null; st.suspect = null; st.haste = null;
    this.emit({ op: "session-start", t, initial, partial });
  }

  private honey(t: number, v: number) {
    const st = this.state;
    if (st.stopped) return;
    if (!st.inSession) this.startSession(t, null, true);
    if (st.honey === null) { st.honey = v; return this.emit({ op: "honey", t, v, gain: 0 }); }
    const jump = Math.abs(v - st.honey) > st.honey * JUMP;
    if (jump && !(st.suspect && near(st.suspect.v, v))) { st.suspect = { t, v }; return; }
    // A confirmed drop means honey was spent; that is not negative income.
    const gain = Math.max(0, v - st.honey);
    if (v < st.honey * (1 - 1e-6)) {
      this.event(t, "info", "honey", "Honey total went down", JSON.stringify({ from: st.honey, to: v }));
    }
    st.honey = v; st.suspect = null;
    this.emit({ op: "honey", t, v, gain });
  }

  private act(t: number, kind: Activity, detail: string | null = null) {
    const key = `${kind}|${detail ?? ""}`;
    if (this.state.activity === key) return;
    this.state.activity = key;
    this.emit({ op: "activity", t, kind, detail });
  }

  /** Go back to what the macro was doing before it was paused. */
  private resume(t: number) {
    if (this.state.activity !== PAUSED) return;
    const [kind, detail] = (this.state.paused?.before ?? "travel|").split("|") as [Activity, string];
    this.state.paused = null;
    this.act(t, kind === "down" ? "travel" : kind, (kind !== "down" && detail) || null);
    this.event(t, "info", "macro", "Macro resumed");
  }

  private event(t: number, level: Level, kind: string, title: string, detail: string | null = null) {
    this.emit({ op: "event", t, level, kind, title: redact(title), detail: detail && redact(detail) });
  }

  private status(t: number, level: string, s: string) {
    const st = this.state;
    let m: RegExpExecArray | null;

    if (s.startsWith("Travelling To: ")) {
      this.act(t, "travel");
      m = /^Travelling To: (?:(?:Kill .+ in|Collect \w+ In) (.+?)(?: \(.+\))?|(.+) Field)$/.exec(s);
      st.place = m?.[1] ?? m?.[2] ?? null;
      if ((m = /^Travelling To: (?:Planting|Harvesting) .+ Planter \((.+)\)$/.exec(s))) st.planterField = m[1]!;
      return;
    }
    if ((m = /^Gathering: (.+)$/.exec(s))) {
      this.act(t, "gather", m[1]!);
      return this.event(t, "info", "gather", `Gathering in ${m[1]}`);
    }
    if (s.startsWith("Gathering Finished") || s.startsWith("Exiting Field") || s === "Returning To Hives") return this.act(t, "travel");
    if (s === "Converting Balloon" || s === "Converting Backpack") {
      st.convertStarted ??= t;
      return this.act(t, "convert");
    }
    if (s.startsWith("Finished Converting")) {
      st.convertSeconds = st.convertStarted ? t - st.convertStarted : null;
      st.convertStarted = null;
      return this.act(t, "travel");
    }
    if (s.startsWith("Killing Bug: ")) return this.act(t, "combat");
    if ((m = /^Bug Killed: (.+)$/.exec(s))) return this.event(t, "good", "kill", m[1]!, st.place);
    if ((m = /^Harvesting: (.+)$/.exec(s))) { st.planterGrowth = null; return this.act(t, "chores"); }
    if ((m = /^Planter growth: .+ in (.+) read (\d+)%/.exec(s))) {
      st.planterField = m[1]!; st.planterGrowth = +m[2]!; return;
    }
    if ((m = /^Harvested: (.+)$/.exec(s))) {
      this.emit({ op: "harvested", t, planter: m[1]!, field: st.planterField, growth: st.planterGrowth });
      this.event(t, "good", "planter", `Harvested ${m[1]}`, st.planterField);
      return this.act(t, "travel");
    }
    if (s.startsWith("Planting: ")) return this.act(t, "chores");
    if ((m = /^Planted: (.+)$/.exec(s))) {
      this.emit({ op: "planted", t, planter: m[1]!, field: st.planterField });
      this.event(t, "info", "planter", `Planted ${m[1]}`, st.planterField);
      return this.act(t, "travel");
    }
    if ((m = /^(?:Submitting|Receiving) Quest: (.+)$/.exec(s))) st.questGiver = m[1]!;
    if (/^(Submitting|Receiving) Quest: /.test(s) || s.startsWith("Collecting: ")) return this.act(t, "chores");
    if ((m = /^Collected From: (.+)$/.exec(s))) { this.act(t, "travel"); return this.event(t, "good", "collect", m[1]!); }
    if ((m = /^Quest Received: (.+)$/.exec(s))) { this.act(t, "travel"); return this.event(t, "good", "quest", `New quest: ${m[1]}`, st.questGiver); }
    if ((m = /^(\w+) Quest Completed: /.exec(s))) return this.event(t, "good", "quest", `${m[1]} task finished`);

    if (s === "Starting Macro") {
      if (st.inSession) this.emit({ op: "session-end", t });
      this.startSession(t, null, false);
      this.act(t, "down", "Starting up");
      return this.event(t, "info", "macro", "Macro started");
    }
    if (s === "Macro Stopped") {
      this.emit({ op: "activity-end", t });
      this.emit({ op: "session-end", t });
      st.inSession = false; st.stopped = true; st.initial = null; st.honey = null; st.suspect = null; st.activity = null;
      return this.event(t, "info", "macro", "Macro stopped");
    }
    if (s === "Macro Paused") { if (st.activity !== PAUSED) st.paused = { t, before: st.activity }; this.act(t, "down", "Paused"); return this.event(t, "warn", "macro", "Macro paused"); }
    if (s === "Macro Resumed") return this.resume(t);
    if (s === "Disconnection Detected") { this.act(t, "down", "Disconnected"); return this.event(t, "bad", "disconnect", "Disconnected from Roblox"); }
    if (s === "Opening Roblox") return this.act(t, "down", "Rejoining");
    if (s === "Game Loaded") { this.act(t, "travel"); return this.event(t, "good", "macro", "Back in the game"); }
    if (s === "You Died!") return this.event(t, "warn", "death", "Died");
    if (s === "Full Bag Detected") return this.event(t, "info", "bag", "Backpack full");
    if (level === "WARNING" && s.startsWith("Macro stall")) {
      return this.event(t, "warn", "stall", "Macro stalled", /age=(\d+s)/.exec(s)?.[1] ?? null);
    }
    if (level === "ERROR" && !ROUTINE.test(s)) this.event(t, "warn", "error", redact(s).slice(0, 160));
  }
}
