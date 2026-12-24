import { useState } from "react";
import type { Fleet as Data, FleetAccount } from "../../shared.ts";
import { useApi, useShared } from "../api.ts";
import { Minutes } from "../Bars.tsx";
import { ago, clock, honey, span, startOfDay } from "../format.ts";
import { navigate } from "../router.tsx";
import { button, Doing, Empty, Figure, KINDS, Loading, PageHead, Problem, StateDot } from "../ui.tsx";

export function Fleet() {
  const { setAccount } = useShared();
  const [chosen, setChosen] = useState<number | null>(null);
  const { data, error } = useApi<Data>(`/api/fleet?day=${startOfDay(Date.now() / 1000)}`);
  if (!data) return error ? <Problem>{error}</Problem> : <Loading />;
  const on = data.accounts.filter((a) => a.state !== "stopped"), off = data.accounts.filter((a) => a.state === "stopped");
  const sum = (f: (a: FleetAccount) => number) => honey(data.accounts.reduce((n, a) => n + f(a), 0));
  const big = on.find((a) => a.id === chosen) ?? on[0];
  return (
    <>
      <PageHead title="Fleet Activity" note="Every account's past hour, minute by minute" />
      {error && <Problem>{error}</Problem>}
      <dl className="panel grid grid-cols-1 gap-x-8 gap-y-5 p-5 sm:grid-cols-3">
        <Figure label="Running" value={`${data.accounts.filter((a) => a.state === "running").length} of ${data.accounts.length}`} />
        <Figure label="Honey, past hour" value={sum((a) => a.pastHour)} sub="All accounts" />
        <Figure label="Honey today" value={sum((a) => a.today)} sub="All accounts, since midnight" />
      </dl>
      {!on.length && <div className="panel mt-5 px-5 py-2"><Empty>No macro is running. Accounts show up here as soon as their log moves again.</Empty></div>}
      <div className="mt-5 grid gap-5 md:grid-cols-2 xl:grid-cols-3">{on.map((a) => (
        <button key={a.id} aria-pressed={a.id === big?.id} onClick={() => setChosen(a.id)} className={`panel p-5 text-left ${a.id === big?.id && on.length > 1 ? "border-gather!" : "hover:border-edge!"}`}>
          <span className="flex items-center gap-2"><StateDot state={a.state} /><span className="font-semibold">{a.name}</span>
            <span className="ml-auto text-[13px] text-faint">{a.state === "silent" ? `Last heard ${ago(a.heard!)}` : `Up ${span(a.heard! - a.since!)}`}</span></span>
          <span className="mt-1 mb-3 block text-[14px] text-dim"><Doing of={a.doing} /></span>
          <Minutes minutes={a.minutes} from={data.from} mark={data.hour} height={56} />
          <span className="mt-3 grid grid-cols-3 gap-3">{([["Past hour", a.pastHour], ["This hour", a.thisHour], ["Today", a.today]] as const).map(([label, v]) =>
            <span key={label}><span className="block text-[13px] text-faint">{label}</span><span className="num">{honey(v)}</span></span>)}</span>
        </button>))}</div>
      {big && <section className="panel mt-5 p-5">
        <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2>{big.name}</h2><p className="mr-auto text-[13px] text-faint">{clock(data.from)} to {clock(data.from + 3600)}</p>
          <button className={button} onClick={() => { setAccount(big.id); navigate("/live"); }}>Open in Live</button>
        </div>
        <Minutes minutes={big.minutes} from={data.from} mark={data.hour} height={170} format={honey} />
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-dim">
          {KINDS.map((k) => <li key={k.kind} className="flex items-center gap-1.5"><i className="size-2.5 rounded-[2px]" style={{ background: k.color }} />{k.label}</li>)}
          <li className="flex items-center gap-1.5"><i className="h-3 border-l border-dashed border-edge" />Start of this hour</li>
        </ul>
      </section>}
      {off.length > 0 && <section className="panel mt-5 p-5"><h2 className="mb-1">Not running</h2>
        <ul>{off.map((a) => (
          <li key={a.id} className="flex items-center gap-2 border-t border-line py-2 text-[14px] first:border-t-0"><StateDot state={a.state} />{a.name}<span className="ml-auto text-[13px] text-faint">{a.heard ? `Last heard ${ago(a.heard)}` : "No logs yet"}</span></li>))}</ul></section>}
    </>
  );
}
