#!/usr/bin/env node
// CronScope Precision CLI.
// Usage: node src/cli.js "<cron expr>" [--from ISO] [--count N] [--tz IANA]
import { nextFires, CronError } from "./cron.js";

const USAGE = `Usage: node src/cli.js "<cron expr>" [--from ISO] [--count N] [--tz IANA]
Example: node src/cli.js "*/15 9-17 * * MON-FRI" --from 2026-12-21T00:00:00Z --count 5 --tz Asia/Jakarta`;

function die(message) {
  process.stderr.write(`error: ${message}\n`);
  process.exit(2);
}

const args = process.argv.slice(2);
if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
  process.stdout.write(USAGE + "\n");
  process.exit(args.length === 0 ? 2 : 0);
}

const expr = args[0];
let from = new Date();
let count = 5;
let timeZone = "UTC";

for (let i = 1; i < args.length; i++) {
  const flag = args[i];
  const value = args[++i];
  if (value === undefined) die(`missing value for ${flag}`);
  if (flag === "--from") {
    from = new Date(value);
    if (Number.isNaN(from.getTime())) die(`invalid --from date "${value}"`);
  } else if (flag === "--count") {
    if (!/^\d+$/.test(value)) die(`invalid --count "${value}"`);
    count = Number(value);
    if (count < 1 || count > 100) die("--count must be between 1 and 100");
  } else if (flag === "--tz") {
    timeZone = value;
  } else {
    die(`unknown option "${flag}"\n${USAGE}`);
  }
}

try {
  const fires = nextFires(expr, { from, count, timeZone });
  if (fires.length === 0) die("no fire time within the next 10 years");
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    timeZoneName: "shortOffset",
  });
  for (const fire of fires) {
    process.stdout.write(`${fire.toISOString()}  (${fmt.format(fire)} ${timeZone})\n`);
  }
} catch (err) {
  if (err instanceof CronError) die(err.message);
  die("unexpected failure");
}
