import { useState } from "react";
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight";
import { UserIcon } from "@phosphor-icons/react/dist/csr/User";
import type { Access as Data } from "../../shared.ts";
import { copy, onlyHere, problem, send, useApi, useShared } from "../api.ts";
import { ago, clock, day } from "../format.ts";
import { button, Empty, Loading, PageHead, Panel, Problem } from "../ui.tsx";

const row = "flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line py-3 text-[14px] first:border-t-0";
const code = "num rounded-[3px] bg-raised px-1.5 py-0.5 text-[13px] break-all";

export function Access() {
  const { status, reload, say } = useShared();
  const { data, error } = useApi<Data>("/api/access");
  const edit = async (run: () => Promise<unknown>, done: string) => { try { await run(); say(done); await reload(); } catch (e) { say(problem(e)); } };
  if (!data) return error ? <Problem>{error}</Problem> : <Loading />;
  return (
    <>
      <PageHead title="Sign-in and Access" note={data.logins ? "Who can open this Cobalt, and where you're signed in" : "Sign-in is off, so everyone who can reach this Cobalt sees and can change everything"} />
      {error && <Problem>{error}</Problem>}
      {!data.logins ? <Setup callbacks={data.callbacks} /> : (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
          <Browsers list={data.browsers} edit={edit} />
          {status.me.owner && data.people && <div className="flex min-w-0 flex-col gap-5">
            {data.allowed && <Allowed list={data.allowed} edit={edit} />}
            {data.invites && <Invites list={data.invites} open={data.open} listed={!!data.allowed} edit={edit} />}<People list={data.people} edit={edit} />
            <details className="panel p-5"><summary className="flex items-center gap-2.5 font-semibold"><CaretRightIcon weight="fill" size={11} className="turn shrink-0 text-dim" />Addresses to list in your Discord application</summary><div className="mt-3"><Addresses list={data.callbacks} /></div></details>
          </div>}
        </div>)}
    </>
  );
}

type Edit = (run: () => Promise<unknown>, done: string) => Promise<void>;

/** Asks once more before doing something that shuts someone out. */
function Sure({ children, ask, onYes }: { children: string; ask: string; onYes: () => void }) {
  const [sure, setSure] = useState(false);
  return <button className={`${button} ${sure ? "border-down! text-down" : ""}`} onBlur={() => setSure(false)} onClick={() => { if (sure) onYes(); setSure(!sure); }}>{sure ? ask : children}</button>;
}

function Browsers({ list, edit }: { list: Data["browsers"]; edit: Edit }) {
  return (
    <Panel title="Where you're signed in" note="Sign out any browser you don't recognise. Each one lasts 30 days."
      action={list.length > 1 && <Sure ask="Sign out the others?" onYes={() => void edit(() => send("DELETE", "/api/browsers"), "Signed out everywhere else")}>Sign out others</Sure>}>
      <ul>{list.map((b) => (
        <li key={b.id} className={row}>
          <span className="mr-auto"><span className="block font-medium">{b.name}</span><span className="text-[13px] text-dim">{b.current ? "This browser" : b.seen ? `Last used ${ago(b.seen)}` : "Not used lately"}{b.created && `, signed in ${day(b.created)}`}</span></span>
          {!b.current && <button className={button} aria-label={`Sign out ${b.name}`} onClick={() => void edit(() => send("DELETE", `/api/browsers/${b.id}`), `Signed out ${b.name}`)}>Sign out</button>}
        </li>))}</ul>
    </Panel>
  );
}

function Allowed({ list, edit }: { list: NonNullable<Data["allowed"]>; edit: Edit }) {
  const [name, setName] = useState("");
  return (
    <Panel title="Who can use the public address" note="Only you and these Discord usernames. It doesn't apply on this PC or your own network.">
      {!list.length ? <Empty>Nobody but you.</Empty> : <ul>{list.map((a) => (
        <li key={a.id} className={row}>
          <span className="mr-auto min-w-0"><span className="block truncate font-medium">{a.name}</span><span className="text-[13px] text-dim">{a.joined ? "Has signed in" : "Hasn't signed in yet"}</span></span>
          <Sure ask="Take off the list?" onYes={() => void edit(() => send("DELETE", `/api/allowed/${a.id}`), `${a.name} can't use the public address any more`)}>Remove</Sure>
        </li>))}</ul>}
      <form className="mt-2 flex gap-2 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); void edit(async () => { await send("POST", "/api/allowed", { name }); setName(""); }, "Added to the list"); }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Discord username" aria-label="Discord username" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={40} className="min-w-0 flex-1 rounded-[4px] border border-edge bg-bg px-3 py-1.5 text-[14px] placeholder:text-faint" />
        <button className={button} disabled={!name.trim()}>Add</button>
      </form>
      <p className="mt-3 text-[13px] text-faint">Use the username, not the display name. After someone's first sign-in it follows their account, even if they change it.</p>
    </Panel>
  );
}

