import { open, readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { Engine, freshState } from "../parser/engine.ts";
import type { Store } from "./store.ts";

const TAIL = 256;
const LOG_NAME = /^\d{4}-\d\d-\d\d-.+\.log$/i;

/** "x (1).log" is a second download of "x.log", so they share one history. */
export const sourceName = (file: string) => basename(file).replace(/ \(\d+\)(?=\.log$)/i, "");

/**
 * Where unread data starts. The macro caps its log at 20 MB by dropping the oldest
 * lines, so a byte offset alone is not enough: find the last bytes we read instead.
 */
export function resumeAt(buf: Uint8Array, offset: number, tail: Uint8Array | null): number {
  if (!tail?.length) return 0;
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  const t = Buffer.from(tail);
  if (offset <= b.length && offset >= t.length && b.subarray(offset - t.length, offset).equals(t)) return offset;
  const at = b.lastIndexOf(t);
  return at < 0 ? 0 : at + t.length;
}

export function ingestBuffer(store: Store, name: string, buf: Uint8Array, mtimeMs: number): number {
  const src = store.source(name);
  const from = resumeAt(buf, src.offset, src.tail);
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  const end = b.lastIndexOf(10) + 1; // whole lines only; the rest arrives next time
  if (end <= from) return 0;
  const lines = b.toString("utf8", from, end).split(/\r?\n/);
  lines.pop();
  const engine = new Engine(src.state ?? freshState());
  const ops = engine.feed(lines, () => {
    const d = new Date(mtimeMs);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000;
  });
  store.apply(src.id, ops, end, b.subarray(Math.max(0, end - TAIL), end), engine.state);
  return lines.length;
}

export interface WatchStatus { path: string | null; ok: boolean; message: string; checkedAt: number }

export class Watcher {
  status: WatchStatus = { path: null, ok: false, message: "No log folder set", checkedAt: 0 };
  private seen = new Map<string, string>();
  private busy = false;
  constructor(private store: Store, private onChange: () => void) {}

  start(everyMs = 2000) { setInterval(() => void this.poll(), everyMs); void this.poll(); }

  setPath(path: string) {
    this.store.setSetting("watch", path);
    this.seen.clear();
    return this.poll();
  }

  async poll() {
    if (this.busy) return;
    this.busy = true;
    const path = this.store.setting("watch");
    try {
      if (!path) { this.status = { path: null, ok: false, message: "No log folder set", checkedAt: Date.now() }; return; }
      const files = await this.files(path);
      let read = 0;
      for (const f of files) read += await this.read(f);
      this.status = files.length
        ? { path, ok: true, message: `Watching ${files.length} log ${files.length === 1 ? "file" : "files"}`, checkedAt: Date.now() }
        : { path, ok: false, message: "That folder has no macro logs in it", checkedAt: Date.now() };
      if (read) this.onChange();
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      const message = code === "ENOENT" ? "Can't find that path"
        : code === "EPERM" || code === "EACCES" ? "Windows refused access to that path"
        : `Can't read the log (${code ?? (e as Error).message})`;
      this.status = { path, ok: false, message, checkedAt: Date.now() };
    } finally { this.busy = false; }
  }

  private async files(path: string): Promise<string[]> {
    const s = await stat(path);
    if (s.isFile()) return [path];
    return (await readdir(path)).filter((n) => LOG_NAME.test(n)).sort().map((n) => join(path, n));
  }

  private async read(file: string): Promise<number> {
    const s = await stat(file);
    const key = `${s.size}:${s.mtimeMs}`;
    if (this.seen.get(file) === key) return 0;
    const fh = await open(file, "r");
    try {
      const n = ingestBuffer(this.store, sourceName(file), await fh.readFile(), s.mtimeMs);
      this.seen.set(file, key);
      return n;
    } finally { await fh.close(); }
  }
}
