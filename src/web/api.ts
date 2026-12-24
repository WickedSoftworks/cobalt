import { createContext, useContext, useEffect, useState } from "react";
import type { SessionSummary, Status } from "../shared.ts";

export class Refused extends Error { constructor(message: string, public status: number) { super(message); } }

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const body = (await r.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!r.ok) throw new Refused(body?.message ?? `Cobalt's server answered ${r.status}`, r.status);
  return body as T;
}
export const send = <T,>(method: string, url: string, body?: unknown) =>
  api<T>(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
export const problem = (e: unknown) => e instanceof TypeError ? "Cobalt's server isn't answering. Start it again with: bun start" : (e as Error).message;

export interface Shared {
  status: Status;
  /** Goes up whenever the data may have changed, so pages know to ask again. */
  version: number;
  account: number | null;
  setAccount: (id: number | null) => void;
  reload: () => Promise<void>;
  say: (note: string) => void;
}
export const SharedContext = createContext<Shared | null>(null);
export const useShared = () => useContext(SharedContext)!;

/** Fetch a URL and keep it fresh. The last answer stays up while the next one loads. */
export function useApi<T>(url: string | null) {
  const { version } = useShared();
  const [state, set] = useState<{ data: T | null; url: string | null; error: string | null }>({ data: null, url: null, error: null });
  useEffect(() => {
    if (!url) return;
    let current = true;
    api<T>(url).then((data) => current && set({ data, url, error: null }), (e) => current && set((s) => ({ ...s, error: problem(e) })));
    return () => { current = false; };
  }, [url, version]);
  return { data: state.data, error: state.error, stale: state.url !== url };
}

const LIVE = 180;
export const isLive = (s: SessionSummary) => !!s.open && Date.now() / 1000 - s.t1 < LIVE;
export const ofAccount = (all: SessionSummary[], account: number | null) => all.filter((s) => account === null || s.account === account);

/** What to say about a link that only opens on the PC running Cobalt. */
export const onlyHere = (url: string) => (/^(localhost|127\.0\.0\.1)$/.test(new URL(url).hostname) ? " It only opens on this PC, because you're using Cobalt at localhost. Open Cobalt at its network address to share with others." : "");

/** Clipboard access needs HTTPS or localhost, so the tailnet address uses the older way. */
export async function copy(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard) return navigator.clipboard.writeText(text).then(() => true, () => false);
  const area = Object.assign(document.createElement("textarea"), { value: text });
  area.style.cssText = "position:fixed;opacity:0";
  document.body.append(area); area.select();
  const ok = document.execCommand("copy");
  area.remove();
  return ok;
}
