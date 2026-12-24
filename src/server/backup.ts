import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

/**
 * Copy every database in `data` to `to`. Safe while Cobalt is running: each copy is one moment
 * in time, and includes what is still in the write-ahead log, which a plain file copy can miss.
 */
export function copyAll(data: string, to: string) {
  const part = to + ".part"; // so a copy that was cut short is never mistaken for a whole one
  rmSync(part, { recursive: true, force: true });
  mkdirSync(join(part, "users"), { recursive: true });
  const names = [...readdirSync(data), ...(existsSync(join(data, "users")) ? readdirSync(join(data, "users")).map((n) => `users/${n}`) : [])].filter((n) => n.endsWith(".db"));
  for (const name of names) {
    const db = new Database(join(data, name), { readwrite: true, create: false });
    try { db.exec("PRAGMA busy_timeout = 10000"); db.query("VACUUM INTO ?").run(join(part, name)); } finally { db.close(); }
  }
  renameSync(part, to);
  return names.length;
}

const DAY = /^\d{4}-\d\d-\d\d$/;
/** Today's copy, if there isn't one yet. Returns how many databases were copied. */
export function daily(data: string, today = new Date().toISOString().slice(0, 10), keep = 7) {
  const root = join(data, "backups"), to = join(root, today);
  if (existsSync(to)) return 0;
  mkdirSync(root, { recursive: true });
  const n = copyAll(data, to);
  for (const old of readdirSync(root).filter((d) => DAY.test(d)).sort().slice(0, -keep)) rmSync(join(root, old), { recursive: true, force: true });
  return n;
}

if (import.meta.main) {
  const data = process.env.COBALT_DATA ?? join(import.meta.dir, "../../data"), to = process.argv[2];
  if (to) {
    if (existsSync(to)) { console.error(`${to} already exists`); process.exit(1); }
    console.log(`Copied ${copyAll(data, to)} databases to ${to}`);
  } else {
    for (const end of ["SIGTERM", "SIGINT"] as const) process.on(end, () => process.exit(0));
    for (;;) {
      try { const n = daily(data); if (n) console.log(`Backed up ${n} databases`); } catch (e) { console.error("Backup failed:", (e as Error).message); }
      await Bun.sleep(3_600_000);
    }
  }
}