function Invites({ list, open, listed, edit }: { list: NonNullable<Data["invites"]>; open: boolean; listed: boolean; edit: Edit }) {
  const { say } = useShared();
  const [url, setUrl] = useState<string | null>(null);
  const make = () => edit(async () => { const r = await send<{ url: string }>("POST", "/api/invites"); setUrl(r.url); }, "Invite made");
  return (
    <Panel title="Invites" note={open ? "Anyone with a Discord account can join without one, because COBALT_SIGNUPS is open" : `New people need one to join${listed ? " on your own network" : ""}. Each works once and lasts 7 days.`}
      action={<button className={button} onClick={() => void make()}>Make an invite</button>}>
      {url && <div className="mb-2">
        <div className="flex gap-2"><input readOnly value={url} aria-label="Invite link" onFocus={(e) => e.target.select()} className="num min-w-0 flex-1 rounded-[4px] border border-edge bg-bg px-3 py-1.5 text-[13px]" />
          <button className={button} onClick={async () => say((await copy(url)) ? "Invite copied" : "The browser blocked copying")}>Copy</button></div>
        <p className="mt-2 text-[13px] text-faint">Send it to one person. It won't be shown again. They must be able to reach this Cobalt, and they get stats of their own, not yours.{onlyHere(url)}</p>
      </div>}
      {!list.length ? !url && <Empty>No unused invites.</Empty> : <ul>{list.map((i) => (
        <li key={i.id} className={row}><span className="mr-auto">Made {day(i.created)} at {clock(i.created)}<span className="block text-[13px] text-dim">Works until {day(i.until)}</span></span>
          <button className={button} onClick={() => { setUrl(null); void edit(() => send("DELETE", `/api/invites/${i.id}`), "Invite cancelled"); }}>Cancel</button></li>))}</ul>}
    </Panel>
  );
}

function People({ list, edit }: { list: NonNullable<Data["people"]>; edit: Edit }) {
  return (
    <Panel title="People" note="Everyone has separate stats. You can't see theirs here, and they can't see yours.">
      {!list.length ? <Empty>Nobody else has joined.</Empty> : <ul>{list.map((p) => (
        <li key={p.id} className={row}>
          {p.avatar ? <img src={p.avatar} alt="" width={28} height={28} referrerPolicy="no-referrer" className="rounded-full" /> : <UserIcon weight="fill" size={22} className="text-dim" />}
          <span className="mr-auto min-w-0"><span className="block truncate font-medium">{p.name}</span><span className="text-[13px] text-dim">{p.blocked ? "Removed. Their stats are kept." : `Joined ${day(p.joined)}, ${p.pcs} ${p.pcs === 1 ? "PC" : "PCs"}${p.seen ? `, last here ${ago(p.seen)}` : ""}`}</span></span>
          {p.blocked ? <button className={button} onClick={() => void edit(() => send("PATCH", `/api/people/${p.id}`, { blocked: false }), `${p.name} can sign in again`)}>Let back in</button>
            : <Sure ask="Remove access?" onYes={() => void edit(() => send("PATCH", `/api/people/${p.id}`, { blocked: true }), `${p.name} no longer has access`)}>Remove</Sure>}
        </li>))}</ul>}
    </Panel>
  );
}

function Addresses({ list }: { list: string[] }) {
  const { say } = useShared();
  return <ul>{list.map((c) => (
    <li key={c} className="flex items-center gap-3 border-t border-line py-2 first:border-t-0"><span className="num min-w-0 flex-1 text-[13px] break-all">{c}</span>
      <button className={button} aria-label={`Copy ${c}`} onClick={async () => say((await copy(c)) ? "Address copied" : "The browser blocked copying")}>Copy</button></li>))}</ul>;
}

function Setup({ callbacks }: { callbacks: string[] }) {
  const step = "border-t border-line py-4 first:border-t-0 first:pt-0 last:pb-0";
  return (
    <Panel title="Turn on sign-in with Discord" note="About five minutes, on the PC that runs Cobalt. Your existing stats become yours." className="max-w-3xl">
      <ol className="mt-1 text-[14px]">
        <li className={step}><h3 className="font-medium">1. Make a Discord application</h3>
          <p className="mt-1 text-dim">In the <a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer" className="text-ink underline underline-offset-4">Discord Developer Portal</a>, choose New Application. Call it Cobalt, or anything you like. People see the name when they sign in.</p></li>
        <li className={step}><h3 className="font-medium">2. Add these addresses under OAuth2, Redirects</h3>
          <p className="mt-1 mb-2 text-dim">They have to match exactly. Leave out any you don't use.</p><Addresses list={callbacks} /></li>
        <li className={step}><h3 className="font-medium">3. Put the client ID and secret in Cobalt's .env file</h3>
          <p className="mt-1 text-dim">In Cobalt's folder, copy <span className={code}>.env.example</span> to <span className={code}>.env</span>. Fill in <span className={code}>COBALT_DISCORD_ID</span> and <span className={code}>COBALT_DISCORD_SECRET</span> from the OAuth2 page. Never share the secret or paste it into a chat.</p></li>
        <li className={step}><h3 className="font-medium">4. Restart Cobalt, then sign in on this PC first</h3>
          <p className="mt-1 text-dim">Open <span className={code}>{callbacks[0]?.replace("/auth/discord/callback", "")}</span> on the PC that runs Cobalt. The first person to sign in there becomes the owner. After that, new people need an invite from you.</p></li>
      </ol>
    </Panel>
  );
}
