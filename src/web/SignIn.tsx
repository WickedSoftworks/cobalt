import { Menu } from "@base-ui/react/menu";
import { DiscordLogoIcon } from "@phosphor-icons/react/dist/csr/DiscordLogo";
import { SignOutIcon } from "@phosphor-icons/react/dist/csr/SignOut";
import { KeyIcon } from "@phosphor-icons/react/dist/csr/Key";
import { UserIcon } from "@phosphor-icons/react/dist/csr/User";
import type { Status } from "../shared.ts";
import { send } from "./api.ts";
import logo from "./icon.svg";
import { navigate } from "./router.tsx";
import { Problem } from "./ui.tsx";

const PROBLEMS: Record<string, string> = {
  cancelled: "Sign-in was cancelled.",
  expired: "That sign-in took too long, or cookies are blocked. Try again.",
  busy: "Too many tries. Wait a minute, then try again.",
  discord: "Discord didn't accept the sign-in. Try again in a moment.",
  closed: "You need an invite from this Cobalt's owner to join.",
  invite: "That invite has expired or was already used. Ask for a new one.",
  blocked: "This Cobalt's owner has removed your access.",
  "not-listed": "Your Discord username isn't on this Cobalt's list. Ask its owner to add you, or run Cobalt on your own PC.",
  "owner-first": "Cobalt's owner has to sign in first, at http://localhost:4747 on the PC that runs it.",
};

export function SignIn() {
  const why = new URLSearchParams(location.search).get("problem");
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6 pb-[12vh]">
      <img src={logo} alt="" width={44} height={44} />
      <h1 className="mt-5 text-[2rem] leading-tight font-medium tracking-[-0.015em]">Cobalt</h1>
      <p className="mt-2 mb-7 text-dim">Your Bee Swarm macro's stats, read from its own log.</p>
      {why && <Problem>{PROBLEMS[why] ?? "Sign-in didn't work. Try again."}</Problem>}
      <a href="/auth/discord" className="flex items-center justify-center gap-2.5 rounded-[4px] bg-[#5865f2] px-4 py-2.5 font-medium text-white hover:bg-[#4752c4]">
        <DiscordLogoIcon weight="fill" size={22} />Sign in with Discord</a>
      <p className="mt-4 text-[13px] text-faint">Cobalt sees your Discord name, picture and ID. It can't read messages or see your servers.</p>
    </main>
  );
}

export function UserMenu({ me }: { me: Status["me"] }) {
  return (
    <Menu.Root>
      <Menu.Trigger aria-label={`Signed in as ${me.name}`} className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-full text-dim hover:bg-raised">
        {me.avatar ? <img src={me.avatar} alt="" width={28} height={28} referrerPolicy="no-referrer" className="rounded-full" /> : <UserIcon weight="fill" size={20} />}
      </Menu.Trigger>
      <Menu.Portal><Menu.Positioner sideOffset={6} align="end" className="z-30">
        <Menu.Popup className="pop min-w-48 rounded-[5px] border border-edge bg-raised p-1 text-[14px] outline-none">
          <p className="border-b border-line px-3 pt-1.5 pb-2.5"><span className="block font-medium">{me.name}</span><span className="text-[13px] text-dim">{me.owner ? "Owner" : "Signed in with Discord"}</span></p>
          <Menu.Item onClick={() => navigate("/access")} className="mt-1 flex cursor-default items-center gap-2.5 rounded-[3px] px-3 py-2 outline-none data-[highlighted]:bg-line">
            <KeyIcon weight="fill" size={17} />Sign-in and access</Menu.Item>
          <Menu.Item onClick={() => void send("POST", "/auth/sign-out").finally(() => location.assign("/"))} className="flex cursor-default items-center gap-2.5 rounded-[3px] px-3 py-2 outline-none data-[highlighted]:bg-line">
            <SignOutIcon weight="fill" size={17} />Sign out</Menu.Item>
        </Menu.Popup>
      </Menu.Positioner></Menu.Portal>
    </Menu.Root>
  );
}
