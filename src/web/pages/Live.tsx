import { useEffect, useMemo, useState } from "react";
import type { Live as Data } from "../../shared.ts";
import { useApi, useShared } from "../api.ts";
import { Art } from "../Art.tsx";
import { clock, honey, hours, percent, span } from "../format.ts";
import { EventLine } from "../Panels.tsx";
import { navigate } from "../router.tsx";
import { Timeline } from "../Timeline.tsx";
import { tracks } from "../tracks.ts";
import { AccountPicker, Doing, Empty, Line, Loading, NectarOf, PageHead, Problem, StateDot } from "../ui.tsx";

/** What the macro is doing now. It redraws every second, so ages keep counting between log lines. */
function Strip({ d }: { d: Data }) {
  const [now, tick] = useState(() => Date.now() / 1000);
  useEffect(() => { const t = setInterval(() => tick(Date.now() / 1000), 1000); return () => clearInterval(t); }, []);
  const quiet = d.heard === null ? 0 : Math.max(0, now - d.heard);
  const cell = (label: string, value: React.ReactNode) => <div className="min-w-0"><dt className="text-[13px] text-faint">{label}</dt><dd className="mt-0.5">{value}</dd></div>;
  return (
    <section className="panel mb-5 flex flex-wrap items-center gap-x-10 gap-y-4 px-5 py-4" aria-label="Right now">
      <dl className="flex w-full flex-wrap items-start gap-x-10 gap-y-4 sm:w-auto sm:min-w-0 sm:flex-1">
        {cell(d.name, <span className="flex items-center gap-2 font-semibold"><StateDot state={d.state} />{{ running: "Running", silent: "Silent", stopped: "Stopped" }[d.state]}</span>)}
        {cell("Doing", <span className="flex items-center gap-2"><Doing of={d.doing} />{d.doing && d.state === "running" && <span className="num text-dim">{span(now - d.doing.t)}</span>}</span>)}
        {cell("Honey", <span className="num flex items-center gap-1.5"><Art of="Honey" size={18} />{d.honey === null ? "Not read yet" : d.honey.toLocaleString()}</span>)}
        {cell("Per hour, last 15 min", <span className="num">{d.rate === null ? "Not enough yet" : honey(d.rate)}</span>)}
      </dl>
      <ul className="flex gap-4 max-sm:w-full max-sm:justify-between">{d.nectar.map((n) => { const left = n.left ?? 0; return (
        <li key={n.kind} title={`${n.kind} nectar: at least ${hours(left)} left of 24h, ${hours(n.filling)} more growing. Estimated from planters.`} className="w-10 text-center">
          <span className="flex justify-center"><Art of={n.kind} size={20} /></span>
          <span className="mt-1 block h-1 overflow-hidden rounded-[2px] bg-raised"><i className="block h-full bg-gather" style={{ width: `${(left / 24) * 100}%` }} /></span>
          <span className="num text-[11px] text-dim">{left > 0.05 ? hours(left) : "0h"}</span><span className="sr-only"> of {n.kind} nectar left, or more</span>
        </li>); })}</ul>
      <p className="flex w-full flex-wrap justify-between gap-x-6 text-[13px] text-faint"><span>{d.heard === null ? "Nothing heard from this account yet" : `Last log line ${quiet < 60 ? `${Math.round(quiet)}s ago` : `at ${clock(d.heard)}, ${span(quiet)} ago`}`}</span>{d.nectar.length > 0 && <span>Nectar counts logged harvests only, so you likely have more</span>}</p>
    </section>
  );
}

export function Live() {
  const { account } = useShared();
  const { data: d, error, stale } = useApi<Data>(`/api/live${account ? `?account=${account}` : ""}`);
  const list = useMemo(() => (d?.hour ? tracks(d.hour) : []), [d]);
  if (!d) return error ? <Problem>{error}</Problem> : <Loading />;
  const study = (id: string) => navigate(`/graphs?hour=${Math.floor((d.heard! - 60) / 3600) * 3600}&chart=${encodeURIComponent(id)}`);
  return (
    <>
      <PageHead title="Live" note={account ? undefined : "Showing the account heard from last"}><AccountPicker /></PageHead>
      {error && <Problem>{error}</Problem>}
      <Strip d={d} />
      <div className={`grid grid-cols-1 items-start gap-5 transition-opacity xl:grid-cols-[minmax(0,1fr)_21rem] ${stale ? "opacity-60" : ""}`}>
        {d.hour ? <div className="min-w-0"><Timeline r={d.hour} list={list} only={null} study={study} /></div>
          : <div className="panel px-5 py-2"><Empty>Charts appear once this account's macro logs something.</Empty></div>}
        <div className="flex min-w-0 flex-col gap-5 xl:sticky xl:top-20">
          <section className="panel p-5"><h2 className="mb-2">Planters growing</h2>
            {!d.growing.length ? <Empty>No planters in the ground.</Empty> : <dl>{d.growing.map((p) =>
              <Line key={p.planter + p.planted} label={<><Art of={p.planter} /><span title={p.field ?? undefined}>{p.planter.replace(/ Planter$/, "")}</span></>}
                value={<span className="flex items-center gap-3 font-sans text-[13px] tracking-normal"><NectarOf n={p.nectar} />{p.nectar?.growth == null ? clock(p.planted!) : p.nectar.growth >= 1 ? "Full" : percent(p.nectar.growth)}</span>} />)}</dl>}
          </section>
          <section className="panel p-5"><h2 className="mb-2">Log</h2>
            {!d.events.length ? <Empty>Events appear here as the macro logs them.</Empty>
              : <ol className="max-h-[55vh] overflow-auto text-[13px]" tabIndex={0} aria-label="Newest events first">{d.events.map((e) => <EventLine key={e.id} e={e} />)}</ol>}
          </section>
        </div>
      </div>
    </>
  );
}
