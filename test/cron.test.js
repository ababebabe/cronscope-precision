import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCron, nextFires, nextFire, matchesWall, CronError } from "../src/cron.js";

const iso = (expr, from, count = 1, timeZone = "UTC") =>
  nextFires(expr, { from: new Date(from), count, timeZone }).map((d) => d.toISOString());

// ---------- parsing: valid ----------
test("valid expressions parse", () => {
  const valid = [
    "* * * * *", "*/15 9-17 * * MON-FRI", "0 0 29 2 *", "0 0 L * *",
    "0 0 L-3 * *", "0 0 15W * *", "0 0 LW * *", "0 0 * * 5L",
    "0 0 * * FRIL", "0 0 * * 1#3", "0 0 ? * MON", "0 0 1 * ?",
    "30 4 1,15 * 5", "0 0 * JAN-MAR *", "0 0 * * 0", "0 0 * * 7",
    "0 0 * * 5-7", "2/5 * * * *", "0-30/10 * * * *", "*/1 * * * *",
    "0 0 1 jan *", "0 0 * * mon-fri", "  0   0  *  *  *  ",
    "0\t0\t*\t*\t*", "15 14 1 * *", "0 22 * * 1-5", "23 0-20/2 * * *",
    "5 4 * * sun", "0 0,12 1 */2 *", "0 4 8-14 * *", "0 0 1,15,L * *",
    "0 0 * * MON,WED,FRI", "0 0 * * 1#1,5#3", "*/20 * * * *",
    "0 0 31 12 *", "59 23 31 12 6", "0 0 * * SAT,SUN",
    "30 * * * * *", "*/10 * * * * *", "0 0 12 * * ?", // 6-field seconds
    "@daily", "@midnight", "@hourly", "@weekly", "@monthly",
    "@yearly", "@annually", "@DAILY",
  ];
  for (const expr of valid) assert.doesNotThrow(() => parseCron(expr), expr);
});

// ---------- parsing: invalid / hostile ----------
test("invalid expressions throw CronError", () => {
  const invalid = [
    "", "   ", "* * * *", "* * * * * * *", "60 * * * *", "* 24 * * *",
    "* * 0 * *", "* * 32 * *", "* * * 0 *", "* * * 13 *", "* * * * 8",
    "*/0 * * * *", "*/-1 * * * *", "*/x * * * *", "5-2 * * * *",
    "a b c d e", "0 0 * FOO *", "0 0 * * FOO", "0 0 * JANUARY *",
    "0 0 * * MONDAY", "@reboot", "@every 5m", "@unknown", "@daily extra",
    "0 0 ? ? *", "? * * * *", "0 ? * * *", "0 0 * ? *",
    "0 0 L-31 * *", "0 0 0W * *", "0 0 32W * *", "0 0 W * *",
    "0 0 * * L", "0 0 * * 1#0", "0 0 * * 1#6", "0 0 * * #3",
    "0 0 * * 8L", "1,,2 * * * *", ",1 * * * *", "1, * * * *",
    "1- * * * *", "-5 * * * *", "1/2/3 * * * *", "1//2 * * * *",
    "0 0 * * FRI-MON", "0 0 * DEC-JAN *", "999999999999 * * * *",
    "0 0 * * *\0", "💥 * * * *", "0 0 * * MON#", "0 0 * * MON#x",
    "0 0 15W-20 * *", "0 0 L/2 * *", "*/99999 * * * *",
    "0 0 * * 1#3#2", "0.5 * * * *", "+5 * * * *", "0x10 * * * *",
    "0 0 * * 5L-6L", null, undefined, 42, {}, [],
    "x".repeat(501), "* ".repeat(300),
  ];
  for (const expr of invalid) {
    assert.throws(() => parseCron(expr), CronError, JSON.stringify(expr));
  }
});

