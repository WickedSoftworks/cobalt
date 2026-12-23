const TAILNET_IP = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/;

/**
 * Who is asking. This server can read files, so only pages it served itself may talk
 * to it: a website the user happens to visit must not reach it through their browser.
 * Tailscale's proxy connects from this PC too, but always adds X-Forwarded-For.
 */
export function origin(h: Headers, port: number): "local" | "tailnet" | "refused" {
  const host = (h.get("host") ?? "").toLowerCase();
  const page = h.get("origin");
  if (page && page !== `http://${host}` && page !== `https://${host}`) return "refused";
  const proxied = h.has("x-forwarded-for");
  if (host === `localhost:${port}` || host === `127.0.0.1:${port}`) return proxied ? "tailnet" : "local";
  const name = host.replace(/:\d+$/, "");
  // A name without dots is a Tailscale short name; public websites always have one.
  const ours = name.endsWith(".ts.net") || /^[a-z0-9-]+$/.test(name) || TAILNET_IP.test(name);
  return proxied && ours ? "tailnet" : "refused";
}
