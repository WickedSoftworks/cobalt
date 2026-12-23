import { mkdirSync } from "node:fs";
import { join } from "node:path";
import page from "../web/index.html";
import { findResume, ingestBuffer, ingestFile, sourceName, Watcher } from "./ingest.ts";
import * as accounts from "./accounts.ts";
import { allowed } from "./access.ts";
import { overview, sessions } from "./queries.ts";
import { graphs, totals } from "./reports.ts";
import { Store } from "./store.ts";
import type { Status } from "../shared.ts";

const port = Number(process.env.COBALT_PORT ?? 4747);
const dataDir = process.env.COBALT_DATA ?? join(import.meta.dir, "../../data");
mkdirSync(dataDir, { recursive: true });
const store = new Store(join(dataDir, "cobalt.db"));

const listeners = new Set<ReadableStreamDefaultController<string>>();
const broadcast = () => { for (const c of listeners) try { c.enqueue("data: update\n\n"); } catch { listeners.delete(c); } };
const watcher = new Watcher(store, broadcast);

const body = async (req: Request) => ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
const accountOf = (req: Request) => Number(new URL(req.url).searchParams.get("account")) || null;
/** Answer an edit: a string says why it was refused. */
const changed = (problem: string | null) => { if (problem) return fail(problem); broadcast(); return Response.json({ ok: true }); };
const fail = (message: string, status = 400) => Response.json({ message }, { status });

/** One listener for this PC, one that only Tailscale forwards to. Same pages, fewer rights. */
function listen(via: "local" | "tailnet", port: number) {
  const guard = <R extends Request>(fn: (req: R) => Response | Promise<Response>, localOnly = false) => (req: R) => {
    if (!allowed(req.headers, via)) return new Response("Forbidden", { status: 403 });
    if (localOnly && via !== "local") return fail("Change the log folder on the PC that runs Cobalt", 403);
    return fn(req);
  };
  return Bun.serve({
    hostname: "127.0.0.1",
    port,
    development: process.env.NODE_ENV !== "production",
    routes: {
      "/": page, "/analytics": page, "/graphs": page, "/sessions": page, "/accounts": page,
      "/api/status": { GET: guard(() => Response.json({ watch: watcher.status, accounts: accounts.list(store), sessions: sessions(store) } satisfies Status)) },
      "/api/sessions/:id": {
        GET: guard((req: Bun.BunRequest<"/api/sessions/:id">) => {
          const o = overview(store, Number(req.params.id));
          return o ? Response.json(o) : fail("That session no longer exists", 404);
        }),
        PATCH: guard(async (req: Bun.BunRequest<"/api/sessions/:id">) => {
          const { account } = (await body(req)) as { account?: unknown };
          return changed(accounts.move(store, Number(req.params.id), Number(account)));
        }),
      },
      "/api/totals": { GET: guard((req) => Response.json(totals(store, accountOf(req)))) },
      "/api/graphs": {
        GET: guard((req) => {
          const q = new URL(req.url).searchParams;
          const num = (k: string) => (q.get(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : null);
          return Response.json(graphs(store, accountOf(req), num("hour"), num("from")));
        }),
      },
      "/api/accounts": { POST: guard(async (req) => changed(accounts.create(store, (await body(req)).name))) },
      "/api/accounts/:id": {
        PATCH: guard(async (req: Bun.BunRequest<"/api/accounts/:id">) => changed(accounts.rename(store, Number(req.params.id), (await body(req)).name))),
        DELETE: guard((req: Bun.BunRequest<"/api/accounts/:id">) => changed(accounts.remove(store, Number(req.params.id)))),
      },
      "/api/watch": {
        POST: guard(async (req) => {
          const { path } = await body(req);
          if (typeof path !== "string" || !path.trim()) return fail("Enter the folder the macro saves its logs in");
          await watcher.setPath(path.trim().replace(/^"|"$/g, ""));
          return Response.json(watcher.status);
        }, true),
      },
      "/api/import": {
        POST: guard(async (req) => {
          const name = sourceName(new URL(req.url).searchParams.get("name") ?? "");
          if (!/\.(log|txt)$/i.test(name)) return fail("That isn't a .log file");
          const buf = Buffer.from(await req.arrayBuffer());
          const { tail } = store.source(name);
          const at = tail?.length ? findResume(buf, tail) ?? 0 : 0;
          const lines = ingestBuffer(store, name, buf.subarray(at), at, Date.now());
          broadcast();
          return Response.json({ lines });
        }),
      },
      "/api/stream": {
        GET: guard((req) => {
          let ctl: ReadableStreamDefaultController<string>;
          let beat: Timer;
          const stop = () => { clearInterval(beat); listeners.delete(ctl); };
          req.signal.addEventListener("abort", stop);
          return new Response(new ReadableStream<string>({
            start(c) { ctl = c; listeners.add(c); c.enqueue(": hi\n\n"); beat = setInterval(() => { try { c.enqueue(": beat\n\n"); } catch { stop(); } }, 5000); },
            cancel: stop,
          }), { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
        }),
      },
    },
    fetch: () => new Response("Not found", { status: 404 }),
  });
}

for (const file of process.argv.slice(2)) console.log(`Read ${await ingestFile(store, file)} lines from ${sourceName(file)}`);
const server = listen("local", port);
listen("tailnet", port + 1);
watcher.start();
console.log(`Cobalt is running at http://localhost:${server.port}`);