// ---------- basic next-fire ----------
test("basic next fires (UTC)", () => {
  assert.deepEqual(iso("* * * * *", "2026-12-21T10:00:30Z"), ["2026-12-21T10:01:00.000Z"]);
  assert.deepEqual(iso("*/15 * * * *", "2026-12-21T10:07:00Z", 3),
    ["2026-12-21T10:15:00.000Z", "2026-12-21T10:30:00.000Z", "2026-12-21T10:45:00.000Z"]);
  // strictly after `from`
  assert.deepEqual(iso("0 12 * * *", "2026-12-21T12:00:00Z"), ["2026-12-22T12:00:00.000Z"]);
  assert.deepEqual(iso("0 0 1 1 *", "2026-12-21T00:00:00Z"), ["2027-01-01T00:00:00.000Z"]);
  assert.deepEqual(iso("30 4 1,15 * *", "2026-12-21T00:00:00Z"), ["2027-01-01T04:30:00.000Z"]);
  assert.deepEqual(iso("@hourly", "2026-12-21T10:30:00Z"), ["2026-12-21T11:00:00.000Z"]);
  assert.deepEqual(iso("@weekly", "2026-12-21T00:00:00Z"), ["2026-12-27T00:00:00.000Z"]); // Sunday
  assert.deepEqual(iso("0 9-17/2 * * *", "2026-12-21T10:00:00Z", 3),
    ["2026-12-21T11:00:00.000Z", "2026-12-21T13:00:00.000Z", "2026-12-21T15:00:00.000Z"]);
  assert.deepEqual(iso("2/20 * * * *", "2026-12-21T10:00:00Z", 3),
    ["2026-12-21T10:02:00.000Z", "2026-12-21T10:22:00.000Z", "2026-12-21T10:42:00.000Z"]);
});

test("seconds field (6-field)", () => {
  assert.deepEqual(iso("30 * * * * *", "2026-12-21T10:00:00Z"), ["2026-12-21T10:00:30.000Z"]);
  assert.deepEqual(iso("*/20 * * * * *", "2026-12-21T10:00:07Z", 3),
    ["2026-12-21T10:00:20.000Z", "2026-12-21T10:00:40.000Z", "2026-12-21T10:01:00.000Z"]);
});

test("weekday names and ranges", () => {
  // 2026-12-21 is a Monday
  assert.deepEqual(iso("0 9 * * MON-FRI", "2026-12-25T10:00:00Z"), ["2026-12-28T09:00:00.000Z"]);
  assert.deepEqual(iso("0 9 * * SAT,SUN", "2026-12-21T00:00:00Z"), ["2026-12-26T09:00:00.000Z"]);
  assert.deepEqual(iso("0 0 * * 7", "2026-12-21T00:00:00Z"), ["2026-12-27T00:00:00.000Z"]);
  assert.deepEqual(iso("0 0 * * 5-7", "2026-12-24T00:00:00Z", 3),
    ["2026-12-25T00:00:00.000Z", "2026-12-26T00:00:00.000Z", "2026-12-27T00:00:00.000Z"]);
});

test("DOM/DOW OR semantics", () => {
  // 1st of month OR Monday: from Tue 2026-12-22, next Monday is 28th, before Jan 1
  assert.deepEqual(iso("0 0 1 * MON", "2026-12-22T00:00:00Z"), ["2026-12-28T00:00:00.000Z"]);
  // only DOM restricted
  assert.deepEqual(iso("0 0 1 * *", "2026-12-22T00:00:00Z"), ["2027-01-01T00:00:00.000Z"]);
  // only DOW restricted
  assert.deepEqual(iso("0 0 * * MON", "2026-12-22T00:00:00Z"), ["2026-12-28T00:00:00.000Z"]);
  // ? counts as unrestricted
  assert.deepEqual(iso("0 0 ? * MON", "2026-12-22T00:00:00Z"), ["2026-12-28T00:00:00.000Z"]);
  assert.deepEqual(iso("0 0 1 * ?", "2026-12-22T00:00:00Z"), ["2027-01-01T00:00:00.000Z"]);
});

