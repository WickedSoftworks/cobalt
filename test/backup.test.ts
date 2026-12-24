import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { daily } from "../src/server/backup.ts";
import { OWNER, Users } from "../src/server/users.ts";

test("backs up while in use, once a day, and keeps the newest", () => {
  const dir = mkdtempSync(join(tmpdir(), "cobalt-backup-")), users = new Users(dir);
  users.store(OWNER).setSetting("x", "1"); users.store(2).setSetting("x", "2"); // still open, and only in the write-ahead log
  expect(daily(dir, "2026-01-01", 2)).toBe(3);
  expect(daily(dir, "2026-01-01", 2)).toBe(0);
  const read = (f: string) => { const db = new Database(join(dir, "backups/2026-01-01", f), { readonly: true }); try { return (db.query("SELECT value FROM setting WHERE key = 'x'").get() as any).value; } finally { db.close(); } };
  expect([read("cobalt.db"), read("users/2.db")]).toEqual(["1", "2"]);
  daily(dir, "2026-01-02", 2); daily(dir, "2026-01-03", 2);
  expect(readdirSync(join(dir, "backups")).sort()).toEqual(["2026-01-02", "2026-01-03"]);
  users.store(OWNER).db.close(); users.store(2).db.close(); users.db.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch {} // Windows can hold on to a file for a moment
});
