import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { browserName, hash, Users } from "../src/server/users.ts";

/** Stands in for Discord: the code is the ID of whoever is signing in. */
const discord = Bun.serve({
  port: 0,
  async fetch(req) {
    const { pathname } = new URL(req.url);
    if (pathname === "/api/oauth2/token") {
      const code = (await req.formData()).get("code");
      const ok = req.headers.get("authorization") === "Basic " + btoa("app:shh");
      return ok && code !== "bad" ? Response.json({ access_token: code }) : new Response("no", { status: 401 });
    }
    const id = req.headers.get("authorization")!.slice(7);
    return Response.json({ id, username: `user${id}`, global_name: `User ${id}`, avatar: "abc123" });
  },
});

const dirs: string[] = [], servers: Bun.Subprocess[] = [];
async function cobalt(port: number, env: Record<string, string>) {
  const data = mkdtempSync(join(tmpdir(), "cobalt-test-")); dirs.push(data);
  const p = Bun.spawn(["bun", "src/server/index.ts"], {
    cwd: join(import.meta.dir, ".."), stdout: "ignore", stderr: "inherit",
    env: { ...process.env, NODE_ENV: "production", COBALT_DISCORD_ID: "", COBALT_DISCORD_SECRET: "", COBALT_URL: "", COBALT_SIGNUPS: "", COBALT_PORT: String(port), COBALT_DATA: data, ...env },
  });
  servers.push(p);
  for (let i = 0; i < 80; i++) { try { await fetch(`http://localhost:${port}/api/status`); return; } catch { await Bun.sleep(100); } }
  throw new Error("Cobalt didn't start");
}
const ON = { COBALT_DISCORD_ID: "app", COBALT_DISCORD_SECRET: "shh", COBALT_DISCORD_SITE: `http://localhost:${discord.port}` };
const HERE = "http://localhost:5747", OUTSIDE = "http://localhost:5748", away = { host: "cobalt.example.com", "x-forwarded-proto": "https" };

beforeAll(async () => {
  await Promise.all([cobalt(5747, { ...ON, COBALT_SIGNUPS: "open", COBALT_URL: "https://cobalt.example.com" }), cobalt(5757, ON), cobalt(5767, { COBALT_URL: "https://cobalt.example.com" }), cobalt(5777, { ...ON, COBALT_URL: "https://cobalt.example.com" })]);
}, 20_000);
afterAll(() => { for (const p of servers) p.kill(); discord.stop(true); Bun.sleepSync(300); for (const d of dirs) try { rmSync(d, { recursive: true, force: true }); } catch {} });

/** Go through sign-in as this Discord ID. Returns the cookie, or the reason it was refused. */
async function signIn(base: string, id: string, headers: Record<string, string> = {}) {
  const a = await fetch(base + "/auth/discord", { headers, redirect: "manual" });
  const state = new URL(a.headers.get("location")!).searchParams.get("state")!;
  const b = await fetch(`${base}/auth/discord/callback?code=${id}&state=${state}`, { headers: { ...headers, cookie: a.headers.get("set-cookie")!.split(";")[0]! }, redirect: "manual" });
  const cookies = b.headers.getSetCookie(), mine = cookies.find((c) => c.startsWith("cobalt="));
  return { cookie: mine?.split(";")[0] ?? "", raw: mine ?? "", problem: new URL(b.headers.get("location")!).searchParams.get("problem"), to: a.headers.get("location")! };
}
const get = (url: string, cookie = "", headers: Record<string, string> = {}) => fetch(url, { headers: { ...headers, cookie } });
const LOG = "2026-12-22-21-0424-1.log";
/** Two hours ago, on the hour. The ability line dates the log, as one does in every real log. */
const AGO = Math.floor(Date.now() / 3.6e6) * 3.6e6 - 2 * 3.6e6;
const text = `[01:00:00] [Ability] INFO: Pulse detected Pop Star duration_s=60 until=${new Date(AGO + 60_000).toISOString().replace(/\.\d+/, "")}\n`
  + [1000, 1010, 1030].map((v, i) => `[01:00:${i}0] DEBUG: Detected Honey: ${v} (${v})\n`).join("");

