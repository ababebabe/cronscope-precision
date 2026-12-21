# CronScope Precision

**Discipline: Precision** — Code Olympics Winter Championship 2026.

A zero-dependency Node.js cron expression parser and next-fire calculator
with IANA time-zone support and explicit DST semantics. Being right matters:
a scheduler that fires twice, never, or an hour off around a DST transition
is a production incident, so this project is built around a test suite that
pins down exactly those cases.

## Run the tests (one command)

```sh
node --test
```

Requires Node.js >= 18. No dependencies to install. 15 tests, including a
seeded fuzz run (300 random expressions) checked against a brute-force
minute-stepping reference.

## Use it

CLI:

```sh
node src/cli.js "*/15 9-17 * * MON-FRI" --from 2026-12-21T00:00:00Z --count 5 --tz Asia/Jakarta
# 2026-12-21T02:00:00.000Z  (21/12/2026, 09:00:00 GMT+7 Asia/Jakarta)
# 2026-12-21T02:15:00.000Z  (21/12/2026, 09:15:00 GMT+7 Asia/Jakarta)
# ...
```

Library:

```js
import { parseCron, nextFires, nextFire } from "./src/cron.js";

nextFires("30 2 * * *", {
  from: new Date("2026-03-08T00:00:00Z"),
  count: 2,
  timeZone: "America/New_York",
});
// 02:30 does not exist on 2026-03-08 (spring forward) -> skipped, not shifted
// [ 2026-03-09T06:30:00.000Z, 2026-03-10T06:30:00.000Z ]
```

Demo page: serve the folder (`npx serve .` or any static server) and open
`index.html` — it imports the same `src/cron.js` the tests exercise.

## Supported syntax

- 5 fields `minute hour day-of-month month day-of-week`, plus an optional
  leading seconds field (6 fields).
- `*`, lists `1,15`, ranges `9-17`, steps `*/15`, `9-17/2`, `2/5`
  (single value with step means value-to-max).
- Names `JAN`–`DEC`, `SUN`–`SAT` (case-insensitive), including in ranges
  and lists. Day-of-week `0` and `7` are both Sunday; `5-7` is Fri–Sun.
- `?` as "no specific value" in day-of-month / day-of-week.
- `L` last day of month, `L-3` three days before, `15W` nearest weekday to
  the 15th, `LW` last weekday of month.
- `5L` / `FRIL` last Friday of month, `1#3` third Monday of month.
- Aliases `@yearly @annually @monthly @weekly @daily @midnight @hourly`.
- Everything else is rejected with a specific error: out-of-range values,
  reversed ranges, step 0, unknown names, `@reboot`, wrong field count,
  control characters, expressions over 500 chars.

## Semantics decisions

- **DOM/DOW OR rule (standard cron):** when both day-of-month and
  day-of-week are restricted, a day matches if *either* matches. `?` and
  `*` count as unrestricted.
- **DST spring-forward gap:** a wall time that does not exist is skipped.
  The job fires at its next existing wall time; it is never shifted to a
  different wall time.
- **DST fall-back overlap:** an ambiguous wall time fires exactly once, at
  its first occurrence.
- **Strictly after:** results are instants strictly after `from`.
- **Impossible dates** (e.g. `0 0 30 2 *`) parse fine and simply never
  fire; search horizon is 10 years, then an empty result / clean CLI error.
- **Hostile input:** the CLI caps expression length (500) and `--count`
  (1–100), prints one `error: ...` line to stderr, exits 2, never prints a
  stack trace, never hangs.

## How it works

The search iterates wall-calendar days in the target zone (skipping
non-matching months/days without enumerating times), then converts each
candidate wall time to UTC instants via `Intl` offset probing. A wall time
that maps to zero instants is a DST gap (skipped); one that maps to two is
an overlap (first taken). This makes Feb-29-only schedules and 10-year
horizons effectively instant, with no minute-stepping.

## Edge cases covered by the test suite

- ~50 valid and ~65 invalid/hostile expressions (empty, huge, unicode,
  null bytes, negative/zero steps, reversed ranges, bad specials).
- DST gap and overlap in America/New_York and Europe/Berlin (2026).
- Leap years (Feb 29 across 2028/2032), month ends, `L`/`L-n`/`W`/`LW`,
  `xL`, `x#n` including a month with no 5th Monday.
- DOM/DOW OR semantics and `?` handling.
- Seeded fuzz: 300 random expressions vs a brute-force minute-stepping
  reference; 50 more checked for strictly increasing, all-matching fires.

## AI tools

Built with AI assistance (code generation and test drafting), then verified
by running the full suite and CLI examples above; the semantics decisions
and edge-case list are documented here so every behavior can be checked
against the tests.
