# Cobalt design log

**Direction (assumed, not asked):** precise and technical, dark, dense. Chosen because it runs all day on a second screen. Change this line if you want something else.

**Idea:** a flight recorder for a blue hive. One time axis, every channel lined up on it.
**Signature moment:** the recorder. Honey rate, activity lanes and ability lanes share one crosshair.
**Rejected:** a wall of KPI cards.
**Feedback (2026-12-23):** the single page didn't work like the Revolution dashboard. It now follows that dashboard's structure (sidebar, accounts, hour report) in Cobalt's own look. See `PLAN.md`.

**Rules**
- Familjen Grotesk for words, Spline Sans Mono for numbers and times.
- Neutral blue-black chrome. Colour belongs to data only.
- Honey is always the pale line. Activity colours never mean anything else.
- Activity colours pass the colour-blind check on `#0c111d`, all pairs: gather `#3b6cf0`, convert `#cb8f12`, combat `#c03a86`, chores `#22a7b8`. Travel is grey. Down is red and hatched.
- Icons are filled Phosphor glyphs, never drawn from lines. Game things use Bee Swarm Simulator's own art (`src/web/icons`, sources in `SOURCES.md`), never emoji, always beside their name. Dark art gets a light outline on the dark theme.
- Light theme activity colours, checked on white: `#3b6cf0`, `#b87d0a`, `#a82a72`, `#1a9db0`.
- Buffs and abilities share one colour; each row is named, so colour carries nothing there.
- Estimates say they are estimates.

**Tokens:** `src/web/styles.css`
