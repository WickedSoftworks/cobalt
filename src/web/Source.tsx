import { useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { FolderOpenIcon } from "@phosphor-icons/react/dist/csr/FolderOpen";
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning";
import type { Status } from "../shared.ts";
import { problem, send } from "./api.ts";

export const FileButton = ({ onFiles }: { onFiles: (f: FileList | null) => void }) => (
  <label className="relative inline-block cursor-pointer rounded-[4px] border border-edge px-3.5 py-2 text-[14px] hover:bg-line has-focus-visible:outline-2 has-focus-visible:outline-honey">
    Choose a log file<input type="file" accept=".log,.txt" multiple className="sr-only" onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }} />
  </label>);

export function Source({ status, onSaved, onFiles }: { status: Status | null; onSaved: () => void; onFiles: (f: FileList | null) => void }) {
  const w = status?.watch;
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { setResult(await send<Status["watch"]>("POST", "/api/watch", { path })); onSaved(); }
    catch (err) { setResult({ ok: false, message: problem(err) }); }
    setBusy(false);
  };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { setOpen(o); if (o) { setPath(w?.path ?? ""); setResult(null); } }}>
      <Dialog.Trigger className="flex max-w-full items-center gap-2 rounded-[4px] px-3 py-1.5 text-[14px] text-dim hover:bg-raised hover:text-ink">
        {w?.path && !w.ok ? <WarningIcon weight="fill" size={17} className="shrink-0 text-convert" /> : <FolderOpenIcon weight="fill" size={17} className="shrink-0" />}
        <span className="truncate">{w?.path ? w.message : "Set log folder"}</span>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/60" />
        <Dialog.Popup className="pop fixed top-[14vh] left-1/2 z-50 w-[min(34rem,calc(100vw-2rem))] -translate-x-1/2 rounded-[8px] border border-edge bg-surface p-6 outline-none">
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
