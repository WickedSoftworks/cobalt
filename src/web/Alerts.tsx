import { useEffect, useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { BellIcon } from "@phosphor-icons/react/dist/csr/Bell";
import type { Alert, Status } from "../shared.ts";
import { clock, day, span } from "./format.ts";
import { button } from "./ui.tsx";

/** Browsers only allow notifications on localhost and over HTTPS. */
const CAN = typeof Notification !== "undefined" && window.isSecureContext;
const say = (a: Alert) => (a.title === "Disconnected" ? "Disconnected from Roblox" : a.title);

/** The bell: what is wrong now, and what went wrong lately. */
export function Alerts({ status, reload }: { status: Status; reload: () => void }) {
  const [on, setOn] = useState(() => CAN && Notification.permission === "granted" && localStorage.getItem("notify") === "1");
  const live = status.alerts.filter((a) => a.live), name = (id: number) => status.accounts.find((a) => a.id === id)?.name ?? "A macro";
  const ids = live.map((a) => a.id).join();
  useEffect(() => {
    // Tell about each one once, even with several tabs open.
    const told = (localStorage.getItem("told") ?? "").split(",").filter(Boolean), fresh = live.filter((a) => !told.includes(a.id));
    if (!fresh.length) return;
    localStorage.setItem("told", [...told, ...fresh.map((a) => a.id)].slice(-100).join());
    if (on) for (const a of fresh) new Notification(`${name(a.account)}: ${say(a)}`, { body: `Since ${clock(a.t)}`, tag: a.id });
  }, [ids, on]);
  // A hidden page stops following the log, so with notifications on it still looks once a minute.
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => { if (document.hidden) reload(); }, 60_000);
    return () => clearInterval(t);
  }, [on, reload]);
  const flip = async () => {
    const next = !on && (await Notification.requestPermission()) === "granted";
    setOn(next); localStorage.setItem("notify", next ? "1" : "0");
  };
  return (
    <Popover.Root>
      <Popover.Trigger aria-label={live.length ? `Alerts, ${live.length} now` : "Alerts, all clear"} className="relative grid size-9 shrink-0 place-items-center rounded-[4px] text-dim hover:bg-raised hover:text-ink">
        <BellIcon weight="fill" size={19} />
        {live.length > 0 && <span className="num absolute top-0.5 right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-down px-1 text-[10px] leading-none font-semibold text-white">{live.length}</span>}
      </Popover.Trigger>
      <Popover.Portal><Popover.Positioner sideOffset={8} align="end" className="z-30">
        <Popover.Popup className="pop w-88 max-w-[calc(100vw-1.5rem)] rounded-[6px] border border-edge bg-surface p-4 shadow-lg outline-none">
          <Popover.Title className="font-semibold">{live.length ? "Needs a look" : "All clear"}</Popover.Title>
          <Popover.Description className="mt-0.5 text-[13px] text-faint">Cobalt watches for 3 minutes disconnected or paused, 5 minutes of silence, and 10 minutes without new honey.</Popover.Description>
          {status.alerts.length > 0 && <ul className="mt-3 max-h-80 overflow-auto">{status.alerts.map((a) => (
            <li key={a.id} className="flex items-baseline gap-2.5 border-t border-line py-2 text-[14px]">
              <i className={`size-2 shrink-0 rounded-full ${a.live ? "bg-down" : "bg-edge"}`} />
              <span className="min-w-0"><span className={a.live ? "font-semibold" : ""}>{say(a)}</span><span className="block text-[13px] text-faint">{name(a.account)}, {day(a.t)} at {clock(a.t)}</span></span>
              <span className="num ml-auto shrink-0 text-dim">{span(a.t1 - a.t)}</span>
            </li>))}</ul>}
          <div className="mt-3 border-t border-line pt-3 text-[13px] text-faint">
            {CAN ? <><button className={button + " text-ink"} aria-pressed={on} onClick={flip}>{on ? "Stop notifying me" : "Notify me in this browser"}</button><p className="mt-2">Works while a Cobalt tab is open, even in the background.</p></>
              : "Browsers only allow notifications at http://localhost:4747 on the PC that runs Cobalt, or over HTTPS."}
          </div>
        </Popover.Popup>
      </Popover.Positioner></Popover.Portal>
    </Popover.Root>
  );
}
