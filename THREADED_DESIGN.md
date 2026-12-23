# Cobalt design log

**Direction (assumed, not asked):** precise and technical, dark, dense. Chosen because it runs all day on a second screen. Change this line if you want something else.

**Idea:** a flight recorder for a blue hive. One time axis, every channel lined up on it.
**Signature moment:** the recorder. Honey rate, activity lanes and ability lanes share one crosshair.
**Rejected:** a wall of KPI cards; separate charts per metric; a clone of the Revolution dashboard.

**Rules**
- Familjen Grotesk for words, Spline Sans Mono for numbers and times.
- Neutral blue-black chrome. Colour belongs to data only.
- Honey is always the pale line. Activity colours never mean anything else.
- Activity colours pass the colour-blind check on `#0c111d`, all pairs: gather `#3b6cf0`, convert `#cb8f12`, combat `#c03a86`, chores `#22a7b8`. Travel is grey. Down is red and hatched.
- Icons are filled Phosphor glyphs, never drawn from lines.
- Estimates say they are estimates.

**Tokens:** `src/web/styles.css`
