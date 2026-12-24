import { useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { DesktopIcon } from "@phosphor-icons/react/dist/csr/Desktop";
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning";
import type { Status } from "../shared.ts";
import { copy, problem, send } from "./api.ts";
import { clock, span } from "./format.ts";
import { button } from "./ui.tsx";

export interface ConnectProps { status: Status | null; onSaved: () => void; onFiles: (f: FileList | null) => void }

export const FileButton = ({ onFiles }: { onFiles: (f: FileList | null) => void }) => (
  <label className="relative inline-block cursor-pointer rounded-[4px] border border-edge px-3 py-1.5 text-[14px] hover:bg-raised has-focus-visible:outline-2 has-focus-visible:outline-honey">
    Choose a log file<input type="file" accept=".log,.txt" multiple className="sr-only" onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }} />
  </label>);

const HERE = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const input = "num min-w-0 flex-1 rounded-[4px] border border-edge bg-bg px-3 py-2 text-[13px] placeholder:text-faint";
const main = "rounded-[4px] bg-gather px-4 py-2 text-[14px] font-medium text-white disabled:opacity-60";
/** Cobalt Link says hello every five minutes even when the log is quiet. */
const heard = (seen: number | null) => { const ago = Date.now() / 1000 - (seen ?? 0); return ago < 400 ? { ok: true, text: "Connected" } : { ok: false, text: seen ? `Last heard ${span(ago)} ago` : "Not heard from yet" }; };
const Mark = ({ ok }: { ok: boolean }) => ok ? <CheckCircleIcon weight="fill" size={17} className="shrink-0 text-good" /> : <WarningIcon weight="fill" size={17} className="shrink-0 text-convert" />;

function label(status: Status | null): { ok: boolean | null; text: string } {
  const w = status?.watch, live = status?.devices.filter((d) => heard(d.seen).ok).length ?? 0;
  if (live) return { ok: true, text: live === 1 ? "1 PC connected" : `${live} PCs connected` };
  if (w?.path) return { ok: w.ok, text: w.message };
  return status?.devices.length ? { ok: false, text: "Macro PC is quiet" } : { ok: null, text: "Connect macro" };
}

/** Everything about getting logs in: Cobalt Link, a folder on this PC, or a file by hand. */
export function Connect({ status, onSaved, onFiles, big }: ConnectProps & { big?: boolean }) {
  const w = status?.watch, now = label(status);
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<{ code: string; until: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setResult(null);
    try { await fn(); onSaved(); } catch (e) { setResult({ ok: false, message: problem(e) }); }
    setBusy(false);
  };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { setOpen(o); if (o) { setPath(w?.path ?? ""); setResult(null); setCode(null); setCopied(false); } }}>
      <Dialog.Trigger className={big ? main : "flex max-w-full items-center gap-2 rounded-[4px] px-3 py-1.5 text-[14px] text-dim hover:bg-raised hover:text-ink"}>
        {big ? "Connect macro" : <>{now.ok === null ? <DesktopIcon weight="fill" size={17} className="shrink-0" /> : <Mark ok={now.ok} />}<span className="truncate">{now.text}</span></>}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/60" />
        <Dialog.Popup className="pop fixed top-[8vh] left-1/2 z-50 max-h-[84vh] w-[min(36rem,calc(100vw-2rem))] -translate-x-1/2 overflow-y-auto rounded-[8px] border border-edge bg-surface p-6 outline-none">
          <Dialog.Title className="text-[1.2rem] font-semibold">Connect your macro</Dialog.Title>
          <Dialog.Description className="mt-1 text-[14px] text-dim">Run Cobalt Link on the PC with the macro. It sends new log lines here as they appear, and removes private server links, tokens and IP addresses first.</Dialog.Description>
          <ol className="mt-4 flex flex-col gap-4 text-[14px]">
            <li>
              <p className="mb-2 font-medium">1. Download it on the macro PC</p>
              {status?.download ? <a href="/download/cobalt-link.exe" download className={button + " inline-block"}>Download Cobalt Link for Windows</a> : <p className="text-dim">It hasn't been built on this server yet. README.md explains how.</p>}
            </li>
            <li>
              <p className="mb-2 font-medium">2. Open it and paste a link code</p>
              {!code ? <button disabled={busy} className={main} onClick={() => run(async () => { setCode(await send("POST", "/api/link-code")); setCopied(false); })}>Get a link code</button> : <>
                <div className="flex gap-2"><input readOnly value={code.code} aria-label="Link code" onFocus={(e) => e.target.select()} className={input} />
                  <button className={button} onClick={async () => setCopied(await copy(code.code))}>{copied ? "Copied" : "Copy"}</button></div>
                <p className="mt-2 text-[13px] text-faint">Works once, until {clock(code.until)}. Anyone who has it can add logs to your Cobalt, so don't share it.</p>
                {HERE && <p className="mt-2 flex items-start gap-2 text-[14px]"><Mark ok={false} />This code only works on this PC, because you opened Cobalt at {location.host}. For another PC, get the code at the address your other devices use.</p>}</>}
            </li>
          </ol>
          {!!status?.devices.length && <ul className="mt-5 border-t border-line pt-1">{status.devices.map((d) => { const h = heard(d.seen); return (
            <li key={d.id} className="flex items-center gap-3 border-t border-line py-2.5 text-[14px] first:border-t-0">
              <Mark ok={h.ok} /><span className="mr-auto min-w-0"><span className="block truncate font-medium">{d.name}</span><span className="text-[13px] text-dim">{h.text}</span></span>
              <button disabled={busy} className={button} aria-label={`Unlink ${d.name}`} onClick={() => run(() => send("DELETE", `/api/devices/${d.id}`))}>Unlink</button>
            </li>); })}</ul>}
          {w && <section className="mt-6 border-t border-line pt-4">
            <h3 className="text-[14px] font-medium">Macro on this same PC?</h3>
            {w.editable ? <>
              <p className="mt-1 text-[14px] text-dim">Cobalt can read the log folder itself. It only ever reads from it.</p>
              <form onSubmit={(e) => { e.preventDefault(); void run(async () => setResult(await send<{ ok: boolean; message: string }>("POST", "/api/watch", { path }))); }} className="mt-3 flex gap-2">
                <input value={path} onChange={(e) => setPath(e.target.value)} aria-label="Log folder" spellCheck={false} placeholder="C:\path\to\logs" className={input} />
                <button disabled={busy} className={button}>Watch folder</button>
              </form></> : <p className="mt-1 text-[14px] text-dim">{w.path ? `${w.message}. ` : ""}You can set a log folder on the PC that runs Cobalt.</p>}
          </section>}
          {result && <p role="status" className="mt-3 flex items-center gap-2 text-[14px]"><Mark ok={result.ok} />{result.message}</p>}
          <div className="mt-6 flex items-center justify-between gap-3 border-t border-line pt-4">
            <p className="text-[14px] text-dim">Or add a log by hand</p><FileButton onFiles={(f) => { setOpen(false); onFiles(f); }} />
          </div>
          <Dialog.Close className="mt-4 text-[14px] text-dim underline underline-offset-4 hover:text-ink">Close</Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
