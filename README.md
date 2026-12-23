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
- **Graphs:** pick any recorded hour. Every chart shares one time axis, and its name opens a closer look. "Copy hour as CSV" gives you the readings.
- **Sessions:** one macro run from start to finish, with its event list.

`PLAN.md` has what comes next.

## Give it logs

- **By hand:** drop a `.log` file on the page.
- **Live:** "Set log folder" at the top right. A network path such as `\\<macro-pc>\MacroLog$` works. Cobalt checks every two seconds, reads only the new part, and never writes there.

The same log can be added twice without counting anything twice.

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
| `src/web` | The pages: React, Base UI, Tailwind. Icon credits are in `src/web/icons/LICENSE.txt` |

## From your other devices

    tailscale serve --bg --tcp=4747 tcp://127.0.0.1:4748

Then open `http://<this-pc>:4747`, or this PC's Tailscale IP with `:4747`, on any device in your tailnet. Port 4748 is where Cobalt listens for forwarded devices. The setting survives restarts, but Cobalt itself has to be running. `tailscale serve --tcp=4747 off` undoes it. The log folder can only be changed on this PC.

## Security

The server listens on this PC only, accepts other devices only through Tailscale, and refuses requests from other websites. `COBALT_PORT` (Tailscale uses the port after it) and `COBALT_DATA` change the port and data folder.
