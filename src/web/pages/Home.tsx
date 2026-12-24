import type { NectarTotal, SessionSummary, Totals } from "../../shared.ts";
import { isLive, ofAccount, useApi, useShared } from "../api.ts";
import { Art } from "../Art.tsx";
import { ago, clock, day, honey, hours, percent, span } from "../format.ts";
import { navigate } from "../router.tsx";
import { button, Empty, Line, Loading, NectarOf, PageHead, Panel, Problem, right, td, th, TimeSplit } from "../ui.tsx";

export function State({ sessions }: { sessions: SessionSummary[] }) {
  const last = sessions.reduce<SessionSummary | null>((a, s) => (!a || s.t1 > a.t1 ? s : a), null);
  const [dot, word] = !last ? ["bg-edge", "No logs yet"] : isLive(last) ? ["bg-good", "Running"] : last.open ? ["bg-convert", "Silent"] : ["bg-edge", "Stopped"];
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <i className={`size-2 rounded-full ${dot}`} />{word}{last && !isLive(last) && <span className="text-[13px] text-faint">Last heard {ago(last.t1)}</span>}
    </span>);
}

/** Each nectar holds 24 hours: what's left of it, then what the planters in the ground would add. */
function Nectars({ all }: { all: NectarTotal[] }) {
  return (
    <section className="panel mt-5 p-5" aria-label="Nectar">
      <h2>Nectar</h2>
      <p className="mt-0.5 mb-4 text-[13px] text-faint">Estimated from your planters. Bees sipping makes planters grow faster, and that's included. The nectar they get from each sip, vials and anything before Cobalt's first log aren't, so the real levels are usually well above these.</p>
      <ul className="grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-5">
        {all.map((n) => { const left = n.left ?? 0, add = Math.min(24 - left, n.filling); return (
          <li key={n.kind}>
            <p className="flex items-center gap-2 text-[14px] text-dim"><Art of={n.kind} size={22} />{n.kind}</p>
            <p className="num mt-1.5 text-[1.5rem] leading-tight">{n.left === null ? hours(n.gained) : n.left > 0.05 ? hours(n.left) : "0h"}<span className="ml-1.5 font-sans text-[13px] tracking-normal text-faint">{n.left === null ? "gained" : "or more left"}</span></p>
            {n.left !== null && <div className="mt-2 flex h-1.5 overflow-hidden rounded-[3px] bg-raised"><i className="bg-gather" style={{ width: `${(left / 24) * 100}%` }} /><i className="bg-honey/45" style={{ width: `${(add / 24) * 100}%` }} /></div>}
            <p className="mt-1.5 text-[13px] text-faint">{n.filling > 0.05 ? `${hours(n.filling)} growing` : "Nothing growing"}</p>
          </li>); })}
      </ul>
    </section>);
}

export function Home() {
  const { status, setAccount } = useShared();
  const { data: t, error } = useApi<Totals>("/api/totals");
  if (!t) return error ? <Problem>{error}</Problem> : <Loading />;
  const harvested = t.planters.reduce((a, p) => a + p.n, 0), all = t.playing + t.down;
  return (
    <>
      <PageHead title="Overview" note="Everything Cobalt has recorded, across all accounts" />
      <section className="panel grid gap-x-10 gap-y-8 p-6 lg:grid-cols-[1.15fr_1fr_0.8fr]">
        <div>
          <h2 className="flex items-center gap-2 text-dim"><Art of="Honey" size={22} />Total honey</h2>
          <p className="mt-2 text-[clamp(2.75rem,5vw,4rem)] leading-none font-medium tracking-[-0.03em]">{honey(t.honey, 2)}</p>
          <dl className="mt-5 max-w-sm">
            <Line label="Per hour while playing" value={honey((t.recorded / Math.max(1, t.playing)) * 3600)} />
            <Line label="From balloons" value={honey(t.balloonHoney)} />
            <Line label="Average per balloon" value={t.balloons ? honey(t.balloonHoney / t.balloons) : "None yet"} />
            <Line label="Balloons converted" value={t.balloons} />
          </dl>
        </div>
        <div>
          <h2 className="text-dim">Time recorded</h2>
          <p className="num mt-2 mb-4 text-[1.5rem] leading-tight">{span(all)}</p>
          <TimeSplit kinds={t.kinds} total={all} />
        </div>
        <div>
          <h2 className="text-dim">Sessions</h2>
          <p className="num mt-2 mb-4 text-[1.5rem] leading-tight">{t.sessions}</p>
          <dl>
            <Line label="Average length" value={span(t.averageLength)} /><Line label="Ended" value={t.ended} /><Line label="Disconnects" value={t.disconnects} />
            <Line label="Planters harvested" value={harvested} /><Line label="Bugs killed" value={t.kills.reduce((a, k) => a + k.n, 0)} />
          </dl>
        </div>
      </section>
      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[1.5fr_1fr]">
        <Panel title="Accounts">
          <div className="overflow-x-auto"><table className="w-full text-[14px]">
            <thead><tr><th className={th}>Name</th><th className={th}>Status</th><th className={th + right}>Honey</th><td /></tr></thead>
            <tbody>{status.accounts.map((a) => { const mine = ofAccount(status.sessions, a.id); return (
              <tr key={a.id}>
                <td className={td + " font-medium"}>{a.name}</td><td className={td}><State sessions={mine} /></td>
                <td className={td + right + " num"}>{honey(mine.reduce((n, s) => n + s.before + s.gain, 0))}</td>
                <td className={td + right + " pl-4"}><button className={button + " whitespace-nowrap"} aria-label={`Analytics for ${a.name}`} onClick={() => { setAccount(a.id); navigate("/analytics"); }}>Analytics</button></td>
              </tr>); })}</tbody>
          </table></div>
        </Panel>
        <Panel title="Planters growing">
          {!t.growing.length ? <Empty>No planters in the ground.</Empty> : <dl>{t.growing.map((p) =>
            <Line key={p.planter + p.planted} label={<><Art of={p.planter} />{p.planter.replace(/ Planter$/, "")}<span className="text-faint">{p.field}</span></>} value={<span className="flex items-center gap-3 font-sans text-[13px] tracking-normal"><NectarOf n={p.nectar} now /><span title={`Planted ${day(p.planted!)}, ${clock(p.planted!)}`}>{p.nectar?.growth == null ? clock(p.planted!) : p.nectar.growth >= 1 ? "Fully grown" : `${percent(p.nectar.growth)} grown`}</span></span>} />)}</dl>}
        </Panel>
      </div>
      {t.nectar.some((n) => n.harvests || n.filling) && <Nectars all={t.nectar} />}
    </>
  );
}
