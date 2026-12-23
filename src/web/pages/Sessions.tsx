import type { Overview, SessionSummary } from "../../shared.ts";
import { isLive, ofAccount, useApi, useShared } from "../api.ts";
import { clock, day, honey, span } from "../format.ts";
import { Events, Fields, Hours, Planters, Tallies } from "../Panels.tsx";
import { Recorder } from "../Recorder.tsx";
import { setQuery, useLocation } from "../router.tsx";
import { AccountPicker, Empty, Loading, PageHead, Picker, Problem } from "../ui.tsx";

/** The newest session, unless it is a brief false start. */
const pick = (all: SessionSummary[]) => all.find((s) => isLive(s) || s.t1 - s.t > 600) ?? all[0];

export function Sessions() {
  const { status, account } = useShared();
  const { query } = useLocation();
  const all = ofAccount(status.sessions, account);
  const id = (all.find((s) => s.id === Number(query.get("id"))) ?? pick(all))?.id;
  const { data, error } = useApi<Overview>(id === undefined ? null : `/api/sessions/${id}`);
  const name = (s: SessionSummary) => `${day(s.t)}, ${clock(s.t)}`;
  return (
    <>
      <PageHead title="Sessions">
        <AccountPicker />
        {id !== undefined && <Picker label="Session" value={id} onChange={(v) => setQuery({ id: v })} options={all.map((s) => ({
          value: s.id, label: name(s), extra: <><span className="num ml-auto text-xs text-dim">{span(s.t1 - s.t)}</span><span className="num w-16 text-right">{honey(s.before + s.gain)}</span></> }))} />}
      </PageHead>
      {error && <Problem>{error}</Problem>}
      {id === undefined ? <Empty>This account has no sessions yet.</Empty> : !data ? !error && <Loading /> : <>
        <Headline data={data} />
        <Recorder data={data} />
        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
          <Hours data={data} /><Fields data={data} />
          <Events key={data.session.id} data={data} /><div className="flex min-w-0 flex-col gap-5"><Tallies data={data} /><Planters data={data} /></div>
        </div>
      </>}
    </>
  );
}

function Headline({ data }: { data: Overview }) {
  const s = data.session, live = isLive(s);
  const recorded = s.t1 - s.t, down = data.kinds.down ?? 0, playing = Math.max(1, recorded - down);
  const rate = (s.gain / playing) * 3600;
  const worst = data.outages.reduce<{ t: number; t1: number } | null>((a, o) => (!a || o.t1 - o.t > a.t1 - a.t ? o : a), null);
  const stat = (label: string, value: string, sub: string) => (
    <div className="min-w-36"><dt className="text-[14px] text-dim">{label}</dt><dd className="num mt-1 text-[1.5rem] leading-tight">{value}</dd><dd className="mt-1 max-w-56 text-[13px] text-faint">{sub}</dd></div>);
  return (
    <div className="mb-6 flex flex-wrap items-end gap-x-14 gap-y-6">
      <div>
        <p className="flex items-center gap-2 text-[14px] text-dim">
          {live ? <><i className="size-2 rounded-full bg-good" />Live</> : s.open ? `Last log line ${day(s.t1)} at ${clock(s.t1)}` : `Ended ${day(s.t1)} at ${clock(s.t1)}`}
        </p>
        <p className="mt-1 text-[clamp(2.75rem,6vw,4.5rem)] leading-none font-medium tracking-[-0.03em]">{honey(s.before + s.gain, 2)} <span className="text-[0.38em] tracking-normal text-dim">honey</span></p>
        <p className="mt-2 text-[13px] text-faint">{s.before ? `${honey(s.before)} of it was made before this log begins` : `Total now ${data.honeyNow ? honey(data.honeyNow.v) : "unknown"}`}</p>
      </div>
      <dl className="flex flex-wrap gap-x-12 gap-y-5">
        {stat("Per hour while playing", honey(rate), "Skips time spent disconnected or paused")}
        {stat("Recorded", span(recorded), `${clock(s.t)} to ${clock(s.t1)}`)}
        {stat("Not playing", down ? span(down) : "None", worst && down > 60 ? `Longest ${span(worst.t1 - worst.t)} from ${clock(worst.t)}. Roughly ${honey((down / 3600) * rate)} missed at this session's rate` : "No long outages")}
      </dl>
    </div>
  );
}
