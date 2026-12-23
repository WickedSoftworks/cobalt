import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Select } from "@base-ui/react/select";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { FolderOpenIcon } from "@phosphor-icons/react/dist/csr/FolderOpen";
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning";
import type { Overview, SessionSummary, Status } from "../shared.ts";
import { clock, day, honey, span } from "./format.ts";
import { Events, Fields, Hours, Planters, Tallies } from "./Panels.tsx";
import { Recorder } from "./Recorder.tsx";
import logo from "./icon.svg";

const LIVE = 180;
const isLive = (s: SessionSummary) => !!s.open && Date.now() / 1000 - s.t1 < LIVE;

/** The newest session, unless it is a brief false start. */
const pick = (all: SessionSummary[]) => all.find((s) => isLive(s) || s.t1 - s.t > 600) ?? all[0];

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const body = (await r.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!r.ok) throw new Error(body?.message ?? `Cobalt's server answered ${r.status}`);
  return body as T;
}
const upload = (f: File) => api<{ lines: number }>(`/api/import?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f });

export function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const want = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const s = await api<Status>("/api/status");
      setStatus(s);
      const id = (chosen !== null && s.sessions.some((x) => x.id === chosen) ? chosen : pick(s.sessions)?.id) ?? null;
      want.current = id;
      if (id !== null) { const o = await api<Overview>(`/api/sessions/${id}`); if (want.current === id) setData(o); }
      setError(null);
    } catch (e) { setError(e instanceof TypeError ? "Cobalt's server isn't answering. Start it again with: bun start" : (e as Error).message); }
  }, [chosen]);

  useEffect(() => {
    void load();
    const es = new EventSource("/api/stream");
    let queued: Timer | undefined;
    es.onmessage = () => { queued ??= setTimeout(() => { queued = undefined; void load(); }, 500); };
    const t = setInterval(load, 20_000); // also refreshes "last line" ages
    return () => { es.close(); clearInterval(t); clearTimeout(queued); };
  }, [load]);

  const take = async (files: FileList | null) => {
    for (const f of files ?? []) {
      setNote(`Reading ${f.name}`);
      try { const { lines } = await upload(f); setNote(lines ? `Read ${lines.toLocaleString()} new lines from ${f.name}` : `Nothing new in ${f.name}`); await load(); }
      catch (e) { setNote((e as Error).message); }
    }
  };
  useEffect(() => { if (note && !note.startsWith("Reading")) { const t = setTimeout(() => setNote(null), 6000); return () => clearTimeout(t); } }, [note]);

  return (
    <div className="min-h-screen" onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={(e) => { if (!e.relatedTarget) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); void take(e.dataTransfer.files); }}>
      <header className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line px-5 py-3 lg:px-8">
        <h1 className="flex items-center gap-2.5 text-[1.2rem] font-semibold tracking-tight"><img src={logo} alt="" width={22} height={22} />Cobalt</h1>
        {status && status.sessions.length > 0 && data && <SessionPicker all={status.sessions} value={data.session.id} onChange={setChosen} />}
        <div className="ml-auto"><Source status={status} onSaved={load} onFiles={take} /></div>
      </header>
      <main className="mx-auto max-w-[1520px] px-5 py-6 lg:px-8">
        {error && <p role="alert" className="mb-5 flex items-center gap-2 rounded-[5px] border border-down px-4 py-3"><WarningIcon weight="fill" size={18} className="text-down" />{error}</p>}
        {!status && !error && <p className="py-24 text-center text-dim">Loading</p>}
        {status && !status.sessions.length && <Welcome onFiles={take} />}
        {data && status && status.sessions.length > 0 && <>
          <Headline data={data} />
          <Recorder data={data} />
          <div className="mt-5 grid gap-5 lg:grid-cols-3">
            <Hours data={data} /><Fields data={data} />
            <Events data={data} /><div className="flex flex-col gap-5"><Tallies data={data} /></div>
            <div className="lg:col-span-3"><Planters data={data} /></div>
          </div>
        </>}
      </main>
      {dragging && <div className="pointer-events-none fixed inset-3 z-50 grid place-items-center rounded-[8px] border-2 border-dashed border-honey bg-bg/85 text-xl">Drop the log to add it</div>}
      {note && <div role="status" className="fixed bottom-5 left-1/2 z-40 max-w-[90vw] -translate-x-1/2 rounded-[5px] border border-edge bg-raised px-4 py-2.5 text-[14px]">{note}</div>}
    </div>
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
        <p className="mt-1 text-[clamp(2.75rem,6vw,4.5rem)] leading-none font-medium tracking-[-0.03em]">{honey(s.before + s.gain)} <span className="text-[0.38em] tracking-normal text-dim">honey</span></p>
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

function SessionPicker({ all, value, onChange }: { all: SessionSummary[]; value: number; onChange: (id: number) => void }) {
  const name = (s: SessionSummary) => `${day(s.t)}, ${clock(s.t)}`;
  return (
    <Select.Root value={value} onValueChange={(v) => v !== null && onChange(v)} items={all.map((s) => ({ value: s.id, label: name(s) }))}>
      <Select.Trigger aria-label="Session" className="flex items-center gap-2 rounded-[4px] border border-edge px-3 py-1.5 text-[14px] hover:bg-raised">
        <Select.Value /><Select.Icon><CaretDownIcon weight="fill" size={12} className="text-dim" /></Select.Icon>
      </Select.Trigger>
      <Select.Portal><Select.Positioner sideOffset={6} align="start" alignItemWithTrigger={false} className="z-30">
        <Select.Popup className="pop max-h-[60vh] min-w-80 overflow-auto rounded-[5px] border border-edge bg-raised p-1 text-[14px] outline-none">
          {all.map((s) => (
            <Select.Item key={s.id} value={s.id} className="flex cursor-default items-baseline gap-4 rounded-[3px] px-3 py-2 outline-none data-[highlighted]:bg-line data-[selected]:text-honey">
              <Select.ItemText>{name(s)}</Select.ItemText>
              <span className="num ml-auto text-xs text-dim">{span(s.t1 - s.t)}</span><span className="num w-16 text-right">{honey(s.before + s.gain)}</span>
            </Select.Item>))}
        </Select.Popup>
      </Select.Positioner></Select.Portal>
    </Select.Root>
  );
}

const FileButton = ({ onFiles }: { onFiles: (f: FileList | null) => void }) => (
  <label className="inline-block cursor-pointer rounded-[4px] border border-edge px-3.5 py-2 text-[14px] hover:bg-line has-focus-visible:outline-2 has-focus-visible:outline-honey">
    Choose a log file<input type="file" accept=".log,.txt" multiple className="sr-only" onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }} />
  </label>);

function Source({ status, onSaved, onFiles }: { status: Status | null; onSaved: () => void; onFiles: (f: FileList | null) => void }) {
  const w = status?.watch;
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { setResult(await api<Status["watch"]>("/api/watch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path }) })); onSaved(); }
    catch (err) { setResult({ ok: false, message: (err as Error).message }); }
    setBusy(false);
  };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { setOpen(o); if (o) { setPath(w?.path ?? ""); setResult(null); } }}>
      <Dialog.Trigger className="flex items-center gap-2 rounded-[4px] px-3 py-1.5 text-[14px] text-dim hover:bg-raised hover:text-ink">
        {w?.path && !w.ok ? <WarningIcon weight="fill" size={17} className="text-convert" /> : <FolderOpenIcon weight="fill" size={17} />}{w?.path ? w.message : "Set log folder"}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/60" />
        <Dialog.Popup className="pop fixed top-[14vh] left-1/2 z-50 w-[min(34rem,calc(100vw-2rem))] -translate-x-1/2 rounded-[8px] border border-edge bg-raised p-6 outline-none">
          <Dialog.Title className="text-[1.2rem] font-semibold">Where the logs are</Dialog.Title>
          <Dialog.Description className="mt-1 text-[14px] text-dim">Cobalt checks this folder every two seconds and only ever reads from it. A shared folder on another PC works too.</Dialog.Description>
          <form onSubmit={save} className="mt-4 flex gap-2">
            <input value={path} onChange={(e) => setPath(e.target.value)} aria-label="Log folder" spellCheck={false} placeholder="\\macro-pc\MacroLog$" className="num min-w-0 flex-1 rounded-[4px] border border-edge bg-bg px-3 py-2 text-[13px] placeholder:text-faint" />
            <button disabled={busy} className="rounded-[4px] bg-gather px-4 py-2 text-[14px] font-medium text-white disabled:opacity-60">{busy ? "Checking" : "Watch folder"}</button>
          </form>
          {result && <p role="status" className="mt-3 flex items-center gap-2 text-[14px]">{result.ok ? <CheckCircleIcon weight="fill" size={17} className="text-good" /> : <WarningIcon weight="fill" size={17} className="text-convert" />}{result.message}</p>}
          <div className="mt-6 flex items-center justify-between gap-3 border-t border-line pt-4">
            <p className="text-[14px] text-dim">Or add a log by hand</p><FileButton onFiles={(f) => { setOpen(false); onFiles(f); }} />
          </div>
          <Dialog.Close className="mt-4 text-[14px] text-dim underline underline-offset-4 hover:text-ink">Close</Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const Welcome = ({ onFiles }: { onFiles: (f: FileList | null) => void }) => (
  <div className="mx-auto max-w-xl py-[14vh]">
    <h2 className="text-[2rem]! leading-tight font-medium!">Nothing recorded yet</h2>
    <p className="mt-3 text-dim">Drop a macro log anywhere on this page to see its session. To follow the macro live, set the log folder at the top right.</p>
    <div className="mt-6"><FileButton onFiles={onFiles} /></div>
  </div>);
