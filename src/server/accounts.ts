import type { Store } from "./store.ts";

/** Each edit returns null, or a sentence saying why it was refused. */
type Result = string | null;

export const list = (store: Store) => store.db.query("SELECT id, name FROM account ORDER BY id").all() as { id: number; name: string }[];

function checkName(store: Store, name: unknown, except = 0): { name: string } | { problem: string } {
  const n = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
  if (!n) return { problem: "Enter a name" };
  if (n.length > 40) return { problem: "Keep the name under 40 characters" };
  if (list(store).some((a) => a.id !== except && a.name.toLowerCase() === n.toLowerCase())) return { problem: `There is already an account called ${n}` };
  return { name: n };
}

export function create(store: Store, name: unknown): Result {
  const c = checkName(store, name);
  if ("problem" in c) return c.problem;
  store.db.query("INSERT INTO account (name) VALUES (?)").run(c.name);
  return null;
}

export function rename(store: Store, id: number, name: unknown): Result {
  const c = checkName(store, name, id);
  if ("problem" in c) return c.problem;
  return store.db.query("UPDATE account SET name = ? WHERE id = ?").run(c.name, id).changes ? null : "That account no longer exists";
}

/** Only empty accounts can go, so no history is ever lost this way. */
export function remove(store: Store, id: number): Result {
  if (list(store).length < 2) return "Cobalt needs at least one account";
  if (store.db.query("SELECT 1 FROM session WHERE account = ?").get(id)) return "Move its sessions to another account first";
  return store.db.query("DELETE FROM account WHERE id = ?").run(id).changes ? null : "That account no longer exists";
}

export function move(store: Store, session: number, account: number): Result {
  if (!list(store).some((a) => a.id === account)) return "That account no longer exists";
  return store.db.query("UPDATE session SET account = ? WHERE id = ?").run(account, session).changes ? null : "That session no longer exists";
}