describe("signing in", () => {
  let owner = "", other = "";
  test("nothing is shown before it", async () => {
    for (const p of ["/api/status", "/api/totals", "/api/graphs", "/api/sessions/1", "/api/stream", "/api/live", "/api/fleet", "/api/explore?edges=900,1800", "/api/shares", "/api/access"]) expect((await get(HERE + p)).status).toBe(401);
    expect((await fetch(HERE + "/api/link-code", { method: "POST" })).status).toBe(401);
  });
  test("the owner has to come first, from this PC", async () => {
    expect((await signIn(OUTSIDE, "77", away)).problem).toBe("owner-first");
    expect((await signIn(HERE, "77", { "x-forwarded-for": "203.0.113.9" })).problem).toBe("owner-first"); // a tunnel pointed at the wrong port
    const r = await signIn(HERE, "11"); owner = r.cookie;
    expect(r.problem).toBeNull();
    expect(r.raw).toContain("HttpOnly"); expect(r.raw).toContain("SameSite=Lax");
    expect((await (await get(HERE + "/api/status", owner)).json() as any).me).toMatchObject({ owner: true, name: "User 11" });
  });
  test("only the identify scope is asked for, and the public address is used", async () => {
    const r = await signIn(OUTSIDE, "22", away), to = new URL(r.to).searchParams; other = r.cookie;
    expect(to.get("scope")).toBe("identify");
    expect(to.get("redirect_uri")).toBe("https://cobalt.example.com/auth/discord/callback");
    expect(r.raw).toContain("; Secure");
  });
  test("a forged or failed sign-in gets nowhere", async () => {
    const r = await fetch(HERE + "/auth/discord/callback?code=11&state=guess", { headers: { cookie: "cobalt_state=other" }, redirect: "manual" });
    expect(r.headers.get("location")).toContain("problem=expired"); expect(r.headers.getSetCookie().length).toBe(0);
    expect(await signIn(HERE, "bad")).toMatchObject({ problem: "discord", cookie: "" });
    expect((await get(HERE + "/api/status", "cobalt=nope")).status).toBe(401);
  });
  test("people only ever see their own data", async () => {
    expect(await (await fetch(`${HERE}/api/import?name=${LOG}`, { method: "POST", body: text, headers: { cookie: owner } })).json()).toEqual({ lines: 4 });
    const mine = await (await get(HERE + "/api/status", owner)).json() as any, theirs = await (await get(OUTSIDE + "/api/status", other, away)).json() as any;
    expect(mine.sessions.length).toBe(1);
    expect(theirs).toMatchObject({ sessions: [], devices: [], watch: null, me: { owner: false, name: "User 22" } });
    const id = mine.sessions[0].id;
    expect((await get(`${HERE}/api/sessions/${id}`, owner)).status).toBe(200);
    expect((await get(`${HERE}/api/sessions/${id}`, other)).status).toBe(404);
    expect((await (await get(HERE + "/api/totals", other)).json() as any).honey).toBe(0);
    expect((await fetch(`${HERE}/api/watch`, { method: "POST", body: JSON.stringify({ path: "C:\\" }), headers: { cookie: other } })).status).toBe(403);
    expect((await fetch(`${OUTSIDE}/api/watch`, { method: "POST", body: JSON.stringify({ path: "C:\\" }), headers: { ...away, cookie: owner } })).status).toBe(403);
  });
  test("a shared hour opens without signing in, and only its owner can delete it", async () => {
    const post = (cookie: string, body: object) => fetch(HERE + "/api/shares", { method: "POST", body: JSON.stringify(body), headers: { cookie } });
    const s = ((await (await get(HERE + "/api/status", owner)).json()) as any).sessions[0], hour = Math.floor(s.t / 3600) * 3600;
    expect((await post("", { hour })).status).toBe(401);
    expect((await post(owner, { hour: hour + 1 })).status).toBe(400);
    expect((await post(owner, { hour: Math.floor(Date.now() / 3.6e6) * 3600 })).status).toBe(400); // not over yet
    expect((await post(other, { hour })).status).toBe(400); // nothing of theirs in it
    const { url } = await (await post(owner, { hour })).json() as { url: string }, id = url.split("/shared/")[1]!;
    expect(url).toStartWith("https://cobalt.example.com/shared/"); expect(id.length).toBe(22);
    expect((await (await post(owner, { hour })).json() as any).url).toBe(url); // sharing it again gives the same link
    const seen = await get(`${OUTSIDE}/api/shared/${id}`, "", away), text = await seen.text();
    expect(seen.status).toBe(200); expect(JSON.parse(text)).toMatchObject({ t: hour, gain: s.gain });
    expect(text).not.toContain("User 11"); expect(text).not.toContain("Main account");
    expect((await get(`${OUTSIDE}/shared/${id}`, "", away)).status).toBe(200);
    expect((await get(HERE + "/api/shared/" + "A".repeat(22))).status).toBe(404);
    const drop = (cookie: string) => fetch(`${HERE}/api/shares/${id}`, { method: "DELETE", headers: { cookie } });
    expect((await (await get(HERE + "/api/shares", other)).json())).toEqual([]);
    expect((await drop(other)).status).toBe(400);
    expect((await drop(owner)).status).toBe(200);
    expect((await get(`${HERE}/api/shared/${id}`)).status).toBe(404);
  });
  test("signing out ends it on the server too", async () => {
    const { cookie } = await signIn(HERE, "22");
    expect((await get(HERE + "/api/status", cookie)).status).toBe(200);
    await fetch(HERE + "/auth/sign-out", { method: "POST", headers: { cookie } });
    expect((await get(HERE + "/api/status", cookie)).status).toBe(401);
  });
  test("new people can't join unless that is turned on", async () => {
    expect((await signIn("http://localhost:5757", "11")).problem).toBeNull();
    expect((await signIn("http://localhost:5757", "22")).problem).toBe("closed");
  });

  test("Cobalt Link: pairing, exact places, and unlinking", async () => {
    const codeFor = async (cookie: string) => ((await (await fetch(HERE + "/api/link-code", { method: "POST", headers: { cookie } })).json()) as { code: string }).code.split("#")[1]!;
    const old = await codeFor(other), code = await codeFor(other);
    const pair = (c: string) => fetch(HERE + "/link/pair", { method: "POST", body: `${c.toLowerCase()}\nMy PC <b>` });
    expect((await pair(old)).status).toBe(404); // a new code replaces the last one
    const token = (await (await pair(code)).text()).split("\n")[0]!;
    expect((await pair(code)).status).toBe(404); // and works once
    const auth = { authorization: `Bearer ${token}` };
    expect((await get(HERE + "/api/status", "", auth)).status).toBe(401); // it can't read anything

    const place = async () => { const r = await fetch(`${HERE}/link/place?log=${LOG}`, { method: "POST", headers: auth }); return { tail: await r.text(), cursor: r.headers.get("x-cursor")! }; };
    const lines = (cursor: string, body: string) => fetch(`${HERE}/link/lines?log=${LOG}`, { method: "POST", body: gzipSync(body), headers: { ...auth, "x-cursor": cursor, "x-modified": String(Date.now()), "x-utc-offset": "-300" } });
    const start = await place();
    expect(start.tail).toBe("");
    const sent = await lines(start.cursor, text);
    expect(sent.status).toBe(204);
    expect((await lines(start.cursor, text)).status).toBe(409); // the same lines again are not stored twice
    expect(await place()).toEqual({ tail: text, cursor: sent.headers.get("x-cursor")! });
    expect((await lines(sent.headers.get("x-cursor")!, "not gzip").then(() => fetch(`${HERE}/link/lines?log=../../x.log`, { method: "POST", headers: auth }))).status).toBe(400);

    const seen = await (await get(HERE + "/api/status", other)).json() as any;
    expect(seen.devices.map((d: any) => d.name)).toEqual(["My PC b"]);
    expect(seen.sessions[0].gain).toBe(30);
    const drop = (cookie: string) => fetch(`${HERE}/api/devices/${seen.devices[0].id}`, { method: "DELETE", headers: { cookie } });
    expect((await drop(owner)).status).toBe(400); // somebody else's PC
    expect((await fetch(HERE + "/link/hello", { method: "POST", headers: auth })).status).toBe(204);
    expect((await drop(other)).status).toBe(200);
    expect((await fetch(HERE + "/link/hello", { method: "POST", headers: auth })).status).toBe(401);

    // Unlinking in the program takes that PC off the list, and only that one.
    const [a, b] = [await (await pair(await codeFor(other))).text(), await (await pair(await codeFor(other))).text()].map((t) => t.split("\n")[0]!);
    const say = (path: string, token: string) => fetch(HERE + path, { method: "POST", headers: { authorization: `Bearer ${token}` } }).then((r) => r.status);
    expect(await say("/link/bye", a!)).toBe(204);
    expect(await say("/link/hello", a!)).toBe(401);
    expect(await say("/link/hello", b!)).toBe(204);
  });
});

