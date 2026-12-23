import { useState } from "react";
import { ofAccount, problem, send, useShared } from "../api.ts";
import { clock, day, honey, span } from "../format.ts";
import { navigate } from "../router.tsx";
import { button, Empty, PageHead, Panel, Picker, right, td, th } from "../ui.tsx";
import { State } from "./Home.tsx";

const field = "min-w-0 flex-1 rounded-[4px] border border-edge bg-bg px-3 py-1.5 text-[14px] placeholder:text-faint";

export function Accounts() {
  const { status, reload, say, setAccount } = useShared();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const edit = async (run: () => Promise<unknown>, done: string) => {
    try { await run(); say(done); await reload(); return true; } catch (e) { say(problem(e)); return false; }
  };
  return (
    <>
      <PageHead title="Macro Accounts" note="Give each account its own totals and graphs" />
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
        <Panel title="Your accounts">
          <ul>{status.accounts.map((a) => { const mine = ofAccount(status.sessions, a.id); return (
            <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line py-3 text-[14px] first:border-t-0">
              {editing?.id === a.id ? (
                <form className="flex w-full gap-2" onSubmit={async (e) => { e.preventDefault(); if (await edit(() => send("PATCH", `/api/accounts/${a.id}`, { name: editing.name }), "Renamed")) setEditing(null); }}>
                  <input autoFocus value={editing.name} onChange={(e) => setEditing({ id: a.id, name: e.target.value })} onKeyDown={(e) => e.key === "Escape" && setEditing(null)} aria-label={`New name for ${a.name}`} maxLength={40} className={field} />
                  <button className={button}>Save</button><button type="button" className={button} onClick={() => setEditing(null)}>Cancel</button>
                </form>
              ) : <>
                <span className="mr-auto"><span className="block font-medium">{a.name}</span><State sessions={mine} /></span>
                <button className={button} onClick={() => { setAccount(a.id); navigate("/analytics"); }}>Analytics</button>
                <button className={button} onClick={() => setEditing({ id: a.id, name: a.name })}>Rename</button>
                {status.accounts.length > 1 && !mine.length && <button className={button} onClick={() => edit(() => send("DELETE", `/api/accounts/${a.id}`), `Deleted ${a.name}`)}>Delete</button>}
              </>}
            </li>); })}</ul>
          <form className="mt-2 flex gap-2 border-t border-line pt-4" onSubmit={async (e) => { e.preventDefault(); if (await edit(() => send("POST", "/api/accounts", { name }), `Added ${name.trim()}`)) setName(""); }}>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New account name" aria-label="New account name" maxLength={40} className={field} />
            <button className={button} disabled={!name.trim()}>Add account</button>
          </form>
          <p className="mt-3 text-[13px] text-faint">Only an account with no sessions can be deleted, so your history stays safe.</p>
        </Panel>
        <Panel title="Sessions" note="Move a session if it belongs to a different account. Later sessions from the same log follow it.">
          {!status.sessions.length ? <Empty>No sessions yet.</Empty> : (
            <div className="max-h-[560px] overflow-auto"><table className="w-full text-[14px]">
              <thead><tr><th className={th}>Started</th><th className={th + right}>Length</th><th className={th + right + " pl-4"}>Honey</th><th className={th + " pl-5"}>Account</th></tr></thead>
              <tbody>{status.sessions.map((s) => (
                <tr key={s.id}>
                  <td className={td}>{day(s.t)}, {clock(s.t)}</td><td className={td + right + " num text-dim"}>{span(s.t1 - s.t)}</td><td className={td + right + " num pl-4"}>{honey(s.before + s.gain)}</td>
                  <td className={td + " pr-0! pl-5"}><Picker compact label={`Account for the session from ${day(s.t)}, ${clock(s.t)}`} value={s.account} options={status.accounts.map((a) => ({ value: a.id, label: a.name }))}
                    onChange={(account) => { if (account !== s.account) void edit(() => send("PATCH", `/api/sessions/${s.id}`, { account }), "Moved"); }} /></td>
                </tr>))}</tbody>
            </table></div>)}
        </Panel>
      </div>
    </>
  );
}
