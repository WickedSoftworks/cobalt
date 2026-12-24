# Cobalt

A local monitor for Revolution Macro logs. It reads the macro's own log file, keeps every session in a database on this PC, and shows it at http://localhost:4747.

## Run it

Double-click `start.cmd`, or:

    bun install
    bun start

`bun dev` reloads as you edit. `bun test` and `bun run typecheck` check the code.

## Pages

- **Overview:** totals across every account, account status, planters in the ground.
- **Macro Accounts:** name accounts and move sessions between them. New sessions follow the account of their log.
- **My Analytics:** one account's planters, honey, kills, quests and collections.
- **Live:** what each macro is doing now, its last hour, its nectar and growing planters, and its log.
- **Fleet Activity:** every account's past hour, minute by minute.
- **Graphs:** pick any recorded hour. Every chart shares one time axis, and its name opens a closer look. "Copy hour as CSV" gives you the readings.
- **Explore:** any number over 24 hours to 90 days, compared with the period before. Pick a bar to open that day or hour in Graphs.
- **Shared Links:** choose Share in Graphs to give someone one finished hour. It is a fixed copy without the account's name. Anyone who can reach Cobalt can open it with the link, until you delete it.
- **Alerts:** the bell warns after 3 minutes disconnected or paused, 5 minutes without a log line, or 10 minutes without new honey. Browser notifications need a Cobalt tab open, at `localhost` or over HTTPS.
- **Sessions:** one macro run from start to finish, with its event list.

`PLAN.md` has what comes next.

## Give it logs

- **From the macro PC:** choose "Connect macro" at the top right and follow the two steps. See Cobalt Link below.
- **By hand:** drop a `.log` file on the page.
- **Macro on this same PC:** "Connect macro", then set the log folder. Cobalt checks it every two seconds, reads only the new part, and never writes there.

The same log can be added twice without counting anything twice.

## Nectar

The log never mentions nectar, so Cobalt estimates it (`src/server/nectar.ts`): how far a planter grew x its base growing time x its bonus for that field's nectar. It uses the growth the macro read, or the growing time when there is none. Harvests with a reading also teach it, per account, how much faster planters grow while you gather beside them (bees sipping) and whether they grow while disconnected (Offline Voucher). The nectar from each sip, vials and nectar from before the first log aren't counted, so the levels are a minimum. Checked once against Revolution's Live page on 2026-12-23: its rings were well above all five.

## Cobalt Link

A small Windows program (`link/`, written in Rust) that runs on the PC with the macro and sends new log lines to Cobalt. It is one file, needs no admin rights and opens no ports. It uses about 20 MB of memory, 3 to 4 MB of it its own, and next to no CPU.