describe("who may come in", () => {
  const AT = "http://localhost:5757";
  let owner = "", n = 0;
  /** Each sign-in from an address of its own, because Cobalt limits how many one address may try. */
  const signedIn = (id: string) => signIn(AT, id, { "x-forwarded-for": `203.0.113.${++n}` });
  const call = (method: string, path: string, cookie: string, body?: object) => fetch(AT + path, { method, headers: { cookie }, ...(body && { body: JSON.stringify(body) }) });
  const access = async (cookie: string) => (await (await get(AT + "/api/access", cookie)).json()) as any;
  /** Open an invite, then sign in with the cookie it leaves. */
  const join = async (url: string, id: string) => {
    const r = await fetch(AT + new URL(url).pathname, { redirect: "manual" }), invite = r.headers.getSetCookie().find((c) => c.startsWith("cobalt_invite="))?.split(";")[0] ?? "";
    const from = { "x-forwarded-for": `203.0.113.${++n}` }, a = await fetch(AT + "/auth/discord", { headers: from, redirect: "manual" }), state = new URL(a.headers.get("location")!).searchParams.get("state")!;
    const b = await fetch(`${AT}/auth/discord/callback?code=${id}&state=${state}`, { headers: { ...from, cookie: `${a.headers.get("set-cookie")!.split(";")[0]}; ${invite}` }, redirect: "manual" });
    return { cookie: b.headers.getSetCookie().find((c) => c.startsWith("cobalt="))?.split(";")[0] ?? "", problem: new URL(b.headers.get("location")!).searchParams.get("problem") };
  };

  test("an invite lets in one person, once", async () => {
    owner = (await signIn(AT, "11")).cookie; // claims it, so it has to come from this PC
    expect((await signedIn("33")).problem).toBe("closed");
    const { url } = await (await call("POST", "/api/invites", owner)).json() as { url: string };
    await fetch(AT + new URL(url).pathname, { redirect: "manual" }); // a chat app looking at the link doesn't use it up
    const friend = await join(url, "33");
    expect(friend.problem).toBeNull();
    expect((await access(friend.cookie))).toMatchObject({ people: null, invites: null, callbacks: [] });
    expect((await join(url, "44")).problem).toBe("invite");
    expect((await signedIn("33")).problem).toBeNull(); // someone who joined doesn't need another
    const second = await (await call("POST", "/api/invites", owner)).json() as { url: string }, { invites } = await access(owner);
    expect(invites.length).toBe(1);
    expect((await call("DELETE", `/api/invites/${invites[0].id}`, owner)).status).toBe(200);
    expect((await join(second.url, "44")).problem).toBe("invite");
  });
  test("only the owner manages people", async () => {
    const { cookie } = await signedIn("33"), id = (await access(owner)).people[0].id;
    expect((await call("POST", "/api/invites", cookie)).status).toBe(403);
    expect((await call("PATCH", `/api/people/${id}`, cookie, { blocked: true })).status).toBe(403);
    expect((await call("PATCH", "/api/people/1", owner, { blocked: true })).status).toBe(400); // the owner can't lock themselves out
    expect((await fetch("http://localhost:5767/api/invites", { method: "POST" })).status).toBe(403); // nor can anyone while sign-in is off
  });
  test("removing someone ends everything they had, and can be undone", async () => {
    const { cookie } = await signedIn("33"), id = (await access(owner)).people[0].id;
    const code = async () => ((await (await call("POST", "/api/link-code", cookie)).json()) as { code: string }).code.split("#")[1]!;
    const pair = async (c: string) => fetch(AT + "/link/pair", { method: "POST", body: `${c}\nPC` });
    const token = (await (await pair(await code())).text()).split("\n")[0]!, waiting = await code();
    await fetch(`${AT}/api/import?name=${LOG}`, { method: "POST", body: text, headers: { cookie } });
    const hour = Math.floor(((await (await get(AT + "/api/status", cookie)).json()) as any).sessions[0].t / 3600) * 3600;
    const { url } = await (await call("POST", "/api/shares", cookie, { hour })).json() as { url: string }, shared = `${AT}/api/shared/${url.split("/shared/")[1]}`;
    const hello = () => fetch(AT + "/link/hello", { method: "POST", headers: { authorization: `Bearer ${token}` } }).then((r) => r.status);
    expect([(await get(shared)).status, await hello()]).toEqual([200, 204]);

    expect((await call("PATCH", `/api/people/${id}`, owner, { blocked: true })).status).toBe(200);
    expect((await get(AT + "/api/status", cookie)).status).toBe(401);
    expect([(await get(shared)).status, await hello(), (await pair(waiting)).status]).toEqual([404, 401, 404]);
    expect((await signedIn("33")).problem).toBe("blocked");
    const { url: invite } = await (await call("POST", "/api/invites", owner)).json() as { url: string };
    expect((await join(invite, "33")).problem).toBe("blocked"); // an invite doesn't get around it

    await call("PATCH", `/api/people/${id}`, owner, { blocked: false });
    const again = await signedIn("33");
    expect(((await (await get(AT + "/api/status", again.cookie)).json()) as any).sessions.length).toBe(1);
  });
  test("signing out other browsers", async () => {
    const [a, b, c] = [await signedIn("11"), await signedIn("11"), await signedIn("11")].map((s) => s.cookie) as [string, string, string], friend = (await signedIn("33")).cookie;
    const { browsers } = await access(a);
    expect(browsers[0].current).toBe(true); expect(browsers.filter((x: any) => x.current).length).toBe(1);
    expect((await call("DELETE", `/api/browsers/${browsers[1].id}`, friend)).status).toBe(400); // somebody else's
    const before = browsers.length;
    expect((await call("DELETE", `/api/browsers/${browsers[1].id}`, a)).status).toBe(200);
    expect((await access(a)).browsers.length).toBe(before - 1);
    expect((await call("DELETE", "/api/browsers", a)).status).toBe(200);
    expect(await Promise.all([a, b, c, owner, friend].map(async (x) => (await get(AT + "/api/status", x)).status))).toEqual([200, 401, 401, 401, 200]);
  });
});

