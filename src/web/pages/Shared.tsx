import { useEffect, useMemo, useState } from "react";
import type { HourReport, SharedLink } from "../../shared.ts";
import { api, copy, problem, send, useApi, useShared } from "../api.ts";
import { ago, clock, day, honey } from "../format.ts";
import logo from "../icon.svg";
import { Link, setQuery, useLocation } from "../router.tsx";
import { tracks } from "../tracks.ts";
import { button, Empty, Loading, PageHead, Problem, right, td, th } from "../ui.tsx";
import { HourBody } from "./Graphs.tsx";

export function Shared() {
  const { say, reload } = useShared();
  const { data, error } = useApi<SharedLink[]>("/api/shares");
  const [sure, setSure] = useState<string | null>(null);
  const url = (s: SharedLink) => `${location.origin}/shared/${s.id}`;
  const remove = async (s: SharedLink) => {
    if (sure !== s.id) return setSure(s.id);
    try { await send("DELETE", `/api/shares/${s.id}`); say("Link deleted. It no longer opens."); await reload(); } catch (e) { say(problem(e)); }
  };
  if (!data) return error ? <Problem>{error}</Problem> : <Loading />;
  return (
    <>
      <PageHead title="Shared Links" note="Anyone who can reach Cobalt and has the link can open that hour, without signing in"><Link href="/graphs" className={button}>Share an hour</Link></PageHead>
      {error && <Problem>{error}</Problem>}
      <section className="panel p-5">{!data.length ? <Empty>No shared links yet. Open an hour in Graphs and choose Share.</Empty> : <div className="overflow-x-auto"><table className="w-full text-[14px]">
        <thead><tr><th className={th}>Hour</th><th className={th}>Account</th><th className={th}>Shared</th><th className={th + right}>Honey</th><td /></tr></thead>
        <tbody>{data.map((s) => <tr key={s.id}>
          <td className={td + " whitespace-nowrap"}><a href={url(s)} target="_blank" rel="noreferrer" className="underline decoration-edge underline-offset-4 hover:decoration-ink">{day(s.hour)}, {clock(s.hour)}</a></td>
          <td className={td}>{s.label}</td><td className={td + " whitespace-nowrap text-dim"}>{ago(s.created)}</td><td className={td + right + " num"}>{honey(s.gain)}</td>
          <td className={td + right + " pl-4"}><span className="flex justify-end gap-2">
            <button className={button + " whitespace-nowrap"} onClick={async () => say((await copy(url(s))) ? "Link copied" : "The browser blocked copying")}>Copy link</button>
            <button className={button + " whitespace-nowrap " + (sure === s.id ? "border-down! text-down" : "")} onBlur={() => setSure(null)} onClick={() => remove(s)}>{sure === s.id ? "Delete it?" : "Delete"}</button>
          </span></td></tr>)}</tbody>
      </table></div>}</section>
    </>
  );
}

/** What someone with the link sees: that hour and nothing else. */
export function SharedHour({ id }: { id: string }) {
  const { query } = useLocation();
  const [r, set] = useState<HourReport | null>(null), [error, setError] = useState<string | null>(null);
  useEffect(() => { document.title = "Shared hour · Cobalt"; api<HourReport>(`/api/shared/${encodeURIComponent(id)}`).then(set, (e) => setError(problem(e))); }, [id]);
  const list = useMemo(() => (r ? tracks(r) : []), [r]);
  return (
    <main className="mx-auto max-w-[1280px] px-4 py-8 lg:px-8">
      <p className="mb-6 flex items-center gap-2.5 text-[1.2rem] font-semibold tracking-tight"><img src={logo} alt="" width={22} height={22} />Cobalt</p>
      {error ? <Problem>{error}</Problem> : !r ? <Loading /> : <>
        <PageHead title={`${day(r.t)}, ${clock(r.t)} to ${clock(r.t + 3600)}`} note="A shared hour of macroing in Bee Swarm Simulator" />
        <div className="flex flex-col gap-5"><HourBody r={r} list={list} asked={query.get("chart")} study={(chart) => setQuery({ chart })} /></div></>}
    </main>
  );
}