test("leap year and month ends", () => {
  assert.deepEqual(iso("0 0 29 2 *", "2026-01-01T00:00:00Z"), ["2028-02-29T00:00:00.000Z"]);
  assert.deepEqual(iso("0 0 29 2 *", "2028-02-29T00:00:00Z"), ["2032-02-29T00:00:00.000Z"]);
  assert.deepEqual(iso("0 0 31 * *", "2026-02-01T00:00:00Z"), ["2026-03-31T00:00:00.000Z"]);
  assert.deepEqual(iso("0 0 L * *", "2026-02-01T00:00:00Z"), ["2026-02-28T00:00:00.000Z"]);
  assert.deepEqual(iso("0 0 L * *", "2028-02-01T00:00:00Z"), ["2028-02-29T00:00:00.000Z"]);
  assert.deepEqual(iso("0 0 L-1 * *", "2026-12-01T00:00:00Z"), ["2026-12-30T00:00:00.000Z"]);
  assert.deepEqual(iso("0 0 30 2 *", "2026-01-01T00:00:00Z"), []); // never fires
  assert.equal(nextFire("0 0 30 2 *", { from: new Date("2026-01-01T00:00:00Z") }), null);
});

test("W, LW, xL, x#n specials", () => {
  // 2026-08-01 is a Saturday -> 1W fires Mon 2026-08-03
  assert.deepEqual(iso("0 0 1W 8 *", "2026-07-01T00:00:00Z"), ["2026-08-03T00:00:00.000Z"]);
  // 2026-11-15 is a Sunday -> 15W fires Mon 16th
  assert.deepEqual(iso("0 0 15W 11 *", "2026-10-01T00:00:00Z"), ["2026-11-16T00:00:00.000Z"]);
  // last weekday of Dec 2026 (31st is Thursday)
  assert.deepEqual(iso("0 0 LW 12 *", "2026-12-01T00:00:00Z"), ["2026-12-31T00:00:00.000Z"]);
  // last Friday of Dec 2026 = 25th
  assert.deepEqual(iso("0 0 * * 5L", "2026-12-01T00:00:00Z"), ["2026-12-25T00:00:00.000Z"]);
  assert.deepEqual(iso("0 0 * * FRIL", "2026-12-01T00:00:00Z"), ["2026-12-25T00:00:00.000Z"]);
  // 3rd Monday of Dec 2026 = 21st
  assert.deepEqual(iso("0 0 * * 1#3", "2026-12-01T00:00:00Z"), ["2026-12-21T00:00:00.000Z"]);
  // 5th Monday: Dec 2026 has none (Mondays 7,14,21,28) -> Mar 2027 (1,8,15,22,29)
  assert.deepEqual(iso("0 0 * * 1#5", "2026-12-01T00:00:00Z"), ["2027-03-29T00:00:00.000Z"]);
});

// ---------- time zones & DST ----------
test("fixed-offset zone Asia/Jakarta", () => {
  // 09:00 Jakarta = 02:00 UTC
  assert.deepEqual(iso("0 9 * * *", "2026-12-21T00:00:00Z", 1, "Asia/Jakarta"),
    ["2026-12-21T02:00:00.000Z"]);
  assert.deepEqual(iso("0 0 * * *", "2026-12-21T16:59:00Z", 1, "Asia/Jakarta"),
    ["2026-12-21T17:00:00.000Z"]);
});

test("DST spring-forward gap is skipped (America/New_York 2026-03-08)", () => {
  // 02:30 does not exist on Mar 8; next is Mar 9 02:30 EDT = 06:30Z
  assert.deepEqual(iso("30 2 * * *", "2026-03-08T00:00:00Z", 1, "America/New_York"),
    ["2026-03-09T06:30:00.000Z"]);
  // day before: Mar 7 02:30 EST = 07:30Z
  assert.deepEqual(iso("30 2 * * *", "2026-03-07T00:00:00Z", 2, "America/New_York"),
    ["2026-03-07T07:30:00.000Z", "2026-03-09T06:30:00.000Z"]);
});

test("DST fall-back overlap fires once at first occurrence (America/New_York 2026-11-01)", () => {
  // 01:30 occurs twice; first is EDT (UTC-4) = 05:30Z. Next day EST = 06:30Z.
  assert.deepEqual(iso("30 1 * * *", "2026-11-01T00:00:00Z", 2, "America/New_York"),
    ["2026-11-01T05:30:00.000Z", "2026-11-02T06:30:00.000Z"]);
});

