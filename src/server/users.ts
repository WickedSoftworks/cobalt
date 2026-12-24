import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Access, HourReport, SharedLink } from "../shared.ts";
import { Store } from "./store.ts";

/** The person whose PC this is. Their row always exists; signing in from this PC claims it. */
export const OWNER = 1;
export interface Profile { provider: "discord"; subject: string; /** The unique one, which people can change. */ username: string; name: string; avatar: string | null }
export interface User { id: number; name: string; avatar: string | null; provider: string | null }
export interface Device { id: number; name: string; created: number; seen: number | null }

const now = () => Date.now() / 1000;
const LOGIN_DAYS = 30, CODE_MINUTES = 10, INVITE_DAYS = 7;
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
      CREATE TABLE IF NOT EXISTS invite (id INTEGER PRIMARY KEY AUTOINCREMENT, hash TEXT UNIQUE NOT NULL, created REAL NOT NULL, until REAL NOT NULL);
      CREATE TABLE IF NOT EXISTS allow (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, subject TEXT UNIQUE, created REAL NOT NULL);
    `);
    const add = (table: string, column: string, type: string) => {
      if (!(this.db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    };
    add("user", "blocked", "INTEGER NOT NULL DEFAULT 0");
    for (const [c, type] of [["browser", "TEXT"], ["created", "REAL"], ["seen", "REAL"]] as const) add("login", c, type);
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

  /** Discord usernames that may use the public address. */
  allowed(): NonNullable<Access["allowed"]> {
    return (this.db.query("SELECT id, name, subject IS NOT NULL AS joined FROM allow ORDER BY name").all() as { id: number; name: string; joined: number }[]).map((r) => ({ ...r, joined: !!r.joined }));
  }
  /** Returns why the name can't be added, or null. */
  allow(name: unknown): string | null {
    const n = typeof name === "string" ? name.trim().replace(/^@/, "").toLowerCase() : "";
    if (!/^[a-z0-9_.]{2,32}$/.test(n)) return "That isn't a Discord username. It has only letters, numbers, _ and . in it, and isn't the display name.";
    if (this.allowed().length >= 1000) return "The list is full";
    return this.db.query("INSERT OR IGNORE INTO allow (name, created) VALUES (?, ?)").run(n, now()).changes ? null : `${n} is already on the list`;
  }
  /** Returns the user this shuts out of the public address, 0 if they never signed in, or null if it wasn't listed. */
  disallow(id: number): number | null {
    const r = this.db.query("DELETE FROM allow WHERE id = ? RETURNING subject").get(id) as { subject: string | null } | null;
    return r && ((this.db.query("SELECT id FROM user WHERE subject = ?").get(r.subject) as { id: number } | null)?.id ?? 0);
  }
  /** May this person use the public address? */
  listed(user: number): boolean {
    return user === OWNER || !!this.db.query("SELECT 1 FROM allow a JOIN user u ON u.subject = a.subject WHERE u.id = ?").get(user);
  }
  /**
   * The same, for someone signing in. Usernames can be given up and taken by somebody else, so the
   * first sign-in ties the name to that Discord ID, and only the ID counts from then on.
   */
  private admit(p: Profile): boolean {
    if (this.db.query("SELECT 1 FROM user WHERE id = ? AND subject = ?").get(OWNER, p.subject)) return true;
    if (this.db.query("SELECT 1 FROM allow WHERE subject = ?").get(p.subject)) {
      this.db.query("UPDATE OR IGNORE allow SET name = ? WHERE subject = ?").run(p.username, p.subject);
      return true;
    }
    return this.db.query("UPDATE allow SET subject = ? WHERE name = ? AND subject IS NULL").run(p.subject, p.username).changes > 0;
  }

  /** Returns the user, or why they can't come in. With `useList`, being on the list decides it, and no invite is needed. */
  signIn(p: Profile, fromThisPc: boolean, signupsOpen: boolean, invite: string | null = null, useList = false): number | "owner-first" | "closed" | "invite" | "blocked" | "not-listed" {
    const known = this.db.query("SELECT id, blocked FROM user WHERE provider = ? AND subject = ?").get(p.provider, p.subject) as { id: number; blocked: number } | null;
    if (known) {
      if (known.blocked) return "blocked";
      if (useList && !this.admit(p)) return "not-listed";
      this.db.query("UPDATE user SET name = ?, avatar = ? WHERE id = ?").run(p.name, p.avatar, known.id);
      return known.id;
    }
    if (!this.user(OWNER)!.provider) {
      if (!fromThisPc) return "owner-first";
      this.db.query("UPDATE user SET provider = ?, subject = ?, name = ?, avatar = ? WHERE id = ?").run(p.provider, p.subject, p.name, p.avatar, OWNER);
      return OWNER;
    }
    if (useList && !this.admit(p)) return "not-listed";
    // Taking the invite and adding the person happen together, so one invite can't let two people in.
    return this.db.transaction(() => {
      if (!signupsOpen && !useList) {
        if (!invite) return "closed";
        if (!this.db.query("DELETE FROM invite WHERE hash = ? AND until > ?").run(hash(invite), now()).changes) return "invite";
      }
      return Number(this.db.query("INSERT INTO user (provider, subject, name, avatar, created) VALUES (?, ?, ?, ?, ?)").run(p.provider, p.subject, p.name, p.avatar, now()).lastInsertRowid);
    }).immediate();
  }

  startLogin(user: number, browser: string): { token: string; seconds: number } {
    const token = secret(), seconds = LOGIN_DAYS * 86400;
    this.db.query("INSERT INTO login (hash, user, until, browser, created, seen) VALUES (?, ?, ?, ?, ?, ?)").run(hash(token), user, now() + seconds, browser, now(), now());
    return { token, seconds };
  }
  byLogin(token: string | null | undefined): number | null {
    if (!token) return null;
    const l = this.db.query("SELECT l.user, l.seen FROM login l JOIN user u ON u.id = l.user WHERE l.hash = ? AND l.until > ? AND u.blocked = 0").get(hash(token), now()) as { user: number; seen: number | null } | null;
    if (!l) return null;
    if (now() - (l.seen ?? 0) > 60) this.db.query("UPDATE login SET seen = ? WHERE hash = ?").run(now(), hash(token));
    return l.user;
  }
  /** Every browser this person is signed in on, the one asking first. */
  browsers(user: number, token: string | null): Access["browsers"] {
    const rows = this.db.query("SELECT rowid AS id, hash, browser, created, seen FROM login WHERE user = ? AND until > ? ORDER BY seen DESC").all(user, now()) as { id: number; hash: string; browser: string | null; created: number | null; seen: number | null }[];
    const mine = token && hash(token);
    return rows.map((r) => ({ id: r.id, name: r.browser ?? "Unknown browser", created: r.created, seen: r.seen, current: r.hash === mine })).sort((a, b) => Number(b.current) - Number(a.current));
  }
  endBrowser(user: number, id: number): boolean { return this.db.query("DELETE FROM login WHERE rowid = ? AND user = ?").run(id, user).changes > 0; }
  /** Sign this person out everywhere but here. */
  endOthers(user: number, token: string) { this.db.query("DELETE FROM login WHERE user = ? AND hash <> ?").run(user, hash(token)); }

  /** Everyone but the owner. Only what is needed to manage them, never their stats. */
  people(): NonNullable<Access["people"]> {
    const rows = this.db.query(`SELECT id, name, avatar, created AS joined, blocked, (SELECT COUNT(*) FROM device WHERE user = u.id) AS pcs,
      (SELECT MAX(seen) FROM (SELECT seen FROM login WHERE user = u.id UNION ALL SELECT seen FROM device WHERE user = u.id)) AS seen FROM user u WHERE id <> ? ORDER BY id`).all(OWNER) as (Omit<NonNullable<Access["people"]>[number], "blocked"> & { blocked: number })[];
    return rows.map((r) => ({ ...r, blocked: !!r.blocked }));
  }
  /** Shut someone out at once: their browsers, their PCs and their shared links. Their stats stay in case they come back. */
  block(id: number, blocked: boolean): boolean {
    if (id === OWNER) return false;
    return this.db.transaction(() => {
      if (!this.db.query("UPDATE user SET blocked = ? WHERE id = ?").run(blocked ? 1 : 0, id).changes) return false;
      if (blocked) {
        this.db.query("DELETE FROM login WHERE user = ?").run(id);
        this.db.query("DELETE FROM device WHERE user = ?").run(id);
        for (const [k, c] of this.codes) if (c.user === id) this.codes.delete(k);
      }
      return true;
    })();
  }

  /** Lets one new person join. Works once. */
  invite(): { token: string; until: number } {
    const token = secret(), until = now() + INVITE_DAYS * 86400;
    this.db.query("INSERT INTO invite (hash, created, until) VALUES (?, ?, ?)").run(hash(token), now(), until);
    return { token, until };
  }
  invites(): NonNullable<Access["invites"]> {
    this.db.query("DELETE FROM invite WHERE until < ?").run(now());
    return this.db.query("SELECT id, created, until FROM invite ORDER BY id DESC").all() as NonNullable<Access["invites"]>;
  }
  endInvite(id: number): boolean { return this.db.query("DELETE FROM invite WHERE id = ?").run(id).changes > 0; }
  endLogin(token: string) { this.db.query("DELETE FROM login WHERE hash = ?").run(hash(token)); }

  /** A short code to type into Cobalt Link. It works once, for ten minutes, and a new one replaces it. */
  code(user: number): { code: string; until: number } {
    for (const [k, c] of this.codes) if (c.user === user || c.until < now()) this.codes.delete(k);
    const code = newCode(), until = now() + CODE_MINUTES * 60;
    this.codes.set(hash(tidyCode(code)), { user, until });
    return { code, until };
  }
  pair(code: string, name: string, may: (user: number) => boolean = () => true): { token: string; user: number } | null {
    const key = hash(tidyCode(code)), c = this.codes.get(key);
    if (!c || c.until < now() || !may(c.user)) return null;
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
  shared(id: string, may: (user: number) => boolean = () => true): string | null {
    const r = this.db.query("SELECT s.data, s.user FROM share s JOIN user u ON u.id = s.user WHERE s.id = ? AND u.blocked = 0").get(id) as { data: Uint8Array<ArrayBuffer>; user: number } | null;
    return r && may(r.user) ? new TextDecoder().decode(Bun.gunzipSync(r.data)) : null;
  }
  unshare(user: number, id: string): boolean { return this.db.query("DELETE FROM share WHERE id = ? AND user = ?").run(id, user).changes > 0; }
  endDevice(token: string) { this.db.query("DELETE FROM device WHERE hash = ?").run(hash(token)); }
  unlink(user: number, device: number): boolean {
    return this.db.query("DELETE FROM device WHERE id = ? AND user = ?").run(device, user).changes > 0;
  }
}

/** "Chrome on Windows", from what the browser says about itself. Only this is stored. */
export function browserName(agent: string | null): string {
  const a = agent ?? "", find = (list: [RegExp, string][]) => list.find(([r]) => r.test(a))?.[1];
  const browser = find([[/Edg/, "Edge"], [/OPR\//, "Opera"], [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS|Chromium/, "Chrome"], [/Safari/, "Safari"]]);
  const system = find([[/Windows/, "Windows"], [/Android/, "Android"], [/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Mac OS/, "Mac"], [/CrOS/, "ChromeOS"], [/Linux/, "Linux"]]);
  return browser && system ? `${browser} on ${system}` : browser ?? system ?? "Unknown browser";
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
