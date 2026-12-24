import { useEffect, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import type { Icon } from "@phosphor-icons/react";
import { BroadcastIcon } from "@phosphor-icons/react/dist/csr/Broadcast";
import { CalendarDotsIcon } from "@phosphor-icons/react/dist/csr/CalendarDots";
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight";
import { ChartBarIcon } from "@phosphor-icons/react/dist/csr/ChartBar";
import { CompassIcon } from "@phosphor-icons/react/dist/csr/Compass";
import { GameControllerIcon } from "@phosphor-icons/react/dist/csr/GameController";
import { KeyIcon } from "@phosphor-icons/react/dist/csr/Key";
import { LightningIcon } from "@phosphor-icons/react/dist/csr/Lightning";
import { MoonIcon } from "@phosphor-icons/react/dist/csr/Moon";
import { PulseIcon } from "@phosphor-icons/react/dist/csr/Pulse";
import { ShareNetworkIcon } from "@phosphor-icons/react/dist/csr/ShareNetwork";
import { SidebarSimpleIcon } from "@phosphor-icons/react/dist/csr/SidebarSimple";
import { SquaresFourIcon } from "@phosphor-icons/react/dist/csr/SquaresFour";
import { SunIcon } from "@phosphor-icons/react/dist/csr/Sun";
import { UsersIcon } from "@phosphor-icons/react/dist/csr/Users";
import type { Status } from "../shared.ts";
import logo from "./icon.svg";
import { Alerts } from "./Alerts.tsx";
import { Link } from "./router.tsx";
import { Connect } from "./Connect.tsx";
import { UserMenu } from "./SignIn.tsx";

export const NAV: { group: string; items: { href: string; label: string; icon: Icon }[] }[] = [
  { group: "Dashboard", items: [{ href: "/", label: "Overview", icon: SquaresFourIcon }, { href: "/accounts", label: "Macro Accounts", icon: UsersIcon }, { href: "/access", label: "Sign-in and Access", icon: KeyIcon }] },
  { group: "Analytics", items: [
    { href: "/analytics", label: "My Analytics", icon: LightningIcon }, { href: "/fleet", label: "Fleet Activity", icon: PulseIcon },
    { href: "/live", label: "Live", icon: BroadcastIcon }, { href: "/graphs", label: "Graphs", icon: ChartBarIcon }, { href: "/explore", label: "Explore", icon: CompassIcon },
    { href: "/sessions", label: "Sessions", icon: CalendarDotsIcon }, { href: "/shared", label: "Shared Links", icon: ShareNetworkIcon }] },
];
const REMOTE = "https://dashboard.revolutionmacro.com/dashboard/remote-control";
const iconButton = "size-9 shrink-0 place-items-center rounded-[4px] text-dim hover:bg-raised hover:text-ink";

function Sidebar({ path, rail, onGo }: { path: string; rail: boolean; onGo?: () => void }) {
  const row = `flex items-center gap-3 rounded-[4px] py-1.5 text-[14px] ${rail ? "justify-center px-0" : "px-2.5"}`;
  return (
    <div className="flex h-full flex-col overflow-y-auto px-3 py-4">
      <Link href="/" onClick={onGo} aria-label="Cobalt overview" className={`mb-5 flex items-center gap-2.5 text-[1.2rem] font-semibold tracking-tight ${rail ? "justify-center" : "px-2.5"}`}>
        <img src={logo} alt="" width={22} height={22} />{!rail && "Cobalt"}
      </Link>
      <nav aria-label="Main" className="flex flex-col gap-5">
        {NAV.map((g) => (
          <div key={g.group}>
            {rail ? <hr className="mb-2 border-line" /> : <p className="mb-1 px-2.5 text-[13px] text-faint">{g.group}</p>}
            <ul className="flex flex-col gap-0.5">{g.items.map((i) => (
              <li key={i.href}><Link href={i.href} onClick={onGo} aria-current={path === i.href ? "page" : undefined} aria-label={i.label} title={rail ? i.label : undefined}
                className={`${row} ${path === i.href ? "bg-raised font-medium text-ink" : "text-dim hover:bg-raised/60 hover:text-ink"}`}><i.icon weight="fill" size={18} />{!rail && i.label}</Link></li>))}
            </ul>
          </div>))}
      </nav>
      <a href={REMOTE} target="_blank" rel="noreferrer" aria-label="Remote Control, opens Revolution's site" title="Opens Revolution's site" className={`${row} mt-auto text-dim hover:bg-raised/60 hover:text-ink`}>
        <GameControllerIcon weight="fill" size={18} />{!rail && "Remote Control"}
      </a>
    </div>
  );
}

export function Shell({ path, status, onSaved, onFiles, children }: {
  path: string; status: Status | null; onSaved: () => void; onFiles: (f: FileList | null) => void; children: React.ReactNode;
}) {
  const [rail, setRail] = useState(() => localStorage.getItem("rail") === "1");
  const [drawer, setDrawer] = useState(false);
  const [light, setLight] = useState(() => document.documentElement.dataset.theme === "light");
  useEffect(() => { localStorage.setItem("rail", rail ? "1" : "0"); }, [rail]);
  useEffect(() => { document.documentElement.dataset.theme = light ? "light" : "dark"; localStorage.setItem("theme", light ? "light" : "dark"); }, [light]);
  const group = NAV.find((g) => g.items.some((i) => i.href === path)), here = group?.items.find((i) => i.href === path);
  return (
    <div className="flex min-h-screen">
      <a href="#main" className="sr-only z-50 rounded-[4px] bg-raised px-3 py-2 focus:not-sr-only focus:fixed focus:top-3 focus:left-3">Skip to content</a>
      <aside className={`sticky top-0 hidden h-screen shrink-0 border-r border-line md:block ${rail ? "w-16" : "w-58"}`}><Sidebar path={path} rail={rail} /></aside>
      <Dialog.Root open={drawer} onOpenChange={setDrawer}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/60" />
          <Dialog.Popup className="drawer fixed inset-y-0 left-0 z-50 w-64 border-r border-line bg-bg outline-none">
            <Dialog.Title className="sr-only">Menu</Dialog.Title><Sidebar path={path} rail={false} onGo={() => setDrawer(false)} />
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-bg px-3 lg:px-6">
          <button className={iconButton + " grid md:hidden"} aria-label="Open menu" onClick={() => setDrawer(true)}><SidebarSimpleIcon weight="fill" size={20} /></button>
          <button className={iconButton + " hidden md:grid"} aria-label={rail ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!rail} onClick={() => setRail(!rail)}><SidebarSimpleIcon weight="fill" size={20} /></button>
          {here && <nav aria-label="Breadcrumb" className="min-w-0"><ol className="flex items-center gap-2 text-[14px]">
            <li className="text-dim max-sm:hidden">{group!.group}</li><li aria-hidden className="max-sm:hidden"><CaretRightIcon weight="fill" size={10} className="text-faint" /></li>
            <li aria-current="page" className="truncate">{here.label}</li></ol></nav>}
          <div className="ml-auto min-w-0"><Connect status={status} onSaved={onSaved} onFiles={onFiles} /></div>
          {status && <Alerts status={status} reload={onSaved} />}
          <button className={iconButton + " grid"} aria-label={light ? "Use dark theme" : "Use light theme"} onClick={() => setLight(!light)}>{light ? <SunIcon weight="fill" size={19} /> : <MoonIcon weight="fill" size={19} />}</button>
          {status?.logins && <UserMenu me={status.me} />}
        </header>
        <main id="main" className="mx-auto max-w-[1440px] px-4 py-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
