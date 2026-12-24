import { Select } from "@base-ui/react/select";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning";
import type { FleetAccount, Nectar, Segment, Totals } from "../shared.ts";
import { useShared } from "./api.ts";
import { Art } from "./Art.tsx";
import { hours, percent, span } from "./format.ts";

export const KINDS: { kind: Segment["kind"]; label: string; color: string }[] = [
  { kind: "gather", label: "Gathering", color: "var(--color-gather)" },
  { kind: "convert", label: "Converting", color: "var(--color-convert)" },
  { kind: "combat", label: "Bugs", color: "var(--color-combat)" },
  { kind: "chores", label: "Planters, quests", color: "var(--color-chores)" },
  { kind: "travel", label: "Travelling", color: "var(--color-travel)" },
  { kind: "down", label: "Not playing", color: "var(--color-down)" },
];

export const Panel = ({ title, note, action, children, className = "" }: { title: React.ReactNode; note?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) => (
  <section className={`panel flex min-w-0 flex-col p-5 ${className}`}>
    <div className="mb-3 flex items-start justify-between gap-4">
      <div><h2>{title}</h2>{note && <p className="mt-0.5 text-[13px] text-faint">{note}</p>}</div>{action}
    </div>
    {children}
  </section>
);
export const Empty = ({ children }: { children: React.ReactNode }) => <p className="py-4 text-[14px] text-faint">{children}</p>;
export const Loading = () => <p className="py-24 text-center text-dim">Loading</p>;
export const Problem = ({ children }: { children: string }) =>
  <p role="alert" className="mb-5 flex items-center gap-2 rounded-[5px] border border-down px-4 py-3"><WarningIcon weight="fill" size={18} className="shrink-0 text-down" />{children}</p>;

export const th = "pb-2 text-left text-[13px] font-normal text-faint", td = "border-t border-line py-2 pr-3";
export const right = " text-right! pr-0!";
export const toggle = "rounded-[4px] px-2.5 py-1 text-[13px] text-dim hover:text-ink data-[pressed]:bg-raised data-[pressed]:text-ink";
export const button = "shrink-0 whitespace-nowrap rounded-[4px] border border-edge px-3 py-1.5 text-[14px] hover:bg-raised disabled:opacity-50 disabled:hover:bg-transparent";

export const PageHead = ({ title, note, children }: { title: string; note?: React.ReactNode; children?: React.ReactNode }) => (
  <div className="mb-5 flex flex-wrap items-center gap-x-6 gap-y-3">
    <div className="mr-auto"><h1 className="text-[1.6rem] leading-tight font-medium tracking-[-0.015em]">{title}</h1>{note && <p className="mt-0.5 text-[14px] text-dim">{note}</p>}</div>
    {children}
  </div>
);
export const Figure = ({ label, value, sub }: { label: string; value: string; sub?: React.ReactNode }) => (
  <div><dt className="text-[14px] text-dim">{label}</dt><dd className="num mt-0.5 text-[1.5rem] leading-tight">{value}</dd>{sub && <dd className="mt-1 text-[13px] text-faint">{sub}</dd>}</div>
);
export const Line = ({ label, value }: { label: React.ReactNode; value: React.ReactNode }) => (
  <div className="flex items-center justify-between gap-4 border-t border-line py-1.5 text-[14px] first:border-t-0"><dt className="flex min-w-0 items-center gap-2">{label}</dt><dd className="num shrink-0 text-dim">{value}</dd></div>
);

export function Picker<T extends string | number>({ label, value, options, onChange, compact }: {
  label: string; value: T; options: { value: T; label: string; extra?: React.ReactNode }[]; onChange: (v: T) => void; compact?: boolean;
}) {
  return (
    <Select.Root value={value} onValueChange={(v) => v !== null && onChange(v as T)} items={options}>
      <Select.Trigger aria-label={label} className={`flex max-w-full items-center gap-2 rounded-[4px] border border-edge text-[14px] hover:bg-raised ${compact ? "px-2.5 py-1" : "px-3 py-1.5"}`}>
        <span className="truncate"><Select.Value /></span><Select.Icon><CaretDownIcon weight="fill" size={12} className="text-dim" /></Select.Icon>
      </Select.Trigger>
      <Select.Portal><Select.Positioner sideOffset={6} align="start" alignItemWithTrigger={false} className="z-30">
        <Select.Popup className="pop max-h-[60vh] min-w-44 overflow-auto rounded-[5px] border border-edge bg-raised p-1 text-[14px] outline-none">
          {options.map((o) => (
            <Select.Item key={o.value} value={o.value} className="flex cursor-default items-baseline gap-4 rounded-[3px] px-3 py-2 outline-none data-[highlighted]:bg-line data-[selected]:font-semibold">
              <Select.ItemText>{o.label}</Select.ItemText>{o.extra}
            </Select.Item>))}
        </Select.Popup>
      </Select.Positioner></Select.Portal>
    </Select.Root>
  );
}
export function AccountPicker() {
  const { status, account, setAccount } = useShared();
  return <Picker label="Account" value={account ?? 0} onChange={(v) => setAccount(v || null)}
    options={[{ value: 0, label: "All accounts" }, ...status.accounts.map((a) => ({ value: a.id, label: a.name }))]} />;
}

export const StateDot = ({ state }: { state: FleetAccount["state"] }) => <i className={`size-2 shrink-0 rounded-full ${{ running: "bg-good", silent: "bg-convert", stopped: "bg-edge" }[state]}`} />;
/** What a macro is doing, in words. */
export const Doing = ({ of }: { of: FleetAccount["doing"] }) => !of ? <>Nothing</> : (
  <span className="inline-flex items-center gap-1.5">{of.kind === "gather" && of.detail && <Art of={of.detail} size={18} />}
    {of.kind === "down" ? of.detail ?? "Not playing" : KINDS.find((k) => k.kind === of.kind)!.label}{of.kind === "gather" && of.detail ? ` in ${of.detail}` : ""}</span>);

/** What a planter gave, or would give if it were harvested now. */
export const NectarOf = ({ n, now }: { n: Nectar | null; now?: boolean }) => !n ? null : (
  <span className="inline-flex items-center gap-1.5 whitespace-nowrap" title={`${n.kind} nectar, estimated from ${n.read ? "the growth the macro read" : "its growing time"}${n.read || !n.sipped ? "" : n.sipped === "counted" ? " and how much your bees' sipping usually speeds it up" : ". Your bees may be sipping from it, which grows it faster than this"}. Fully grown it gives ${hours(n.full)}.`}>
    <Art of={n.kind} size={16} />{n.hours === null ? n.kind : `${hours(n.hours)}${now ? ` of ${hours(n.full)}` : ""}`}<span className="sr-only"> {n.kind} nectar</span>
  </span>);

/** Where the time went: one bar, with every part also written out. */
export function TimeSplit({ kinds, total }: { kinds: Totals["kinds"]; total: number }) {
  const parts = KINDS.filter((k) => kinds[k.kind]).map((k) => ({ label: k.label, color: k.color, secs: kinds[k.kind]! }));
  const rest = total - parts.reduce((a, p) => a + p.secs, 0);
  if (rest > total * 0.005) parts.push({ label: "Nothing logged", color: "var(--color-raised)", secs: rest });
  if (!parts.length) return <Empty>No activity logged.</Empty>;
  return (
    <>
      <div className="flex h-3 gap-0.5" aria-hidden>{parts.map((p) => <i key={p.label} className="min-w-px rounded-[2px]" style={{ background: p.color, flexGrow: p.secs, flexBasis: 0 }} />)}</div>
      <dl className="mt-3">{parts.map((p) => <Line key={p.label} label={<><i className="size-2.5 shrink-0 rounded-[2px]" style={{ background: p.color }} />{p.label}</>} value={<>{span(p.secs)}<span className="ml-3 inline-block w-9 text-right text-faint">{percent(p.secs / total)}</span></>} />)}</dl>
    </>
  );
}
