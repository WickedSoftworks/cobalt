import { useCallback, useEffect, useMemo, useState } from "react";
import type { Status } from "../shared.ts";
import { api, problem, Refused, SharedContext } from "./api.ts";
import { Access } from "./pages/Access.tsx";
import { Accounts } from "./pages/Accounts.tsx";
import { Analytics } from "./pages/Analytics.tsx";
import { Explore } from "./pages/Explore.tsx";
import { Fleet } from "./pages/Fleet.tsx";
import { Graphs } from "./pages/Graphs.tsx";
import { Home } from "./pages/Home.tsx";
import { Live } from "./pages/Live.tsx";
import { Sessions } from "./pages/Sessions.tsx";
import { Shared, SharedHour } from "./pages/Shared.tsx";
import { Link, useLocation } from "./router.tsx";
import { NAV, Shell } from "./Shell.tsx";
import { Connect, FileButton, type ConnectProps } from "./Connect.tsx";
import { SignIn } from "./SignIn.tsx";
import { Loading, Problem } from "./ui.tsx";

const PAGES: Record<string, () => React.ReactNode> = { "/": Home, "/accounts": Accounts, "/analytics": Analytics, "/graphs": Graphs, "/sessions": Sessions, "/live": Live, "/fleet": Fleet, "/explore": Explore, "/shared": Shared, "/access": Access };
const upload = (f: File) => api<{ lines: number }>(`/api/import?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f });

/** A shared hour is a page of its own: whoever opens it may not be allowed to see anything else. */
export function App() {
  const id = /^\/shared\/([\w-]+)$/.exec(useLocation().path)?.[1];
  return id ? <SharedHour id={id} /> : <Main />;
}

function Main() {
  const { path } = useLocation();
  const [status, setStatus] = useState<Status | null>(null);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [chosen, setChosen] = useState(() => Number(localStorage.getItem("account")) || null);

  const troubles = status?.alerts.filter((a) => a.live).length ?? 0;

  const reload = useCallback(async () => {
    try { setStatus(await api<Status>("/api/status")); setVersion((v) => v + 1); setError(null); setSignedOut(false); }
    catch (e) { if (e instanceof Refused && e.status === 401) setSignedOut(true); else setError(problem(e)); }
  }, []);
  useEffect(() => {
    // Browsers allow six connections per site and a live stream holds one, even on a page kept
    // for the back button. So only a page someone can see keeps its stream.
    let es: EventSource | null = null, queued: Timer | undefined, t: Timer | undefined;
    const stop = () => { es?.close(); es = null; clearInterval(t); clearTimeout(queued); queued = undefined; };
    const start = () => {
      stop();
      if (document.hidden) return;
      void reload();
      es = new EventSource("/api/stream");
      es.onmessage = () => { queued ??= setTimeout(() => { queued = undefined; void reload(); }, 500); };
      t = setInterval(reload, 20_000); // also refreshes "last heard" ages
    };
    start();
    document.addEventListener("visibilitychange", start);
    window.addEventListener("pagehide", stop);
    window.addEventListener("pageshow", start);
    return () => { stop(); document.removeEventListener("visibilitychange", start); window.removeEventListener("pagehide", stop); window.removeEventListener("pageshow", start); };
  }, [reload]);
  useEffect(() => {
    const here = NAV.flatMap((g) => g.items).find((i) => i.href === path);
    document.title = (troubles ? `(${troubles}) ` : "") + (here ? `${here.label} · Cobalt` : "Cobalt");
  }, [path, troubles]);
  useEffect(() => { if (note && !note.startsWith("Reading")) { const t = setTimeout(() => setNote(null), 6000); return () => clearTimeout(t); } }, [note]);

  const take = async (files: FileList | null) => {
    for (const f of [...(files ?? [])]) {
      setNote(`Reading ${f.name}`);
      try { const { lines } = await upload(f); setNote(lines ? `Read ${lines.toLocaleString()} new lines from ${f.name}` : `Nothing new in ${f.name}`); await reload(); }
      catch (e) { setNote(problem(e)); }
    }
  };
  const account = status?.accounts.some((a) => a.id === chosen) ? chosen : null;
  const shared = useMemo(() => status && {
    status, version, account, reload, say: setNote,
    setAccount: (id: number | null) => { setChosen(id); if (id) localStorage.setItem("account", String(id)); else localStorage.removeItem("account"); },
  }, [status, version, account, reload]);
  const Page = PAGES[path];
  if (signedOut) return <SignIn />;

  return (
    <SharedContext value={shared}>
      <div onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={(e) => { if (!e.relatedTarget) setDragging(false); }}
        onDrop={(e) => { e.preventDefault(); setDragging(false); void take(e.dataTransfer.files); }}>
        <Shell path={path} status={status} onSaved={reload} onFiles={take}>
          {error && <Problem>{error}</Problem>}
          {!status ? !error && <Loading /> : !Page ? <Missing /> : !status.sessions.length && path !== "/accounts" && path !== "/access" ? <Welcome status={status} onSaved={reload} onFiles={take} /> : <Page />}
        </Shell>
        {dragging && <div className="pointer-events-none fixed inset-3 z-50 grid place-items-center rounded-[8px] border-2 border-dashed border-honey bg-bg/85 text-xl">Drop the log to add it</div>}
        {note && <div role="status" className="fixed bottom-5 left-1/2 z-60 max-w-[90vw] -translate-x-1/2 rounded-[5px] border border-edge bg-raised px-4 py-2.5 text-[14px]">{note}</div>}
      </div>
    </SharedContext>
  );
}

const Missing = () => (
  <div className="mx-auto max-w-xl py-[14vh]">
    <h1 className="text-[2rem] leading-tight font-medium">There's no page here</h1>
    <p className="mt-3 text-dim"><Link href="/" className="underline underline-offset-4">Back to the overview</Link></p>
  </div>);
const Welcome = (props: ConnectProps) => (
  <div className="mx-auto max-w-xl py-[14vh]">
    <h1 className="text-[2rem] leading-tight font-medium">Nothing recorded yet</h1>
    <p className="mt-3 text-dim">Connect the PC that runs your macro to follow it live. Or drop a macro log anywhere on this page to see its sessions.</p>
    <div className="mt-6 flex flex-wrap items-center gap-3"><Connect big {...props} /><FileButton onFiles={props.onFiles} /></div>
  </div>);
