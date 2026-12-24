/**
 * Did this request come in through the public address? Someone running Cobalt for themselves has no
 * public address, and their own devices reach it directly, so neither counts. Once there is a public
 * address, anything a proxy passed on counts too, whatever name it arrived under.
 */
export function isPublic(h: Headers, publicHost: string | null): boolean {
  if (h.has("tailscale-funnel-request")) return true;
  return publicHost !== null && ((h.get("host") ?? "").toLowerCase() === publicHost || h.has("cf-connecting-ip") || h.has("x-forwarded-for"));
}

/** Which port a request came in on: this PC's own, or the one that Tailscale or a tunnel forwards to. */
export type Via = "local" | "outside";

const TAILNET_IP = /^(100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}|\[fd7a:115c:a1e0:[0-9a-f:]+\])$/;

/**
 * May this request use the server? It can read files, so only pages it served itself may
 * talk to it: a website the user happens to visit must not reach it through their browser.
 * `via` is which port the request came in on, so a remote device cannot claim to be local.
 */
export function allowed(h: Headers, via: Via, publicHost: string | null = null): boolean {
  const host = (h.get("host") ?? "").toLowerCase();
  const page = h.get("origin");
  if (page && page !== `http://${host}` && page !== `https://${host}`) return false;
  const name = host.replace(/:\d+$/, "").replace(/\.$/, "");
  if (via === "outside" && publicHost && host === publicHost) return true;
  if (via === "local") return name === "localhost" || name === "127.0.0.1";
  // A name without dots is a Tailscale short name; public websites always have one.
  return name !== "localhost" && (name.endsWith(".ts.net") || /^[a-z0-9-]+$/.test(name) || TAILNET_IP.test(name));
}
