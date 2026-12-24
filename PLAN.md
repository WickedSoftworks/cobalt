# Plan: make Cobalt work like the Revolution dashboard

Based on a walk through dashboard.revolutionmacro.com on 2026-12-23, first without Pro and then during
the owner's free trial, which opened the locked pages.

Cobalt uses its own name, artwork, code and data (the macro's log). Nothing is taken from
Revolution's servers and its Pro lock is not touched.

## What their dashboard has

| Page | What it does | Access | In Cobalt |
|---|---|---|---|
| Overview | Total honey, balloon honey, average per balloon; time macroed split by activity; sessions, average length, recent crashes; planters harvested; account status and last heard | Free | Build |
| My Analytics | Per account. Honey, honey/hour, active time, sessions; planters by type and by field, each row expanding into the other; honeymaking breakdown; nectar time; kills by bug and field; quests by giver; tokens | Free; its lower part (likely kills, quests, tokens) is covered by the trial notice | Built, except tokens; nectar is estimated |
| Graphs | 24-hour honey chart that picks an hour, previous/next day, local time toggle; hour report (below); copy hour as CSV; share; open in Explore | Latest hour free, older hours Pro | Build, every hour open |
| Live | Status, honey, pollen and nectar now; this hour's charts; the log | Pro | Built, except pollen |
| Fleet Activity | Every running account, with the honey each made minute by minute over the past hour | Pro | Built |
| Explore | Honey by day for 1 to 90 days, compared with the period before; kills, quests, tokens, planters, buffs and fields, each with a detail view; sessions | Pro | Built, except tokens and most buffs |
| Shared Links | List of shared hours; anyone with the link can open one | Free | Built |
| Global Analytics | My Analytics totals for all users | Free | Can't: needs everyone's data. "All accounts" totals instead |
| Macro Accounts | Up to 3 named profiles; status, rename, delete | Free | Build, no limit |
| Remote Control | Controls a macro that has it switched on | Free | Link to theirs |
| Downloads, Giveaways, Mobile Beta, Group Finder, Gift Keys, Linked Accounts, Registered Devices | Their product and community | Mixed | Skip |

Everywhere: grouped collapsible sidebar, breadcrumbs, account switcher, light/dark.

### The hour report (Graphs)

- Summary strip: honey, per hour, active time; five nectar rings with the amount still filling; planters with field and growth; buff badges (Balloon Blessing, Mondo Chick, Wealth Clock, Bubble Bloat, Tide)
- Honey per second, coloured by gathering / converting / travelling / other
- Pollen, 0 to 100%
- One row per buff: Boost (red, blue, white), Focus, Haste, Bomb Combo, Balloon Aura, Inspire, Reindeer Fetch, Pollen Mark, Honey Mark, Melody, Bear Morph, Baby Love, Guiding, Flame Heat, Precision, Dark Flame, Precise Mark, Flame Fuel
- One row per ability, with counts
- Every chart opens a detail view with its own figures. Honey/sec: mean and max, earned, time split, rank among the last 24 hours. Planters: harvests, failures, type by field. Nectar: level and amount filling

## What the log can supply

| Data | In the log? |
|---|---|
| Honey (about every 15 s), sessions, activity, disconnects, stalls | Yes, already used |
| Balloons, planters, kills, collections, Haste, bear morph | Yes, already used |
| Ability triggers | Yes, already used |
| Pop Star stacks (about 7,000 readings in the sample) | Yes, not used yet |
| Field and quest giver for each kill (task lines) | Yes, not used yet |
| Quest names, requirements and some progress | Yes, not used yet |
| Bag full and conversion moments | Yes, but not a pollen percentage |
| Nectar levels | **No**, but estimated from planters since 2026-12-23 |
| Pollen percentage | **No** |
| Boost, Focus, Bomb Combo, Inspire, marks, blessings and other buffs | **No** |
| Tokens collected | **No**, only some movements toward tokens |

Charts with no data are left out until phase 6. They never show made-up values.

## Phases

1. **Shape. Done 2026-12-23.** Sidebar, breadcrumbs, routes, phone menu, light/dark. Accounts: name them, assign logs to them, switch between them. Overview and My Analytics.
   *Done when* totals for the sample session still equal 13,099,189,569,489 and match on both pages.
2. **Graphs. Done 2026-12-23.** Left out: the local/UTC switch (times are always local).
   24-hour picker, hour report, honey per second coloured by activity, Haste, bear and Pop Star rows, ability rows with counts, detail views with rank, CSV copy. The current recorder stays as the session view.
   *Done when* the hours of a session add up to its total.
3. **Live, Fleet, alerts. Done 2026-12-23.** Alerts show in Cobalt and as browser notifications. Not built: alerts sent to Discord. Cobalt Link (built 2026-12-23) brings the logs in from each macro PC, and Discord sign-in is ready. Invites, a people list and signed-in browsers were added 2026-12-24 (Sign-in and Access page). Minute-by-minute last hour per account, several log folders at once, and a disconnect or no-progress alert.
   *Done when* an alert fires on a replay of the 2:52 PM outage.
4. **Explore. Done 2026-12-23.** Any number by hour or day, for 24 hours to 90 days, against the period before. "See over time" lands here. Left out: Haste and Pop Star stacks over time.
5. **Extras.** Shared hour links: done 2026-12-23. Still open: a timers page for planters and collections.
6. **Missing data (optional).** A small reader on the macro PC that takes nectar, pollen and buffs from the game window. Needs testing on that PC so it doesn't disturb the macro. The macro's Discord reports may be a simpler source; check a sample first.

## Look

Same structure and page names people already know from their dashboard, with Cobalt's colours and type.
Planters, fields, bugs and abilities get finished image icons, not line drawings, from sources we may use.
