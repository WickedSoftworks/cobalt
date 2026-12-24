import { open, readdir, stat, type FileHandle } from "node:fs/promises";
import { basename, join } from "node:path";
import { Engine, freshState } from "../parser/engine.ts";
import { redactLines } from "../parser/redact.ts";
import type { Store } from "./store.ts";

/** Long enough to always hold several whole lines. */
const TAIL = 1024;
const LOG_NAME = /^\d{4}-\d\d-\d\d-.+\.log$/i;

/** "x (1).log" is a second download of "x.log", so they share one history. */
export const sourceName = (file: string) => basename(file).replace(/ \(\d+\)(?=\.log$)/i, "");

/**
 * Index in `buf` of the first unread byte, or null if the last bytes we read are not in it.
 * The macro caps its log at 20 MB by dropping the oldest lines, so a byte offset alone is
 * not enough: the content slides, and we look for the last bytes we read instead.
 */
export function findResume(buf: Buffer, tail: Uint8Array): number | null {
  const at = buf.lastIndexOf(Buffer.from(tail));
  if (at >= 0) return at + tail.length;
  // One side may have come through Cobalt Link, which hides private parts before sending.
  const want = publicTail(tail);
  if (!want) return null;
  const text = redactLines(buf.toString("utf8")), i = text.lastIndexOf(want);
  if (i < 0 || (i > 0 && text[i - 1] !== "\n")) return null;
  let lines = text.slice(0, i + want.length).split("\n").length - 1, pos = 0;
  while (lines--) pos = buf.indexOf(10, pos) + 1;
  return pos;
}

/** The whole lines at the end of what was read, as Cobalt Link would have sent them. */
export function publicTail(tail: Uint8Array): string {
  const s = Buffer.from(tail).toString("utf8");
  return redactLines(tail.length < 256 ? s : s.slice(s.indexOf("\n") + 1)); // short means it starts where the log did
}

async function slice(fh: FileHandle, from: number, to: number): Promise<Buffer> {
  const buf = Buffer.alloc(Math.max(0, to - from));
  let n = 0;
  while (n < buf.length) {
    const { bytesRead } = await fh.read(buf, n, buf.length - n, from + n);
    if (!bytesRead) break;
    n += bytesRead;
  }
  return buf.subarray(0, n);
}

/** Read only what is new, which matters when the log is on another PC. */
async function unread(fh: FileHandle, size: number, offset: number, tail: Uint8Array | null) {
  if (tail?.length) {
    // Usual case: the file simply grew. Then: it slid, and our place is near the end. Then: anywhere.
    const starts = [offset - tail.length, size - (1 << 20), 0].filter((s) => s >= 0 && s < size);
    for (const start of starts) {
      const buf = await slice(fh, start, size);
      const at = findResume(buf, tail);
      if (at !== null) return { start: start + at, buf: buf.subarray(at) };
    }
  }
  return { start: 0, buf: await slice(fh, 0, size) };
}

/**
 * Parse whole lines from `buf`, which begins at byte `start` of the file. Returns lines read.
 * `utcOffset` is the macro PC's, in minutes, when that isn't this PC.
 */
export function ingestBuffer(store: Store, name: string, buf: Buffer, start: number, mtimeMs: number, utcOffset?: number): number {
  const src = store.source(name);
  const end = buf.lastIndexOf(10) + 1; // the unfinished last line arrives next time
  if (!end) return 0;
  const lines = buf.toString("utf8", 0, end).split(/\r?\n/);
  lines.pop();
  const engine = new Engine({ ...freshState(), ...src.state });
  const ops = engine.feed(lines, () => {
    if (utcOffset !== undefined) return Math.floor((mtimeMs / 1000 + utcOffset * 60) / 86400) * 86400 - utcOffset * 60;
    const d = new Date(mtimeMs);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000;
  });
  const tail = Buffer.concat([Buffer.from(src.tail ?? []), buf.subarray(Math.max(0, end - TAIL), end)]).subarray(-TAIL);
  store.apply(src.id, ops, start + end, tail, engine.state);
  return lines.length;
}

const PIECE = 1 << 20;
/** A whole log can take a second or two to read, so other people get a turn between pieces. */
export async function ingestUpload(store: () => Store, name: string, buf: Buffer): Promise<number> {
  const { tail } = store().source(name);
  let at = tail?.length ? findResume(buf, tail) ?? 0 : 0, lines = 0;
  while (at < buf.length) {
    const end = buf.length - at <= PIECE ? buf.length : buf.lastIndexOf(10, at + PIECE) + 1;
    if (end <= at) break;
    lines += ingestBuffer(store(), name, buf.subarray(at, end), at, Date.now());
    at = end;
    await Bun.sleep(0);
  }
  return lines;
}

/** Names the exact place reading stopped. Cobalt Link sends it back, so nothing is stored twice or skipped. */
export function cursorOf(store: Store, name: string): string {
  const s = store.source(name);
  return `${s.id}.${s.offset}.${Bun.hash(s.tail ?? "").toString(36)}`;
}

export async function ingestFile(store: Store, file: string): Promise<number> {
  const fh = await open(file, "r");
  try {
    const s = await fh.stat();
    const src = store.source(sourceName(file));
    const { start, buf } = await unread(fh, s.size, src.offset, src.tail);
    return ingestBuffer(store, sourceName(file), buf, start, s.mtimeMs);
  } finally { await fh.close(); }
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
    const n = await ingestFile(this.store, file);
    this.seen.set(file, key);
    return n;
  }
}
