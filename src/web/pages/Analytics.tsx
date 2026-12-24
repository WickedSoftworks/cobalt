import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight";
import type { Count, Metric, Totals } from "../../shared.ts";
import { useApi, useShared } from "../api.ts";
import { Art } from "../Art.tsx";
import { honey, hours, span } from "../format.ts";
import { Link } from "../router.tsx";
import { AccountPicker, Empty, Figure, Line, Loading, PageHead, Panel, Problem, TimeSplit } from "../ui.tsx";

type Row = { name: string; n: number; inside: { name: string; n: number }[] };
/** Group counts one way, keeping the other way as the detail inside each row. */
function by(counts: Count[], key: "a" | "b", missing: string, missingInside: string): Row[] {
  const other = key === "a" ? "b" : "a";
  return [...Map.groupBy(counts, (c) => c[key] ?? missing)].map(([name, rows]) => ({
    name, n: rows.reduce((a, r) => a + r.n, 0), inside: rows.map((r) => ({ name: r[other] ?? missingInside, n: r.n })).sort((a, b) => b.n - a.n),
  })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}
function Breakdown({ title, rows, plain }: { title: string; rows: Row[]; plain?: boolean }) {
  return (
    <div className="min-w-0"><h3 className="mb-1 text-[13px] text-faint">{title}</h3>
      {rows.map((r) => (
        <details key={r.name} className="border-t border-line text-[14px]">
          <summary className="flex items-center gap-2.5 py-1.5 hover:bg-raised/60">
            <CaretRightIcon weight="fill" size={10} className="turn shrink-0 text-faint transition-transform" /><Art of={r.name} />{r.name}<span className="num ml-auto">{r.n}</span>
          </summary>
          <ul className="pb-2 pl-9">{r.inside.map((i) => <li key={i.name} className="flex items-center gap-2 py-0.5 text-dim">{!plain && <Art of={i.name} size={16} />}{i.name}<span className="num ml-auto">{i.n}</span></li>)}</ul>
        </details>))}
    </div>
  );
}
const sum = (c: Count[]) => c.reduce((a, x) => a + x.n, 0);
const over = (metric: Metric | "honey") => <Link href={`/explore?metric=${metric}`} className="shrink-0 text-[13px] text-dim underline underline-offset-4 hover:text-ink">Over time</Link>;
const Total = ({ of, label, value }: { of: string; label: string; value: string | number }) => (
  <span className="flex items-center gap-3"><Art of={of} size={30} />
    <span><span className="block text-[14px] font-normal text-dim">{label}</span><span className="num text-[1.5rem] leading-tight font-normal">{value}</span></span>
  </span>);
const FIELD = "No field recorded";

export function Analytics() {
  const { account } = useShared();
  const { data: t, error } = useApi<Totals>(`/api/totals${account ? `?account=${account}` : ""}`);
  if (!t) return error ? <Problem>{error}</Problem> : <Loading />;
  const kills = t.kills.map((c) => ({ ...c, a: c.a === "Spider" ? "Spider bug" : c.a })); // the field has the same name
  return (
    <>
      <PageHead title="My Analytics"><AccountPicker /></PageHead>
      {error && <Problem>{error}</Problem>}
      {!t.sessions ? <Empty>This account has no sessions yet. You can move one to it on the Macro Accounts page.</Empty> : <>
        <dl className="panel grid grid-cols-2 gap-x-8 gap-y-5 p-5 lg:grid-cols-4">
          <Figure label="Honey" value={honey(t.honey, 2)} /><Figure label="Honey per hour" value={honey((t.recorded / Math.max(1, t.playing)) * 3600)} />
          <Figure label="Active time" value={span(t.playing)} /><Figure label="Sessions" value={String(t.sessions)} />
        </dl>
        <div className="mt-5 grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-5">
            <Panel title={<Total of="planter" label="Planters harvested" value={sum(t.planters)} />} action={over("planters")}>
              {t.planters.length ? <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
                <Breakdown title="By type" rows={by(t.planters, "a", "Unknown", FIELD)} /><Breakdown title="By field" rows={by(t.planters, "b", FIELD, "Unknown")} /></div> : <Empty>No harvests logged yet.</Empty>}
            </Panel>
            <Panel title={<Total of="Kills" label="Kills" value={sum(kills)} />} action={over("kills")}>
              {kills.length ? <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
                <Breakdown title="By bug" rows={by(kills, "a", "Unknown", FIELD)} /><Breakdown title="By field" rows={by(kills, "b", FIELD, "Unknown")} /></div> : <Empty>No kills logged yet.</Empty>}
            </Panel>
          </div>
          <div className="flex min-w-0 flex-col gap-5">
            <Panel title={<Total of="Honey" label="Honeymaking" value={honey(t.recorded)} />} action={over("honey")} note={t.honey > t.recorded ? "Recorded by Cobalt. Honey from before a log began isn't included." : undefined}>
              <dl className="mb-4">
                <Line label={<><Art of="balloon" />Balloon honey</>} value={honey(t.balloonHoney)} /><Line label="Balloons converted" value={t.balloons} />
                <Line label="Honey per balloon" value={t.balloons ? honey(t.balloonHoney / t.balloons) : "None yet"} /><Line label="Honey per session" value={honey(t.recorded / t.sessions)} />
              </dl>
              <TimeSplit kinds={t.kinds} total={t.playing + t.down} />
            </Panel>
            <Panel title={<Total of="Quest" label="Quests taken" value={sum(t.quests)} />} action={over("quests")}>
              {t.quests.length ? <Breakdown title="By quest giver" rows={by(t.quests, "a", "Giver not recorded", "Unknown")} plain /> : <Empty>No quests logged yet.</Empty>}
            </Panel>
            <Panel title={<Total of="Satisfying" label="Nectar from planters" value={hours(t.nectar.reduce((a, n) => a + n.gained, 0))} />} note="Estimated" action={over("nectar")}>
              <dl>{t.nectar.map((n) => <Line key={n.kind} label={<><Art of={n.kind} />{n.kind}<span className="text-faint">{n.harvests} {n.harvests === 1 ? "harvest" : "harvests"}{n.unknown > 0 && `, ${n.unknown} not counted`}</span></>} value={hours(n.gained)} />)}</dl>
            </Panel>
            <Panel title={<Total of="Collected" label="Collected" value={sum(t.collected)} />} action={over("collected")}>
              {t.collected.length ? <dl>{t.collected.map((c) => <Line key={c.a} label={<><Art of={c.a} />{c.a}</>} value={c.n} />)}</dl> : <Empty>Nothing collected yet.</Empty>}
            </Panel>
          </div>
        </div>
        <p className="mt-5 text-[13px] text-faint">The macro's log doesn't include tokens, so they aren't shown. Nectar is estimated from how far each planter grew, and harvests where that isn't known aren't counted.</p>
      </>}
    </>
  );
}
