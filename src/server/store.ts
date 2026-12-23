import { Database } from "bun:sqlite";
import type { Op, EngineState } from "../parser/engine.ts";

const TIMED = ["honey", "event", "pulse", "stack", "haste", "activity", "session", "planter"] as const;

export class Store {
  db: Database;
  constructor(path: string) {
    this.db = new Database(path, { create: true, strict: true });
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS source (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, offset INTEGER NOT NULL DEFAULT 0, tail BLOB, state TEXT);
      CREATE TABLE IF NOT EXISTS session (id INTEGER PRIMARY KEY, source INTEGER NOT NULL, t REAL NOT NULL, t1 REAL NOT NULL, open INTEGER NOT NULL DEFAULT 1, initial INTEGER, first INTEGER, partial INTEGER NOT NULL, account INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS account (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      INSERT INTO account (name) SELECT 'Main account' WHERE NOT EXISTS (SELECT 1 FROM account);
      CREATE TABLE IF NOT EXISTS stack (source INTEGER NOT NULL, session INTEGER, t REAL NOT NULL, name TEXT NOT NULL, v INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS honey (source INTEGER NOT NULL, session INTEGER NOT NULL, t REAL NOT NULL, v INTEGER NOT NULL, gain INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY, source INTEGER NOT NULL, session INTEGER, t REAL NOT NULL, t1 REAL NOT NULL, open INTEGER NOT NULL DEFAULT 1, kind TEXT NOT NULL, detail TEXT);
      CREATE TABLE IF NOT EXISTS event (id INTEGER PRIMARY KEY, source INTEGER NOT NULL, session INTEGER, t REAL NOT NULL, level TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, detail TEXT);
      CREATE TABLE IF NOT EXISTS pulse (source INTEGER NOT NULL, session INTEGER, t REAL NOT NULL, t1 REAL NOT NULL, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS haste (source INTEGER NOT NULL, session INTEGER, t REAL NOT NULL, stacks INTEGER NOT NULL, bear TEXT);
      CREATE TABLE IF NOT EXISTS planter (id INTEGER PRIMARY KEY, source INTEGER NOT NULL, t REAL NOT NULL, action TEXT NOT NULL, planter TEXT NOT NULL, field TEXT, growth INTEGER, session INTEGER);
      CREATE INDEX IF NOT EXISTS honey_s ON honey(session, t);
      CREATE INDEX IF NOT EXISTS activity_s ON activity(session, t);
      CREATE INDEX IF NOT EXISTS event_s ON event(session, t);
      CREATE INDEX IF NOT EXISTS pulse_s ON pulse(session, t);
      CREATE INDEX IF NOT EXISTS haste_s ON haste(session, t);
      CREATE INDEX IF NOT EXISTS stack_s ON stack(session, t);
    `);
    // Databases from before accounts existed.
    const has = (table: string, col: string) => (this.db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === col);
    if (!has("session", "account")) this.db.exec("ALTER TABLE session ADD COLUMN account INTEGER NOT NULL DEFAULT 1");
    if (!has("planter", "session")) this.db.exec("ALTER TABLE planter ADD COLUMN session INTEGER");
  }

  setting(key: string): string | null {
    return (this.db.query("SELECT value FROM setting WHERE key = ?").get(key) as { value: string } | null)?.value ?? null;
  }
  setSetting(key: string, value: string) {
    this.db.query("INSERT INTO setting VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  source(name: string) {
    this.db.query("INSERT OR IGNORE INTO source (name) VALUES (?)").run(name);
    const r = this.db.query("SELECT id, offset, tail, state FROM source WHERE name = ?").get(name) as
      { id: number; offset: number; tail: Uint8Array | null; state: string | null };
    return { ...r, state: r.state ? (JSON.parse(r.state) as EngineState) : null };
  }

  /** Apply parser output and the new file position together, so a crash never leaves half a batch. */
  apply(source: number, ops: Op[], offset: number, tail: Uint8Array, state: EngineState) {
    const db = this.db;
    const q = {
      sessionStart: db.query(`INSERT INTO session (source, t, t1, initial, partial, account) VALUES (?1, ?2, ?3, ?4, ?5, COALESCE(
        (SELECT account FROM session WHERE source = ?1 ORDER BY id DESC LIMIT 1), (SELECT account FROM session ORDER BY id DESC LIMIT 1), (SELECT MIN(id) FROM account)))`),
      honey: db.query("INSERT INTO honey VALUES (?, ?, ?, ?, ?)"),
      first: db.query("UPDATE session SET first = COALESCE(first, ?), t1 = MAX(t1, ?) WHERE id = ?"),
      act: db.query("INSERT INTO activity (source, session, t, t1, kind, detail) VALUES (?, ?, ?, ?, ?, ?)"),
      closeAct: db.query("UPDATE activity SET t1 = ?, open = 0 WHERE source = ? AND open = 1"),
      closeSession: db.query("UPDATE session SET t1 = ?, open = 0 WHERE source = ? AND open = 1"),
      event: db.query("INSERT INTO event (source, session, t, level, kind, title, detail) VALUES (?, ?, ?, ?, ?, ?, ?)"),
      pulse: db.query("INSERT INTO pulse VALUES (?, ?, ?, ?, ?)"),
      haste: db.query("INSERT INTO haste VALUES (?, ?, ?, ?, ?)"),
      stack: db.query("INSERT INTO stack VALUES (?, ?, ?, ?, ?)"),
      planter: db.query("INSERT INTO planter (source, t, action, planter, field, growth, session) VALUES (?, ?, ?, ?, ?, ?, ?)"),
      aliveA: db.query("UPDATE activity SET t1 = ? WHERE source = ? AND open = 1"),
      aliveS: db.query("UPDATE session SET t1 = ? WHERE source = ? AND open = 1"),
      initial: db.query("UPDATE session SET initial = ? WHERE source = ? AND open = 1"),
    };
    const open = db.query("SELECT id FROM session WHERE source = ? AND open = 1 ORDER BY id DESC");
    let sid = (open.get(source) as { id: number } | null)?.id ?? null;

    db.transaction(() => {
      for (const o of ops) switch (o.op) {
        case "shift":
          for (const t of TIMED) {
            db.query(`UPDATE ${t} SET t = t + ?1 WHERE source = ?2`).run(o.by, source);
            if (t === "pulse" || t === "activity" || t === "session") db.query(`UPDATE ${t} SET t1 = t1 + ?1 WHERE source = ?2`).run(o.by, source);
          }
          break;
        case "session-start":
          q.closeAct.run(o.t, source);
          q.closeSession.run(o.t, source);
          sid = Number(q.sessionStart.run(source, o.t, o.t, o.initial, o.partial ? 1 : 0).lastInsertRowid);
          break;
        case "session-initial": q.initial.run(o.initial, source); break;
        case "session-end": q.closeSession.run(o.t, source); sid = null; break;
        case "honey":
          if (sid === null) break;
          q.honey.run(source, sid, o.t, o.v, o.gain); q.first.run(o.v, o.t, sid);
          break;
        case "activity": q.closeAct.run(o.t, source); q.act.run(source, sid, o.t, o.t, o.kind, o.detail); break;
        case "activity-end": q.closeAct.run(o.t, source); break;
        case "event": q.event.run(source, sid, o.t, o.level, o.kind, o.title, o.detail); break;
        case "pulse": q.pulse.run(source, sid, o.t, o.until, o.name); break;
        case "stack": q.stack.run(source, sid, o.t, o.name, o.v); break;
        case "haste": q.haste.run(source, sid, o.t, o.stacks, o.bear); break;
        case "planted": q.planter.run(source, o.t, "planted", o.planter, o.field, null, sid); break;
        case "harvested": q.planter.run(source, o.t, "harvested", o.planter, o.field, o.growth, sid); break;
        case "alive": q.aliveA.run(o.t, source); q.aliveS.run(o.t, source); break;
      }
      db.query("UPDATE source SET offset = ?, tail = ?, state = ? WHERE id = ?").run(offset, tail, JSON.stringify(state), source);
    })();
  }
}
