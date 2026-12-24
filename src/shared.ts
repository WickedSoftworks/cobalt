/** Shapes the server sends to the page. All times are unix seconds. */
export interface SessionSummary {
  id: number; t: number; t1: number; open: number; account: number;
  /** The log began after this session did. */
  partial: number;
  /** Honey made before the log's first line, from the macro's own session total. */
  before: number;
  gain: number;
}
export interface Segment { t: number; t1: number; kind: "gather" | "convert" | "travel" | "combat" | "chores" | "down"; detail: string | null }
export interface LogEvent { id: number; t: number; level: "info" | "good" | "warn" | "bad"; kind: string; title: string; detail: string | null }
export interface Planter { planter: string; field: string | null; planted: number | null; harvested: number | null; growth: number | null;
  /** Planted again elsewhere without a logged harvest. */
  unconfirmed?: boolean;
  account: number; nectar: Nectar | null }
export type NectarKind = "Comforting" | "Invigorating" | "Motivating" | "Refreshing" | "Satisfying";
/** Estimated, except that `read` means the macro read the growth off the planter. */
export interface Nectar { kind: NectarKind; /** 0 to 1. */ growth: number | null; read: boolean; /** Hours of nectar. */ hours: number | null; /** The same, fully grown. */ full: number;
  /** Set when bees could sip from it: whether the growth estimate includes that yet. */ sipped?: "counted" | "unknown" }
export interface NectarTotal { kind: NectarKind; harvests: number; /** Harvests whose growth isn't known, so they aren't in `gained`. */ unknown: number; gained: number; /** In planters still growing. */ filling: number;
  /** Hours left now, counting planters only. Null when several accounts are mixed. */
  left: number | null }
export interface Overview {
  session: SessionSummary;
  kinds: Partial<Record<Segment["kind"], number>>;
  segments: Segment[];
  bucket: number;
  rate: { t: number; gain: number }[];
  hours: { t: number; gain: number; secs: number; down: number }[];
  fields: { name: string; secs: number; gain: number; visits: number }[];
  abilities: { name: string; count: number; secs: number; spans: [number, number][] }[];
  haste: { average: number; bears: { name: string; share: number }[] } | null;
  outages: { t: number; t1: number }[];
  planters: Planter[];
  events: LogEvent[];
  honeyNow: { t: number; v: number } | null;
}
export interface Status {
  me: { name: string; avatar: string | null; owner: boolean };
  /** Discord sign-in is set up, so there is someone to sign out. */
  logins: boolean;
  /** The folder read directly from disk. Only the owner has one. */
  watch: { path: string | null; ok: boolean; message: string; checkedAt: number; /** It can only be changed on the PC that runs Cobalt. */ editable: boolean } | null;
  devices: { id: number; name: string; created: number; seen: number | null }[];
  /** The Cobalt Link program has been built and can be downloaded. */
  download: boolean;
  accounts: { id: number; name: string }[];
  sessions: SessionSummary[];
}

/** One count, split a second way: planters by type then field, kills by bug then field. */
export interface Count { a: string; b: string | null; n: number }
export interface Totals {
  honey: number;
  /** Honey and seconds that were both recorded, so the rate is not inflated by honey from before a log began. */
  recorded: number; playing: number; down: number;
  sessions: number; ended: number; averageLength: number; disconnects: number;
  kinds: Partial<Record<Segment["kind"], number>>;
  balloons: number; balloonHoney: number;
  planters: Count[]; kills: Count[]; quests: Count[]; collected: Count[];
  growing: Planter[];
  nectar: NectarTotal[];
}

/** `secs` is time recorded, `playing` leaves out disconnects and pauses. */
export interface DayHour { t: number; gain: number; secs: number; playing: number }
export interface HourReport {
  t: number; gain: number; playing: number;
  /** Place among the hours of the 24 ending here that have a recording. */
  rank: number; of: number;
  kinds: Totals["kinds"];
  /** Honey between two readings, with whatever the macro spent most of that time doing. */
  flow: { t: number; t1: number; gain: number;
    /** The full gap since the last reading, which for the first one can start before the hour. */
    secs: number; kind: Segment["kind"] | null }[];
  segments: Segment[];
  haste: Step[];
  bears: { t: number; t1: number; name: string }[];
  stacks: { name: string; steps: Step[] }[];
  abilities: { name: string; count: number; secs: number; starts: number[]; spans: [number, number][] }[];
  planters: Planter[];
  balloons: { n: number; honey: number };
  counts: Count[];
}
export interface Step { t: number; t1: number; v: number }
export interface Graphs { from: number; hours: DayHour[]; earliest: number | null; latest: number | null; hour: HourReport | null }
