# ATC overtime engine

Calculation engine for the duty roster, short leave and OT claim, built from `spec.csv` (copy in `test/fixtures/`). No screens yet.

- `src/engine.js`: `computeMonth(input)` returns per-day rows, the claim form (attendance list, section B, totals), the OT work register, short leave usage and warnings. Input shape is documented at the top of the file.
- `src/time.js`: date/time helpers and display formatting (`[h]:mm`, `08:30`, `8-Nov-2026`).
- `test/nov2026.test.js`: reproduces section 13 (13a–13h). Expected values are read from `spec.csv` itself.
- `test/oct2026-workbook.test.js`: October 2026 checked line by line against Rajitha's working workbook (`11_OT_November_2026.xlsx` on the Mac, which actually holds October's data). Per-day hours, short leave, leave, claim list, section B, register and totals all match.
- `test/rules.test.js`: rule cases neither month covers.

Run: `npm test` (Node 20+, no dependencies).

## The app

- `app/shell.html` (page and styles), `app/app.js` (screens), `app/sample.js` (example month).
- `npm run build` bundles everything into `dist/index.html`, one self-contained file to host or open on a phone. `dist/artifact.html` is the same page for the preview link.
- Screens: **Log** (jot down each turn), **Month** (leave, short leave, use extra turns as OT / roster change / mutual exchange), **Claim** (totals, Claim Form and OT Work Register, printed to A4 as PDF), **Setup** (first DAY turn, public holidays, your details, locations, backup).
- Data lives in the phone browser's local storage and never leaves it unless you export a backup.

## Choices made where the spec is silent

- Log entries are identified by id, so several extra turns per date work. "Use As" / "Replaces" are stored per extra turn, not per date.
- An OT turn that overlaps a rostered turn can only be an entry mistake (wrong date or times). It gets 0 hours, stays off the claim form and register, and shows the warning on that day.
- A second Day/Night entry on a date whose rostered turn already has a Roster entry is treated as Extra.
- RC/ME with no turn picked still counts its hours as normal hours, and the day shows "✗ Pick turn it replaces".
- "Accounted" for a worked day with short leave shows the final value, e.g. "✓ Worked + SL 1/2".

## Turns crossing month end (confirmed by Rajitha, 2-Dec-2026)

A turn that starts on the last day of the month is split at midnight. This month counts it up to 24:00; the next month counts the rest from 00:00 on the 1st, as OT if it was an OT turn, or as normal hours if it was a rostered duty (or RC/ME). Pass the whole log plus `previousMonth: { settings, monthEnd }` to `computeMonth`; the previous month is computed with its own roster cycle and its carry-over is added from 00:00 on the 1st. (The cycle can restart between months: September's 28th was a D turn, which doesn't line up with October's 3rd.) Without `previousMonth`, nothing is carried and a warning says so. No carry-over if that turn was on leave or replaced.

- Claim form / Section B: this month's row ends at 24:00; next month gets a 00:00 row on the 1st described "Continued from 30th" (duty) or "OT, continued from 30th".
- Register: "30 16:30 to 30 24:00" this month, "1 00:00 to 1 08:30" next month.
- Leave and short leave stay with the date the turn started on.