test("DST Europe/Berlin 2026", () => {
  // Mar 29 02:30 does not exist -> Mar 30 02:30 CEST = 00:30Z
  assert.deepEqual(iso("30 2 * * *", "2026-03-29T00:00:00Z", 1, "Europe/Berlin"),
    ["2026-03-30T00:30:00.000Z"]);
  // Oct 25 02:30 ambiguous; first is CEST (UTC+2) = 00:30Z
  assert.deepEqual(iso("30 2 * * *", "2026-10-25T00:00:00Z", 2, "Europe/Berlin"),
    ["2026-10-25T00:30:00.000Z", "2026-10-26T01:30:00.000Z"]);
});

test("unknown time zone and bad options throw", () => {
  assert.throws(() => nextFires("* * * * *", { timeZone: "Mars/Olympus" }), CronError);
  assert.throws(() => nextFires("* * * * *", { count: 0 }), CronError);
  assert.throws(() => nextFires("* * * * *", { count: 1001 }), CronError);
  assert.throws(() => nextFires("* * * * *", { count: 2.5 }), CronError);
  assert.throws(() => nextFires("* * * * *", { from: new Date("junk") }), CronError);
});

// ---------- fuzz vs brute-force minute stepping (UTC, seeded) ----------
// Reference: step minute by minute, test wall match directly. This checks
// the day-skipping search algorithm against naive enumeration.
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomExpr(rand) {
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const minute = pick(["*", "*/5", "*/17", "0", "30", "1,15,45", "10-20", "7/13"]);
  const hour = pick(["*", "*/6", "0", "9-17", "23", "0,12"]);
  const dom = pick(["*", "*", "1", "15", "L", "1,15", "28", "*/3"]);
  const month = pick(["*", "*", "1", "2", "JAN-MAR", "12"]);
  const dow = pick(["*", "*", "MON-FRI", "0", "6", "1#2", "5L"]);
  return `${minute} ${hour} ${dom} ${month} ${dow}`;
}

function bruteForceNext(parsed, fromMs, maxMinutes) {
  let t = Math.floor(fromMs / 60000) * 60000 + 60000;
  for (let i = 0; i < maxMinutes; i++, t += 60000) {
    const d = new Date(t);
    if (matchesWall(parsed, {
      year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
      hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: 0,
    })) return t;
  }
  return null;
}

test("fuzz: search agrees with brute-force minute stepping (300 seeded cases)", () => {
  const rand = mulberry32(20261221);
  let compared = 0;
  for (let i = 0; i < 300; i++) {
    const expr = randomExpr(rand);
    const from = Date.UTC(2026, Math.floor(rand() * 12), 1 + Math.floor(rand() * 28),
      Math.floor(rand() * 24), Math.floor(rand() * 60));
    const parsed = parseCron(expr);
    const expected = bruteForceNext(parsed, from, 60 * 24 * 400); // 400 days
    const [actual] = nextFires(parsed, { from: new Date(from), count: 1 });
    if (expected === null) continue; // rarer than 400 days; search horizon is longer
    assert.equal(actual?.getTime(), expected, `${expr} from ${new Date(from).toISOString()}`);
    compared++;
  }
  assert.ok(compared >= 250, `only ${compared} cases compared`);
});

test("fuzz: consecutive fires are strictly increasing and all match", () => {
  const rand = mulberry32(42);
  for (let i = 0; i < 50; i++) {
    const expr = randomExpr(rand);
    const parsed = parseCron(expr);
    const fires = nextFires(parsed, { from: new Date("2026-06-15T12:34:56Z"), count: 20 });
    for (let j = 1; j < fires.length; j++) {
      assert.ok(fires[j] > fires[j - 1], expr);
    }
    for (const f of fires) {
      assert.ok(matchesWall(parsed, {
        year: f.getUTCFullYear(), month: f.getUTCMonth() + 1, day: f.getUTCDate(),
        hour: f.getUTCHours(), minute: f.getUTCMinutes(), second: f.getUTCSeconds(),
      }), `${expr} @ ${f.toISOString()}`);
    }
  }
});
