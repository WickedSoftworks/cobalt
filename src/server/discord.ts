import type { Profile } from "./users.ts";

/** Sign-in with a Discord application. Cobalt asks only for "identify": name, picture and ID. */
export class Discord {
  constructor(private id: string, private secret: string, private site = "https://discord.com") {}

  static fromEnv(env = process.env): Discord | null {
    const id = env.COBALT_DISCORD_ID?.trim(), secret = env.COBALT_DISCORD_SECRET?.trim();
    if (!id && !secret) return null;
    if (!id || !secret) throw new Error("Set both COBALT_DISCORD_ID and COBALT_DISCORD_SECRET in .env, or neither");
    return new Discord(id, secret, env.COBALT_DISCORD_SITE || undefined);
  }

  authorize(redirect: string, state: string): string {
    return `${this.site}/oauth2/authorize?` + new URLSearchParams({ client_id: this.id, response_type: "code", scope: "identify", redirect_uri: redirect, state, prompt: "none" });
  }

  /** Trade the code for the person's profile. Discord's token is used once and never stored. */
  async profile(code: string, redirect: string): Promise<Profile> {
    const signal = AbortSignal.timeout(10_000);
    const t = await fetch(`${this.site}/api/oauth2/token`, {
      method: "POST", signal,
      headers: { authorization: "Basic " + Buffer.from(`${this.id}:${this.secret}`).toString("base64") },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirect }),
    });
    if (!t.ok) throw new Error(`Discord refused the sign-in (${t.status})`);
    const { access_token } = (await t.json()) as { access_token: string };
    const r = await fetch(`${this.site}/api/users/@me`, { signal, headers: { authorization: `Bearer ${access_token}` } });
    if (!r.ok) throw new Error(`Discord didn't return a profile (${r.status})`);
    const u = (await r.json()) as { id: string; username: string; global_name?: string | null; avatar?: string | null };
    if (!/^\d+$/.test(u.id)) throw new Error("Discord returned an unexpected profile");
    return {
      provider: "discord", subject: u.id, username: u.username.toLowerCase(), name: (u.global_name || u.username).slice(0, 60),
      avatar: u.avatar && /^\w+$/.test(u.avatar) ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64` : null,
    };
  }
}
