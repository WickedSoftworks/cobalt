import { existsSync, mkdirSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import page from "../web/index.html";
import { cursorOf, ingestBuffer, ingestFile, ingestUpload, publicTail, sourceName, Watcher } from "./ingest.ts";
import * as accounts from "./accounts.ts";
import { allowed, isPublic, type Via } from "./access.ts";
import { Discord } from "./discord.ts";
import { overview, sessions } from "./queries.ts";
import { explore, readEdges, totalsOf } from "./explore.ts";
import { alerts, fleet, live } from "./live.ts";
import { graphs, report, totals } from "./reports.ts";
import { browserName, hash, Limit, OWNER, secret, Users } from "./users.ts";
import type { Access, ExploreAnswer, SharedLink, Status } from "../shared.ts";

const localPort = Number(process.env.COBALT_PORT ?? 4747);
const dataDir = process.env.COBALT_DATA ?? join(import.meta.dir, "../../data");
/** The address other people use, for example https://cobalt.example.com. */
const publicUrl = process.env.COBALT_URL ? new URL(process.env.COBALT_URL) : null;
const signupsOpen = process.env.COBALT_SIGNUPS === "open";
const publicHost = publicUrl?.host ?? null;
/** On the public address only the owner and the Discord usernames they list get in. People who run Cobalt for themselves never see this. */
const useList = (req: Request) => discord !== null && !signupsOpen && isPublic(req.headers, publicHost);
/** May this person's things be used from where this request came from? */
const may = (req: Request) => (user: number) => !useList(req) || users.listed(user);
/** What one person other than the owner may store. A day of play is about 2 MB. */
const QUOTA = Number(process.env.COBALT_USER_MB ?? 500) * 1e6;
const LINK_EXE = join(import.meta.dir, "../../link/dist/cobalt-link.exe");
const discord = Discord.fromEnv();

/** What other devices call this PC. Tailscale's name for it can differ from Windows'. */
let pcName = hostname().toLowerCase();
void (async () => {
  try {
    const p = Bun.spawn(["tailscale", "status", "--json", "--peers=false"], { stdout: "pipe", stderr: "ignore", timeout: 10_000, windowsHide: true });
    const name = (JSON.parse(await new Response(p.stdout).text()) as { Self?: { DNSName?: string } }).Self?.DNSName?.split(".")[0];
    if (name) pcName = name.toLowerCase();
  } catch {} // no Tailscale here
})();

mkdirSync(dataDir, { recursive: true });
const users = new Users(dataDir);

const listeners = new Map<number, Set<ReadableStreamDefaultController<string>>>();
const tell = (user: number) => { for (const c of listeners.get(user) ?? []) try { c.enqueue("data: update\n\n"); } catch { listeners.get(user)?.delete(c); } };
const watcher = new Watcher(users.store(OWNER), () => tell(OWNER));

/** One log reader at a time for each person, so two uploads can't interleave. */
const queues = new Map<number, Promise<unknown>>();
function inTurn<T>(user: number, fn: () => T | Promise<T>): Promise<T> {
  const next = (queues.get(user) ?? Promise.resolve()).then(fn, fn);
  const settled = next.catch(() => {}).then(() => { if (queues.get(user) === settled) queues.delete(user); });
  queues.set(user, settled);
  return next;
}
const full = (user: number) => {
  if (user === OWNER) return false;
  const { n } = users.store(user).db.query("SELECT page_count * page_size AS n FROM pragma_page_count(), pragma_page_size()").get() as { n: number };
  return n > QUOTA;
};
const FULL = "Your storage on this Cobalt is full";

const limits = { signIn: new Limit(20), pair: new Limit(10), pairAll: new Limit(300), upload: new Limit(10), link: new Limit(240), shared: new Limit(120) };
/** The visitor's address, for limits. A proxy adds the one it saw at the end; anything before that is the visitor's own claim. */
const from = (req: Request) => req.headers.get("x-forwarded-for")?.split(",").at(-1)!.trim() ?? "direct";

const body = async (req: Request) => ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
const accountOf = (req: Request) => Number(new URL(req.url).searchParams.get("account")) || null;
const fail = (message: string, status = 400) => Response.json({ message }, { status });
const cookie = (req: Request, name: string) => new Bun.CookieMap(req.headers.get("cookie") ?? "").get(name);

/** One listener for this PC, and one for everything forwarded from elsewhere. Same pages, fewer rights. */
function listen(via: Via, port: number) {
  const open = (req: Request) => allowed(req.headers, via, publicHost)
    // Without sign-in, whoever reaches Cobalt sees everything. So never answer the public internet then.
    && (discord !== null || !isPublic(req.headers, publicHost));
  const own = (req: Request) => via === "local" && !req.headers.has("x-forwarded-for");
  const origin = (req: Request) => {
    const host = req.headers.get("host")!;
    if (publicUrl && host.toLowerCase() === publicHost) return publicUrl.origin;
    return `${req.headers.get("x-forwarded-proto") === "https" ? "https" : "http"}://${host}`;
  };
  const cookieFor = (req: Request, name: string, value: string, seconds: number) =>
    `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${origin(req).startsWith("https:") ? "; Secure" : ""}`;

  /** Pages and sign-in: only checks that the request comes from somewhere Cobalt is meant to be used. */
  const guard = <R extends Request>(fn: (req: R) => Response | Promise<Response>) => (req: R) => open(req) ? fn(req) : new Response("Forbidden", { status: 403 });
  /** Everything with data in it: also works out whose. */
  const mine = <R extends Request>(fn: (req: R, user: number) => Response | Promise<Response>) => guard((req: R) => {
    const user = discord ? users.byLogin(cookie(req, "cobalt")) : OWNER;
    return user === null || !may(req)(user) ? fail("Sign in first", 401) : fn(req, user);
  });
  /** Who else may use this Cobalt is up to its owner. Without sign-in there is nobody to tell apart, so nobody may. */
  const owners = <R extends Request>(fn: (req: R) => Response | Promise<Response>) => mine((req: R, user) => (discord && user === OWNER ? fn(req) : fail("Only this Cobalt's owner can do that", 403)));
  /** Answer an edit: a string says why it was refused. */
  const changed = (user: number, problem: string | null) => { if (problem) return fail(problem); tell(user); return Response.json({ ok: true }); };
  /** Cobalt Link shows the token it was given when it was paired. It can add log lines, take itself off the list, and nothing else. */
  const linked = (fn: (req: Request, user: number) => Response | Promise<Response>) => guard((req: Request) => {
    const token = /^Bearer ([\w-]{20,100})$/.exec(req.headers.get("authorization") ?? "")?.[1];
    const user = token ? users.byDevice(token) : null;
    if (user === null) return new Response("This PC isn't linked any more", { status: 401 });
    if (!may(req)(user)) return new Response("This Cobalt's owner has to put you on its list first", { status: 403 });
    if (!limits.link.ok(hash(token!))) return new Response("Too many requests", { status: 429 });
    return fn(req, user);
  });
  const logName = (req: Request) => { const n = sourceName(new URL(req.url).searchParams.get("log") ?? ""); return /^[\w. -]{1,120}\.log$/i.test(n) ? n : null; };

  /** Other people open these links from elsewhere, so the public address comes first. */
  const outward = (req: Request) => (publicUrl && discord ? publicUrl.origin : origin(req));
  const shareUrl = (req: Request, id: string) => `${outward(req)}/shared/${id}`;
  const back = (req: Request, problem?: string) => new Response(null, { status: 302, headers: { location: origin(req) + (problem ? `/?problem=${problem}` : "/") } });
  const callback = (req: Request) => origin(req) + "/auth/discord/callback";

  return Bun.serve({
    hostname: "127.0.0.1",
    port,
    maxRequestBodySize: 32 << 20, // the macro caps its log at 20 MB
    development: process.env.NODE_ENV !== "production",
    routes: {
      "/": page, "/analytics": page, "/graphs": page, "/sessions": page, "/accounts": page, "/live": page, "/fleet": page, "/explore": page, "/shared": page, "/shared/:id": page, "/access": page,

      "/auth/discord": {
        GET: guard((req) => {
          if (!discord) return back(req);
          if (!limits.signIn.ok(from(req))) return back(req, "busy");
          const state = secret();
          return new Response(null, { status: 302, headers: { location: discord.authorize(callback(req), state), "set-cookie": cookieFor(req, "cobalt_state", state, 600) } });
        }),
      },
      // Opening an invite uses nothing up, so a chat app previewing the link does no harm.
      "/auth/join/:invite": {
        GET: guard((req: Bun.BunRequest<"/auth/join/:invite">) => {
          if (!discord || !/^[\w-]{43}$/.test(req.params.invite)) return back(req, "invite");
          return new Response(null, { status: 302, headers: { location: origin(req) + "/auth/discord", "set-cookie": cookieFor(req, "cobalt_invite", req.params.invite, 900), "referrer-policy": "no-referrer" } });
        }),
      },
      "/auth/discord/callback": {
        GET: guard(async (req) => {
          if (!discord) return back(req);
          const q = new URL(req.url).searchParams, state = cookie(req, "cobalt_state"), code = q.get("code");
          if (q.get("error")) return back(req, "cancelled");
          if (!state || state !== q.get("state") || !code) return back(req, "expired");
          if (!limits.signIn.ok(from(req))) return back(req, "busy");
          let who;
          try { who = users.signIn(await discord.profile(code, callback(req)), own(req), signupsOpen, cookie(req, "cobalt_invite"), useList(req)); }
          catch (e) { console.error("Sign-in failed:", (e as Error).message); return back(req, "discord"); }
          if (typeof who === "string") return back(req, who);
          const { token, seconds } = users.startLogin(who, browserName(req.headers.get("user-agent"))), r = back(req);
          r.headers.append("set-cookie", cookieFor(req, "cobalt", token, seconds));
          for (const done of ["cobalt_state", "cobalt_invite"]) r.headers.append("set-cookie", cookieFor(req, done, "", 0));
          return r;
        }),
      },
      "/auth/sign-out": {
        POST: mine((req, user) => {
          const token = cookie(req, "cobalt");
          if (token) users.endLogin(token);
          tell(user);
          return Response.json({ ok: true }, { headers: { "set-cookie": cookieFor(req, "cobalt", "", 0) } });
        }),
      },

      "/api/access": {
        GET: mine((req, user) => {
          const owner = user === OWNER, places = new Set([`http://localhost:${localPort}`, `http://${pcName}:${localPort}`, origin(req), ...(publicUrl ? [publicUrl.origin] : [])]);
          return Response.json({
            logins: discord !== null, open: signupsOpen, callbacks: owner ? [...places].map((p) => p + "/auth/discord/callback") : [],
            browsers: discord ? users.browsers(user, cookie(req, "cobalt")) : [],
            people: discord && owner ? users.people() : null, invites: discord && owner && !useList(req) ? users.invites() : null,
            allowed: discord && owner && publicUrl && !signupsOpen ? users.allowed() : null,
          } satisfies Access);
        }),
      },
      "/api/browsers": {
        DELETE: mine((req, user) => { const token = cookie(req, "cobalt"); if (token) users.endOthers(user, token); return changed(user, null); }),
      },
      "/api/browsers/:id": {
        DELETE: mine((req: Bun.BunRequest<"/api/browsers/:id">, user) => changed(user, users.endBrowser(user, Number(req.params.id)) ? null : "That browser is already signed out")),
      },
      "/api/invites": {
        POST: owners((req) => {
          if (users.invites().length >= 50) return fail("Cancel an invite you no longer need first");
          const { token, until } = users.invite();
          tell(OWNER);
          // The public address goes by its list, so an invite is for the address the owner is using now.
          return Response.json({ url: `${signupsOpen ? outward(req) : origin(req)}/auth/join/${token}`, until });
        }),
      },
      "/api/invites/:id": {
        DELETE: owners((req: Bun.BunRequest<"/api/invites/:id">) => changed(OWNER, users.endInvite(Number(req.params.id)) ? null : "That invite was already used or cancelled")),
      },
      "/api/allowed": {
        POST: owners(async (req) => changed(OWNER, users.allow((await body(req)).name))),
      },
      "/api/allowed/:id": {
        DELETE: owners((req: Bun.BunRequest<"/api/allowed/:id">) => {
          const user = users.disallow(Number(req.params.id));
          if (user) tell(user);
          return changed(OWNER, user === null ? "That name is already off the list" : null);
        }),
      },
      "/api/people/:id": {
        PATCH: owners(async (req: Bun.BunRequest<"/api/people/:id">) => {
          const id = Number(req.params.id), { blocked } = await body(req);
          if (typeof blocked !== "boolean" || !users.block(id, blocked)) return fail("That person can't be changed");
          tell(id);
          return changed(OWNER, null);
        }),
      },

      "/api/status": {
        GET: mine((req, user) => {
          const store = users.store(user), me = users.user(user)!;
          return Response.json({
            me: { name: me.name, avatar: me.avatar, owner: user === OWNER }, logins: discord !== null,
            watch: user === OWNER ? { ...watcher.status, editable: own(req) } : null,
            devices: users.devices(user), download: existsSync(LINK_EXE),
            accounts: accounts.list(store), sessions: sessions(store), alerts: alerts(store),
          } satisfies Status);
        }),
      },
      "/api/sessions/:id": {
        GET: mine((req: Bun.BunRequest<"/api/sessions/:id">, user) => {
          const o = overview(users.store(user), Number(req.params.id));
          return o ? Response.json(o) : fail("That session no longer exists", 404);
        }),
        PATCH: mine(async (req: Bun.BunRequest<"/api/sessions/:id">, user) => {
          const { account } = await body(req);
          return changed(user, accounts.move(users.store(user), Number(req.params.id), Number(account)));
        }),
      },
      "/api/totals": { GET: mine((req, user) => Response.json(totals(users.store(user), accountOf(req)))) },
      "/api/graphs": {
        GET: mine((req, user) => {
          const q = new URL(req.url).searchParams;
          const num = (k: string) => (q.get(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : null);
          return Response.json(graphs(users.store(user), accountOf(req), num("hour"), num("from")));
        }),
      },
      "/api/live": {
        GET: mine((req, user) => { const l = live(users.store(user), accountOf(req)); return l ? Response.json(l) : fail("That account no longer exists", 404); }),
      },
      "/api/fleet": {
        GET: mine((req, user) => {
          const now = Date.now() / 1000, day = Number(new URL(req.url).searchParams.get("day"));
          return Response.json(fleet(users.store(user), day > now - 2 * 86400 && day <= now ? day : now - 86400, now));
        }),
      },
      "/api/explore": {
        GET: mine((req, user) => {
          const edges = readEdges(new URL(req.url).searchParams.get("edges")), store = users.store(user), account = accountOf(req);
          if (!edges) return fail("That range can't be read");
          const from = edges[0]!, length = edges.at(-1)! - from;
          return Response.json({ ...explore(store, account, edges), before: totalsOf(explore(store, account, [Math.max(0, from - length), from])) } satisfies ExploreAnswer);
        }),
      },
      "/api/shares": {
        GET: mine((req, user) => Response.json(users.shares(user).map((s) => ({ ...s, url: shareUrl(req, s.id) })) satisfies SharedLink[])),
        POST: mine(async (req, user) => {
          const b = await body(req), hour = Number(b.hour), account = Number(b.account) || null, store = users.store(user);
          const label = account === null ? "All accounts" : accounts.list(store).find((a) => a.id === account)?.name;
          if (!Number.isInteger(hour) || hour % 3600 !== 0 || !label) return fail("Pick an hour in Graphs first");
          if (hour + 3600 > Date.now() / 1000) return fail("This hour isn't over yet. Share it once it is.");
          if (users.shares(user).length >= 200) return fail("Delete a shared link you no longer need first");
          const r = report(store, account, hour);
          if (!r.segments.length && !r.flow.length) return fail("Nothing was recorded in that hour");
          const id = users.share(user, { ...r, planters: r.planters.map((p) => ({ ...p, account: 0 })) }, label);
          return Response.json({ url: shareUrl(req, id) });
        }),
      },
      "/api/shares/:id": {
        DELETE: mine((req: Bun.BunRequest<"/api/shares/:id">, user) => changed(user, users.unshare(user, req.params.id) ? null : "That link is already deleted")),
      },
      // The only data anyone can see without signing in, and only with the link.
      "/api/shared/:id": {
        GET: guard((req: Bun.BunRequest<"/api/shared/:id">) => {
          if (!limits.shared.ok(from(req))) return fail("Too many tries. Wait a minute.", 429);
          const data = users.shared(req.params.id, may(req));
          return data ? new Response(data, { headers: { "content-type": "application/json", "cache-control": "no-store", "referrer-policy": "no-referrer" } }) : fail("This link was deleted, or never existed", 404);
        }),
      },
      "/api/accounts": {
        POST: mine(async (req, user) => {
          const { name } = await body(req), store = users.store(user);
          return changed(user, accounts.list(store).length >= 100 ? "That's the most accounts Cobalt can hold" : accounts.create(store, name));
        }),
      },
      "/api/accounts/:id": {
        PATCH: mine(async (req: Bun.BunRequest<"/api/accounts/:id">, user) => changed(user, accounts.rename(users.store(user), Number(req.params.id), (await body(req)).name))),
        DELETE: mine((req: Bun.BunRequest<"/api/accounts/:id">, user) => changed(user, accounts.remove(users.store(user), Number(req.params.id)))),
      },
      "/api/watch": {
        POST: mine(async (req, user) => {
          // It reads files from this PC's disk, so nobody else gets to choose where from.
          if (user !== OWNER || !own(req)) return fail("Change the log folder on the PC that runs Cobalt", 403);
          const { path } = await body(req);
          if (typeof path !== "string" || !path.trim()) return fail("Enter the folder the macro saves its logs in");
          await watcher.setPath(path.trim().replace(/^"|"$/g, ""));
          return Response.json(watcher.status);
        }),
      },
      "/api/import": {
        POST: mine(async (req, user) => {
          const name = sourceName(new URL(req.url).searchParams.get("name") ?? "");
          if (!/\.(log|txt)$/i.test(name)) return fail("That isn't a .log file");
          if (user !== OWNER && !limits.upload.ok(String(user))) return fail("Wait a minute before adding more logs", 429);
          if (full(user)) return fail(FULL, 507);
          const buf = Buffer.from(await req.arrayBuffer());
          const lines = await inTurn(user, () => ingestUpload(() => users.store(user), name, buf));
          tell(user);
          return Response.json({ lines });
        }),
      },
      "/api/stream": {
        GET: mine((req, user) => {
          const all = listeners.get(user) ?? listeners.set(user, new Set()).get(user)!;
          if (all.size >= 50) return fail("Too many pages are open", 429);
          let ctl: ReadableStreamDefaultController<string>;
          let beat: Timer;
          const stop = () => { clearInterval(beat); all.delete(ctl); };
          req.signal.addEventListener("abort", stop);
          return new Response(new ReadableStream<string>({
            start(c) { ctl = c; all.add(c); c.enqueue(": hi\n\n"); beat = setInterval(() => { try { c.enqueue(": beat\n\n"); } catch { stop(); } }, 5000); },
            cancel: stop,
          }), { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
        }),
      },

      "/api/link-code": {
        POST: mine((req, user) => {
          if (users.devices(user).length >= 20) return fail("Unlink a PC you no longer use first");
          const { code, until } = users.code(user);
          return Response.json({ code: `${origin(req)}/#${code}`, until });
        }),
      },
      "/api/devices/:id": {
        DELETE: mine((req: Bun.BunRequest<"/api/devices/:id">, user) => changed(user, users.unlink(user, Number(req.params.id)) ? null : "That PC is already unlinked")),
      },
      "/download/cobalt-link.exe": {
        GET: guard(() => existsSync(LINK_EXE) ? new Response(Bun.file(LINK_EXE), { headers: { "content-disposition": "attachment; filename=cobalt-link.exe", "cache-control": "no-cache" } })
          : new Response("Cobalt Link hasn't been built on this server yet", { status: 404 })),
      },

      // Cobalt Link's side. Plain text and headers, so the program needs no JSON.
      "/link/pair": {
        POST: guard(async (req) => {
          if (!limits.pair.ok(from(req)) || !limits.pairAll.ok("all")) return new Response("Too many tries. Wait a minute.", { status: 429 });
          const [code = "", name = ""] = (await req.text()).slice(0, 300).split("\n");
          const got = users.pair(code, name.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, 40) || "Macro PC", may(req));
          if (!got) return new Response("That code has expired or was already used. Get a new one from Cobalt.", { status: 404 });
          tell(got.user);
          return new Response(`${got.token}\n${users.user(got.user)!.name}\n`);
        }),
      },
      "/link/hello": { POST: linked(() => new Response(null, { status: 204 })) },
      "/link/bye": {
        POST: linked((req, user) => { users.endDevice(/\S+$/.exec(req.headers.get("authorization")!)![0]); tell(user); return new Response(null, { status: 204 }); }),
      },
      "/link/place": {
        POST: linked((req, user) => {
          const name = logName(req);
          if (!name) return new Response("Bad log name", { status: 400 });
          const store = users.store(user), { tail } = store.source(name);
          return new Response(tail?.length ? publicTail(tail) : "", { headers: { "x-cursor": cursorOf(store, name) } });
        }),
      },
      "/link/lines": {
        POST: linked(async (req, user) => {
          const name = logName(req), h = req.headers;
          if (!name || Number(h.get("content-length")) > 4 << 20) return new Response("Bad request", { status: 400 });
          if (full(user)) return new Response(FULL, { status: 507 });
          let lines: Buffer;
          try { lines = gunzipSync(await req.arrayBuffer(), { maxOutputLength: 4 << 20 }); } catch { return new Response("Bad request", { status: 400 }); }
          const modified = Number(h.get("x-modified")), offset = Number(h.get("x-utc-offset"));
          if (!(modified > 0) || !(Math.abs(offset) <= 15 * 60)) return new Response("Bad request", { status: 400 });
          return inTurn(user, () => {
            const store = users.store(user);
            // Not where this log stopped: Link asks for the place again and carries on from there.
            if (h.get("x-cursor") !== cursorOf(store, name)) return new Response("Out of step", { status: 409 });
            if (ingestBuffer(store, name, lines, store.source(name).offset, modified, offset)) tell(user);
            return new Response(null, { status: 204, headers: { "x-cursor": cursorOf(store, name) } });
          });
        }),
      },
    },
    fetch: () => new Response("Not found", { status: 404 }),
  });
}

for (const file of process.argv.slice(2)) console.log(`Read ${await ingestFile(users.store(OWNER), file)} lines from ${sourceName(file)}`);
const server = listen("local", localPort);
listen("outside", localPort + 1);
watcher.start();
console.log(`Cobalt is running at http://localhost:${server.port}`);
console.log(discord ? `Discord sign-in is on. New people ${signupsOpen ? "can" : "need an invite to"} join.` : "Sign-in is off, so anyone who can reach Cobalt sees everything. See README.md to turn it on.");
if (publicUrl && discord) console.log(signupsOpen ? `Anyone can use ${publicUrl.origin}, because COBALT_SIGNUPS is open.` : `At ${publicUrl.origin}, only you and the Discord usernames on your list get in. Change the list on the Sign-in and Access page.`);
if (discord && !users.user(OWNER)!.provider) console.log(`First, sign in at http://localhost:${server.port} on this PC. That makes the existing stats yours.`);
