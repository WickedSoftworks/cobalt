import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { HourReport, SharedLink } from "../shared.ts";
import { Store } from "./store.ts";

/** The person whose PC this is. Their row always exists; signing in from this PC claims it. */
export const OWNER = 1;
export interface Profile { provider: "discord"; subject: string; name: string; avatar: string | null }
export interface User { id: number; name: string; avatar: string | null; provider: string | null }
export interface Device { id: number; name: string; created: number; seen: number | null }

const now = () => Date.now() / 1000;
const LOGIN_DAYS = 30, CODE_MINUTES = 10;
/** Only hashes are stored, so a copy of the database can't be used to sign in. */
export const hash = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");
export const secret = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");

const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 of them, without I, O, 0 and 1
const newCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => LETTERS[b % 32]).join("").replace(/^(.{4})/, "$1-");
const tidyCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Who may use Cobalt, and where each person's data is. Everybody has a database file of
 * their own, so no query can ever return somebody else's rows.
 */
export class Users {
  db: Database;
  private open = new Map<number, Store>();
  private codes = new Map<string, { user: number; until: number }>();

  constructor(private dir: string) {
    mkdirSync(join(dir, "users"), { recursive: true });
    this.db = new Database(join(dir, "users.db"), { create: true, strict: true });
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS user (id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT, subject TEXT, name TEXT NOT NULL, avatar TEXT, created REAL NOT NULL, UNIQUE (provider, subject));
      CREATE TABLE IF NOT EXISTS login (hash TEXT PRIMARY KEY, user INTEGER NOT NULL, until REAL NOT NULL);
      CREATE TABLE IF NOT EXISTS device (id INTEGER PRIMARY KEY, user INTEGER NOT NULL, name TEXT NOT NULL, hash TEXT UNIQUE NOT NULL, created REAL NOT NULL, seen REAL);
      CREATE TABLE IF NOT EXISTS share (id TEXT PRIMARY KEY, user INTEGER NOT NULL, hour INTEGER NOT NULL, label TEXT NOT NULL, created REAL NOT NULL, gain INTEGER NOT NULL, data BLOB NOT NULL);
    `);
    this.db.query("INSERT OR IGNORE INTO user (id, name, created) VALUES (?, 'Owner', ?)").run(OWNER, now());
    this.db.query("DELETE FROM login WHERE until < ?").run(now());
  }

  user(id: number): User | null {
    return this.db.query("SELECT id, name, avatar, provider FROM user WHERE id = ?").get(id) as User | null;
  }

  store(user: number): Store {
    let s = this.open.get(user);
    if (!s) {
      s = new Store(user === OWNER ? join(this.dir, "cobalt.db") : join(this.dir, "users", `${user}.db`));
    } else this.open.delete(user); // put back at the end, so the front is the least recently used
    this.open.set(user, s);
    if (this.open.size > 50) for (const [id, old] of this.open) if (id !== OWNER && id !== user) { old.db.close(); this.open.delete(id); break; }
    return s;
  }

  /** Returns the user, or why they can't come in. */
  signIn(p: Profile, fromThisPc: boolean, signupsOpen: boolean): number | "owner-first" | "closed" {
    const known = this.db.query("SELECT id FROM user WHERE provider = ? AND subject = ?").get(p.provider, p.subject) as { id: number } | null;
    if (known) {
      this.db.query("UPDATE user SET name = ?, avatar = ? WHERE id = ?").run(p.name, p.avatar, known.id);
      return known.id;
    }
    if (!this.user(OWNER)!.provider) {
      if (!fromThisPc) return "owner-first";
      this.db.query("UPDATE user SET provider = ?, subject = ?, name = ?, avatar = ? WHERE id = ?").run(p.provider, p.subject, p.name, p.avatar, OWNER);
      return OWNER;
    }
    if (!signupsOpen) return "closed";
    return Number(this.db.query("INSERT INTO user (provider, subject, name, avatar, created) VALUES (?, ?, ?, ?, ?)").run(p.provider, p.subject, p.name, p.avatar, now()).lastInsertRowid);
  }

  startLogin(user: number): { token: string; seconds: number } {
    const token = secret(), seconds = LOGIN_DAYS * 86400;
    this.db.query("INSERT INTO login VALUES (?, ?, ?)").run(hash(token), user, now() + seconds);
    return { token, seconds };
  }
  byLogin(token: string | null | undefined): number | null {
    if (!token) return null;
    return (this.db.query("SELECT user FROM login WHERE hash = ? AND until > ?").get(hash(token), now()) as { user: number } | null)?.user ?? null;
  }
  endLogin(token: string) { this.db.query("DELETE FROM login WHERE hash = ?").run(hash(token)); }

  /** A short code to type into Cobalt Link. It works once, for ten minutes, and a new one replaces it. */
  code(user: number): { code: string; until: number } {
    for (const [k, c] of this.codes) if (c.user === user || c.until < now()) this.codes.delete(k);
    const code = newCode(), until = now() + CODE_MINUTES * 60;
    this.codes.set(hash(tidyCode(code)), { user, until });
    return { code, until };
  }
  pair(code: string, name: string): { token: string; user: number } | null {
    const key = hash(tidyCode(code)), c = this.codes.get(key);
    if (!c || c.until < now()) return null;
    this.codes.delete(key);
    const token = secret();
    this.db.query("INSERT INTO device (user, name, hash, created, seen) VALUES (?, ?, ?, ?, ?)").run(c.user, name, hash(token), now(), now());
    return { token, user: c.user };
  }
  devices(user: number): Device[] {
    return this.db.query("SELECT id, name, created, seen FROM device WHERE user = ? ORDER BY id").all(user) as Device[];
  }
  byDevice(token: string): number | null {
    const d = this.db.query("SELECT id, user, seen FROM device WHERE hash = ?").get(hash(token)) as { id: number; user: number; seen: number | null } | null;
    if (!d) return null;
    if (now() - (d.seen ?? 0) > 30) this.db.query("UPDATE device SET seen = ? WHERE id = ?").run(now(), d.id);
    return d.user;
  }
  /** Keep a copy of one hour that anyone with the link can open. It never changes, so it shows nothing recorded later. */
  share(user: number, hour: HourReport, label: string): string {
    const known = this.db.query("SELECT id FROM share WHERE user = ? AND hour = ? AND label = ?").get(user, hour.t, label) as { id: string } | null;
    if (known) return known.id;
    const id = secret().slice(0, 22);
    this.db.query("INSERT INTO share VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, user, hour.t, label, now(), hour.gain, Bun.gzipSync(Buffer.from(JSON.stringify(hour))));
    return id;
  }
  shares(user: number): Omit<SharedLink, "url">[] {
    return this.db.query("SELECT id, hour, label, created, gain FROM share WHERE user = ? ORDER BY created DESC").all(user) as Omit<SharedLink, "url">[];
  }
  shared(id: string): string | null {
    const r = this.db.query("SELECT data FROM share WHERE id = ?").get(id) as { data: Uint8Array<ArrayBuffer> } | null;
    return r && new TextDecoder().decode(Bun.gunzipSync(r.data));
  }
  unshare(user: number, id: string): boolean { return this.db.query("DELETE FROM share WHERE id = ? AND user = ?").run(id, user).changes > 0; }
  endDevice(token: string) { this.db.query("DELETE FROM device WHERE hash = ?").run(hash(token)); }
  unlink(user: number, device: number): boolean {
    return this.db.query("DELETE FROM device WHERE id = ? AND user = ?").run(device, user).changes > 0;
  }
}

/** Allows `max` tries per minute for each key. */
export class Limit {
  private seen = new Map<string, { n: number; until: number }>();
  constructor(private max: number) {}
  ok(key: string): boolean {
    const t = now();
    if (this.seen.size > 5000) for (const [k, v] of this.seen) if (v.until < t) this.seen.delete(k);
    const s = this.seen.get(key);
    if (!s || s.until < t) { this.seen.set(key, { n: 1, until: t + 60 }); return true; }
    return ++s.n <= this.max;
  }
}