Build it with `link\build.cmd` (needs [Rust](https://rustup.rs)). Cobalt then offers it under "Connect macro".

- Open it to get a small window: paste a link code, check the log folder, and choose whether it starts with Windows. Closing the window leaves it in the tray, where an orange dot means something is wrong.
- It never opens the window, takes the focus or shows a notification by itself, because the macro works by looking at the screen.
- It copies itself to `%LOCALAPPDATA%\CobaltLink`. Opening a newer download replaces that copy and keeps the settings.
- From a terminal: `cobalt-link status`, `link CODE`, `unlink`, `run`.
- The icons come from the website's `icon.svg`: `bun link/assets/make.ts` rebuilds them. The fonts are the website's, cut down (`link/assets/FONT-LICENSE.txt`).
- It hides private links, tokens and IP addresses before sending. `test/redact.json` checks that its rules match the server's.
- Cobalt remembers the exact place in each log, so a crash or lost connection never skips or doubles a line.
- Its token can add log lines, take this PC off the list, and nothing else. "Unlink" in Cobalt cancels it.
- It refuses plain `http` addresses, except on this PC and inside a tailnet.

## Sign-in with Discord

Off until you set it up. Without it, everyone who can reach Cobalt shares one set of stats, and Cobalt refuses requests from the public internet.

The Sign-in and Access page shows these steps with your own addresses filled in.

1. At https://discord.com/developers/applications make an application. Under OAuth2, copy the client ID and secret.
2. In the same place, add a redirect for every address you open Cobalt at: `http://localhost:4747/auth/discord/callback`, `http://<this-pc>:4747/auth/discord/callback`, and your public address with the same ending.
3. Copy `.env.example` to `.env`, fill it in, and restart Cobalt.
4. Sign in at http://localhost:4747 on this PC first. That makes you the owner and keeps your existing stats.

New people need an invite, which the owner makes on the Sign-in and Access page. Each one lets in one person and lasts 7 days. `COBALT_SIGNUPS=open` lets anyone join without one, on every address. The same page shows where you're signed in, and lets the owner remove someone: that ends their sign-ins, linked PCs and shared links at once, and keeps their stats. Each person's stats are in a database file of their own (`data/users/`). Cobalt asks Discord only for the name, picture and ID, and doesn't keep Discord's token. Other providers can be added next to `src/server/discord.ts`.

### Letting the public in

Point an HTTPS tunnel or proxy at port 4748, never 4747, and put its address in `COBALT_URL`. Port 4747 is for this PC only. With a domain on Cloudflare, make a Cloudflare Tunnel whose published application sends your hostname to `http://127.0.0.1:4748`. It needs no open ports. Add `https://<your hostname>/auth/discord/callback` to the Discord application too. Cobalt keeps its data in files and runs all the time, so serverless hosts such as Vercel can't run it. With Tailscale, `tailscale funnel --bg 4748` does it, once HTTPS certificates and Funnel are allowed in the Tailscale admin console.

### Who can use the public address

With `COBALT_URL` set, only the owner and the Discord usernames they list get in at that address. The owner changes the list on the Sign-in and Access page, and it takes effect at once. People on it don't need an invite. The first sign-in ties a name to that Discord account, so nobody gets in by taking over an old username. Hours that listed people share can still be opened by anyone with the link.

The list isn't used when you run Cobalt for yourself: not without `COBALT_URL`, and not on `localhost` or over Tailscale. Cobalt counts a request as public if it is for the address in `COBALT_URL`, came through Tailscale Funnel, or was passed on by a proxy while `COBALT_URL` is set. `COBALT_SIGNUPS=open` turns the list off.

### On a server

`compose.yaml` runs Cobalt, a Cloudflare Tunnel and a daily backup on a Linux server with Docker. No ports are opened, and Caddy or anything else on the server is left alone.

1. Turn on sign-in and sign in once on this PC, as above. The server then already knows who the owner is.
2. Here, run `bun run pack --data`. It makes `cobalt-server.tar.gz` with the program and a copy of the stats, but not `.env`.
3. On the server: `mkdir -p ~/cobalt && tar xzf cobalt-server.tar.gz -C ~/cobalt && cd ~/cobalt && cp .env.example .env && chmod 600 .env`. Fill in `.env`.
4. In Cloudflare, make a tunnel and give it a published application: your hostname, to `http://127.0.0.1:4748`. Copy only the token from its install command into `.env`.
5. `docker compose up -d --build`. If your user ID on the server isn't 1000 (`id -u`), set `COBALT_UID` and `COBALT_GID` in `.env` first.
6. Get a new link code at the public address and give it to Cobalt Link on the macro PC. Then stop the Cobalt on this PC.

To update: `bun run pack` without `--data`, unpack it over the same folder, and run step 5 again. Backups are in `data/backups`, the last 7 days. They are on the same disk, so copy them elsewhere now and then.

## How it reads the log

- Lines only carry a time of day. The date comes from ability and gather deadlines further along the line.
- If the PC's clock is corrected while the macro runs, earlier lines are moved to match.
- A honey reading more than 10% away from the last one needs a second reading to agree with it.
- A drop in honey counts as spending, not negative income. A restart is a new session.
- Honey is credited to the last field visited, because most of it arrives at the hive afterwards.
- Private server links, tokens, webhooks, IP addresses and Windows user names are removed before anything is saved.

## Layout

| Path | What it does |
|---|---|
| `src/parser` | Turns log lines into sessions, honey, activity and events. No I/O. |
| `src/server` | Follows the log, stores to SQLite in `data/`, serves the page |
| `src/web` | The pages: React, Base UI, Tailwind. Icon sources are in `src/web/icons/SOURCES.md` |
| `link` | Cobalt Link, the program for the macro PC |

## From your other devices

    tailscale serve --bg --tcp=4747 tcp://127.0.0.1:4748

Then open `http://<this-pc>:4747`, or this PC's Tailscale IP with `:4747`, on any device in your tailnet. Port 4748 is where Cobalt listens for forwarded devices. The setting survives restarts, but Cobalt itself has to be running. `tailscale serve --tcp=4747 off` undoes it. The log folder can only be changed on this PC.

## Security

The server listens on this PC only, accepts other devices only through Tailscale or the address in `COBALT_URL`, and refuses requests from other websites. Sign-ins, link tokens and link codes are kept only as hashes. `COBALT_PORT` (Tailscale uses the port after it) and `COBALT_DATA` change the port and data folder.

## Credits

Cobalt is an unofficial fan project. It isn't affiliated with Bee Swarm Simulator or Revolution Macro. The game artwork belongs to Onett and Bee Swarm Simulator's other creators, and will be removed or replaced if they ask. `src/web/icons/SOURCES.md` lists where each icon came from.

## License

The code is under the [MIT license](LICENSE). That doesn't cover the game artwork, which belongs to its creators, or the fonts in `link/assets`, which have their own license in `FONT-LICENSE.txt`.
