import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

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
  await Promise.all([cobalt(5747, { ...ON, COBALT_SIGNUPS: "open", COBALT_URL: "https://cobalt.example.com" }), cobalt(5757, ON), cobalt(5767, { COBALT_URL: "https://cobalt.example.com" })]);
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
const text = [1000, 1010, 1030].map((v, i) => `[01:00:${i}0] DEBUG: Detected Honey: ${v} (${v})\n`).join("");

describe("signing in", () => {
  let owner = "", other = "";
  test("nothing is shown before it", async () => {
    for (const p of ["/api/status", "/api/totals", "/api/graphs", "/api/sessions/1", "/api/stream", "/api/live", "/api/fleet", "/api/explore?edges=900,1800", "/api/shares"]) expect((await get(HERE + p)).status).toBe(401);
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
    expect(await (await fetch(`${HERE}/api/import?name=${LOG}`, { method: "POST", body: text, headers: { cookie: owner } })).json()).toEqual({ lines: 3 });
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

test("without sign-in, Cobalt never answers the public internet", async () => {
  expect((await get("http://localhost:5767/api/status")).status).toBe(200);
  expect((await get("http://localhost:5768/api/status", "", { host: "pc:4747" })).status).toBe(200);
  expect((await get("http://localhost:5768/api/status", "", { host: "pc.tail1.ts.net", "tailscale-funnel-request": "?1" })).status).toBe(403);
  expect((await get("http://localhost:5768/api/status", "", { host: "cobalt.example.com" })).status).toBe(403);
  expect((await get("http://localhost:5768/api/shared/" + "A".repeat(22), "", { host: "cobalt.example.com" })).status).toBe(403);
});