describe("the list for the public address", () => {
  const LOCAL = "http://localhost:5777", PUBLIC = "http://localhost:5778", tailnet = { host: "pc:5777" };
  let owner = "", n = 0;
  const visitor = () => ({ ...away, "x-forwarded-for": `198.51.100.${++n}` });
  const call = (method: string, path: string, body?: object) => fetch(LOCAL + path, { method, headers: { cookie: owner }, ...(body && { body: JSON.stringify(body) }) });
  const listed = async () => ((await (await call("GET", "/api/access")).json()) as any).allowed as { id: number; name: string; joined: boolean }[];
  const status = async (cookie: string, headers: Record<string, string>) => (await get(PUBLIC + "/api/status", cookie, headers)).status;

  test("only the owner and listed usernames get in", async () => {
    owner = (await signIn(LOCAL, "11")).cookie;
    expect((await signIn(PUBLIC, "11", visitor())).problem).toBeNull();
    expect((await signIn(PUBLIC, "33", visitor())).problem).toBe("not-listed");
    expect((await call("POST", "/api/allowed", { name: " @User33 " })).status).toBe(200);
    for (const name of ["user33", "", "User 33", "a", 7]) expect((await call("POST", "/api/allowed", { name })).status).toBe(400);
    const r = await signIn(PUBLIC, "33", visitor());
    expect(r.problem).toBeNull();
    expect(await status(r.cookie, visitor())).toBe(200);
    expect(await listed()).toMatchObject([{ name: "user33", joined: true }]);
    expect((await get(PUBLIC + "/api/access", r.cookie, visitor())).json()).resolves.toMatchObject({ allowed: null, people: null });
    expect((await fetch(PUBLIC + "/api/allowed", { method: "POST", headers: { ...visitor(), cookie: r.cookie }, body: '{"name":"user44"}' })).status).toBe(403);
  });
  test("an invite doesn't get around it, but works on the owner's own network", async () => {
    const { url } = await (await call("POST", "/api/invites")).json() as { url: string };
    expect(url).toStartWith(LOCAL);
    const invite = "cobalt_invite=" + url.split("/join/")[1];
    const go = async (h: Record<string, string>) => {
      const a = await fetch(PUBLIC + "/auth/discord", { headers: h, redirect: "manual" }), state = new URL(a.headers.get("location")!).searchParams.get("state")!;
      const b = await fetch(`${PUBLIC}/auth/discord/callback?code=44&state=${state}`, { headers: { ...h, cookie: `${a.headers.get("set-cookie")!.split(";")[0]}; ${invite}` }, redirect: "manual" });
      return { problem: new URL(b.headers.get("location")!).searchParams.get("problem"), cookie: b.headers.getSetCookie().find((c) => c.startsWith("cobalt="))?.split(";")[0] ?? "" };
    };
    expect((await go(visitor())).problem).toBe("not-listed");
    const home = await go(tailnet);
    expect(home.problem).toBeNull();
    expect(await status(home.cookie, tailnet)).toBe(200);
    expect(await status(home.cookie, visitor())).toBe(401); // the same sign-in, brought to the public address
    expect(await status(home.cookie, { ...tailnet, "x-forwarded-for": "198.51.100.200" })).toBe(401); // or passed on by a proxy
  });
  test("taking someone off the list shuts them out at once, but only there", async () => {
    const { cookie } = await signIn(PUBLIC, "33", visitor());
    const { code } = await (await fetch(PUBLIC + "/api/link-code", { method: "POST", headers: { ...visitor(), cookie } })).json() as { code: string };
    const token = (await (await fetch(PUBLIC + "/link/pair", { method: "POST", headers: visitor(), body: code.split("#")[1]! + "\nPC" })).text()).split("\n")[0]!;
    await fetch(`${PUBLIC}/api/import?name=${LOG}`, { method: "POST", body: text, headers: { ...visitor(), cookie } });
    const hour = Math.floor(((await (await get(PUBLIC + "/api/status", cookie, visitor())).json()) as any).sessions[0].t / 3600) * 3600;
    const { url } = await (await fetch(PUBLIC + "/api/shares", { method: "POST", headers: { ...visitor(), cookie }, body: JSON.stringify({ hour }) })).json() as { url: string };
    const everything = async (h: () => Record<string, string>) => [await status(cookie, h()), (await get(`${PUBLIC}/api/shared/${url.split("/shared/")[1]}`, "", h())).status,
      (await fetch(PUBLIC + "/link/hello", { method: "POST", headers: { ...h(), authorization: `Bearer ${token}` } })).status];
    expect(await everything(visitor)).toEqual([200, 200, 204]);
    const waiting = (await (await fetch(PUBLIC + "/api/link-code", { method: "POST", headers: { ...visitor(), cookie } })).json() as { code: string }).code.split("#")[1]!;
    expect((await call("DELETE", `/api/allowed/${(await listed())[0]!.id}`)).status).toBe(200);
    expect(await everything(visitor)).toEqual([401, 404, 403]);
    expect((await fetch(PUBLIC + "/link/pair", { method: "POST", headers: visitor(), body: waiting + "\nPC" })).status).toBe(404);
    expect(await everything(() => tailnet)).toEqual([200, 200, 204]);
    expect((await signIn(PUBLIC, "33", visitor())).problem).toBe("not-listed");
  });
  test("without a public address there is no list", async () => {
    const { cookie } = await signIn("http://localhost:5757", "11");
    expect(((await (await get("http://localhost:5757/api/access", cookie)).json()) as any).allowed).toBeNull();
  });
});
test("a listed name stays with the first account that used it", () => {
  const dir = mkdtempSync(join(tmpdir(), "cobalt-allow-")); dirs.push(dir);
  const users = new Users(dir), who = (subject: string, username: string) => users.signIn({ provider: "discord", subject, username, name: username, avatar: null }, subject === "1", false, null, subject !== "1");
  expect(who("1", "me")).toBe(1);
  users.allow("honey"); expect(who("5", "honey")).toBe(2);
  expect(who("6", "honey")).toBe("not-listed"); // took the name after 5 gave it up
  expect(who("5", "nectar")).toBe(2);
  expect(users.allowed().map((a) => a.name)).toEqual(["nectar"]);
  users.block(2, true); expect(who("5", "nectar")).toBe("blocked");
  users.db.close();
});
test("claiming another address doesn't get around the limits", async () => {
  const tries = [];
  for (let i = 0; i < 11; i++) tries.push((await fetch("http://localhost:5757/link/pair", { method: "POST", body: "AAAA-AAAA\nPC", headers: { "x-forwarded-for": `198.51.100.${i}, 203.0.113.250` } })).status);
  expect(tries).toEqual([...Array(10).fill(404), 429]);
});
test("databases from before invites still open, and their sign-ins still work", () => {
  const dir = mkdtempSync(join(tmpdir(), "cobalt-old-")); dirs.push(dir);
  const old = new Database(join(dir, "users.db"), { create: true });
  old.exec(`CREATE TABLE user (id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT, subject TEXT, name TEXT NOT NULL, avatar TEXT, created REAL NOT NULL, UNIQUE (provider, subject));
    CREATE TABLE login (hash TEXT PRIMARY KEY, user INTEGER NOT NULL, until REAL NOT NULL);
    INSERT INTO user VALUES (1, 'discord', '11', 'Me', NULL, 0); INSERT INTO login VALUES ('${hash("tok")}', 1, 9999999999);`);
  old.close();
  const users = new Users(dir);
  expect(users.byLogin("tok")).toBe(1);
  expect(users.browsers(1, "tok")).toMatchObject([{ name: "Unknown browser", current: true }]);
  users.db.close();
});
test("browser names", () => {
  expect(browserName("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0")).toBe("Edge on Windows");
  expect(browserName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")).toBe("Safari on iPhone");
  expect(browserName(null)).toBe("Unknown browser");
});

test("without sign-in, Cobalt never answers the public internet", async () => {
  expect((await get("http://localhost:5767/api/status")).status).toBe(200);
  expect((await get("http://localhost:5768/api/status", "", { host: "pc:4747" })).status).toBe(200);
  expect((await get("http://localhost:5768/api/status", "", { host: "pc.tail1.ts.net", "tailscale-funnel-request": "?1" })).status).toBe(403);
  for (const host of ["cobalt.example.com", "COBALT.example.com"]) expect((await get("http://localhost:5768/api/status", "", { host })).status).toBe(403);
  expect((await get("http://localhost:5768/api/shared/" + "A".repeat(22), "", { host: "cobalt.example.com" })).status).toBe(403);
});
