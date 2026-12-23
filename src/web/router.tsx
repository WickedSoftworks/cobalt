import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";

const changed = () => window.dispatchEvent(new Event("popstate"));
const subscribe = (f: () => void) => { window.addEventListener("popstate", f); return () => window.removeEventListener("popstate", f); };

export function useLocation() {
  const at = useSyncExternalStore(subscribe, () => location.pathname + location.search);
  const u = new URL(at, location.origin);
  return { path: u.pathname, query: u.searchParams };
}
export function navigate(to: string) {
  const moved = new URL(to, location.href).pathname !== location.pathname;
  history.pushState(null, "", to);
  if (moved) window.scrollTo(0, 0);
  changed();
}
/** Change some query values and keep the rest; null removes one. */
export function setQuery(next: Record<string, string | number | null>) {
  const q = new URLSearchParams(location.search);
  for (const [k, v] of Object.entries(next)) if (v === null) q.delete(k); else q.set(k, String(v));
  navigate(location.pathname + (q.size ? `?${q}` : ""));
}
export function Link({ href, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return <a href={href} {...rest} onClick={(e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault(); navigate(href);
  }} />;
}
