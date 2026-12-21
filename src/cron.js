// CronScope Precision — cron expression parser + next-fire calculator.
// Zero dependencies. Node.js >= 18 (uses Intl for IANA time zones).
//
// Semantics (documented decisions, all covered by tests):
// - 5 fields: minute hour day-of-month month day-of-week.
//   Optional 6th leading field: seconds.
// - Aliases: @yearly @annually @monthly @weekly @daily @midnight @hourly.
// - DOM/DOW: standard cron OR semantics. When BOTH day-of-month and
//   day-of-week are restricted (not `*` and not `?`), a day matches if
//   EITHER matches. When only one is restricted, that one decides.
// - DST spring-forward gap: a wall time that does not exist is skipped
//   (the job fires at its next existing wall time, never shifted).
// - DST fall-back overlap: an ambiguous wall time fires ONCE, at its
//   first occurrence.
// - nextFires returns instants strictly after `from`.

export class CronError extends Error {
  constructor(message) {
    super(message);
    this.name = "CronError";
  }
}

const MONTH_NAMES = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};
const DOW_NAMES = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };

const ALIASES = {
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
};

const MAX_EXPR_LENGTH = 500;
const SEARCH_DAYS = 366 * 10 + 2; // 10-year horizon (covers Feb 29 cycles)

function fail(msg) {
  throw new CronError(msg);
}

// ---------- field parsing ----------

function parseValue(token, spec, fieldName) {
  if (/^\d+$/.test(token)) {
    const n = Number(token);
    if (n < spec.min || n > spec.max) {
      fail(`${fieldName}: value ${n} out of range ${spec.min}-${spec.max}`);
    }
    return n;
  }
  if (spec.names && /^[A-Za-z]{3}$/.test(token)) {
    const v = spec.names[token.toUpperCase()];
    if (v !== undefined) return v;
  }
  fail(`${fieldName}: invalid value "${token}"`);
}

function normalize(spec, n) {
  return spec.normalize ? spec.normalize(n) : n;
}

// Parses one comma-separated item into a Set of numbers.
// Returns null if the item is a special form handled by the caller.
function parseItem(item, spec, fieldName) {
  if (item === "") fail(`${fieldName}: empty list item`);
  const slash = item.split("/");
  if (slash.length > 2) fail(`${fieldName}: invalid step syntax "${item}"`);
  const [base, stepStr] = slash;
  let step = 1;
  if (stepStr !== undefined) {
    if (!/^\d+$/.test(stepStr)) fail(`${fieldName}: invalid step "${stepStr}"`);
    step = Number(stepStr);
    if (step === 0) fail(`${fieldName}: step must be at least 1`);
    if (step > 10000) fail(`${fieldName}: step too large`);
  }
  let lo, hi;
  if (base === "*") {
    lo = spec.min;
    hi = spec.max;
  } else if (base.includes("-")) {
    const parts = base.split("-");
    if (parts.length !== 2 || parts[0] === "" || parts[1] === "") {
      fail(`${fieldName}: invalid range "${base}"`);
    }
    lo = parseValue(parts[0], spec, fieldName);
    hi = parseValue(parts[1], spec, fieldName);
    if (lo > hi) fail(`${fieldName}: range start ${lo} greater than end ${hi}`);
  } else {
    lo = parseValue(base, spec, fieldName);
    hi = stepStr !== undefined ? spec.max : lo; // "2/5" means 2-max/5
  }
  const out = new Set();
  for (let v = lo; v <= hi; v += step) out.add(normalize(spec, v));
  return out;
}

function parseNumericField(text, spec, fieldName) {
  const values = new Set();
  for (const item of text.split(",")) {
    for (const v of parseItem(item, spec, fieldName)) values.add(v);
  }
  return [...values].sort((a, b) => a - b);
}

// Day-of-month field: numbers, *, ?, L, L-n, nW, LW.
function parseDomField(text) {
  if (text === "*" || text === "?") return { restricted: false, days: null, specials: [] };
  const days = new Set();
  const specials = [];
  for (const raw of text.split(",")) {
    const item = raw.toUpperCase();
    if (item === "") fail("day-of-month: empty list item");
    let m;
    if (item === "L") {
      specials.push({ type: "last", offset: 0 });
    } else if ((m = /^L-(\d+)$/.exec(item))) {
      const offset = Number(m[1]);
      if (offset > 30) fail("day-of-month: L offset too large");
      specials.push({ type: "last", offset });
    } else if (item === "LW") {
      specials.push({ type: "lastWeekday" });
    } else if ((m = /^(\d+)W$/.exec(item))) {
      const day = Number(m[1]);
      if (day < 1 || day > 31) fail(`day-of-month: W day ${day} out of range 1-31`);
      specials.push({ type: "nearestWeekday", day });
    } else {
      for (const v of parseItem(item, { min: 1, max: 31 }, "day-of-month")) days.add(v);
    }
  }
  return { restricted: true, days, specials };
}

// Day-of-week field: numbers/names, *, ?, xL (last x of month), x#n (nth x).
function parseDowField(text) {
  if (text === "*" || text === "?") return { restricted: false, days: null, specials: [] };
  const spec = { min: 0, max: 7, names: DOW_NAMES, normalize: (n) => n % 7 };
  const days = new Set();
  const specials = [];
  for (const raw of text.split(",")) {
    const item = raw.toUpperCase();
    if (item === "") fail("day-of-week: empty list item");
    let m;
    if ((m = /^([A-Z]{3}|\d)L$/.exec(item))) {
      specials.push({ type: "lastDow", dow: parseValue(m[1], spec, "day-of-week") % 7 });
    } else if ((m = /^([A-Z]{3}|\d)#(\d)$/.exec(item))) {
      const nth = Number(m[2]);
      if (nth < 1 || nth > 5) fail(`day-of-week: # occurrence ${nth} out of range 1-5`);
      specials.push({ type: "nthDow", dow: parseValue(m[1], spec, "day-of-week") % 7, nth });
    } else {
      for (const v of parseItem(item, spec, "day-of-week")) days.add(v);
    }
  }
  return { restricted: true, days, specials };
}

export function parseCron(expr) {
  if (typeof expr !== "string") fail("expression must be a string");
  if (expr.length > MAX_EXPR_LENGTH) fail(`expression too long (max ${MAX_EXPR_LENGTH} chars)`);
  if (/[\0-\x08\x0e-\x1f\x7f]/.test(expr)) fail("expression contains control characters");
  const trimmed = expr.trim();
  if (trimmed === "") fail("expression is empty");

  let text = trimmed;
  if (text.startsWith("@")) {
    const alias = ALIASES[text.toLowerCase()];
    if (!alias) fail(`unsupported alias "${text}"`);
    text = alias;
  }

  const fields = text.split(/\s+/);
  if (fields.length !== 5 && fields.length !== 6) {
    fail(`expected 5 or 6 fields, got ${fields.length}`);
  }
  const hasSeconds = fields.length === 6;
  const [secT, minT, hourT, domT, monT, dowT] = hasSeconds
    ? fields
    : ["0", ...fields];

  return {
    expression: trimmed,
    hasSeconds,
    seconds: parseNumericField(secT, { min: 0, max: 59 }, "second"),
    minutes: parseNumericField(minT, { min: 0, max: 59 }, "minute"),
    hours: parseNumericField(hourT, { min: 0, max: 23 }, "hour"),
    dom: parseDomField(domT),
    months: new Set(parseNumericField(monT, { min: 1, max: 12, names: MONTH_NAMES }, "month")),
    dow: parseDowField(dowT),
  };
}

// ---------- calendar matching ----------

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function domMatches(dom, year, month, day) {
  if (!dom.restricted) return true;
  if (dom.days.has(day)) return true;
  const dim = daysInMonth(year, month);
  for (const s of dom.specials) {
    if (s.type === "last" && day === dim - s.offset) return true;
    if (s.type === "lastWeekday") {
      let d = dim;
      while ([0, 6].includes(new Date(Date.UTC(year, month - 1, d)).getUTCDay())) d--;
      if (day === d) return true;
    }
    if (s.type === "nearestWeekday") {
      let d = Math.min(s.day, dim);
      const wd = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
      if (wd === 6) d = d === 1 ? d + 2 : d - 1; // Sat -> Fri (or Mon 3rd if 1st)
      else if (wd === 0) d = d === dim ? d - 2 : d + 1; // Sun -> Mon (or Fri if last)
      if (day === d) return true;
    }
  }
  return false;
}

function dowMatches(dow, year, month, day) {
  if (!dow.restricted) return true;
  const wd = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (dow.days.has(wd)) return true;
  const dim = daysInMonth(year, month);
  for (const s of dow.specials) {
    if (wd !== s.dow) continue;
    if (s.type === "lastDow" && day + 7 > dim) return true;
    if (s.type === "nthDow" && Math.ceil(day / 7) === s.nth) return true;
  }
  return false;
}

function dayMatches(parsed, year, month, day) {
  if (!parsed.months.has(month)) return false;
  const domR = parsed.dom.restricted;
  const dowR = parsed.dow.restricted;
  if (domR && dowR) {
    return domMatches(parsed.dom, year, month, day) || dowMatches(parsed.dow, year, month, day);
  }
  if (domR) return domMatches(parsed.dom, year, month, day);
  if (dowR) return dowMatches(parsed.dow, year, month, day);
  return true;
}

// Does a wall-clock date/time match? Exported for tests/reference checks.
export function matchesWall(parsed, { year, month, day, hour, minute, second }) {
  return (
    parsed.seconds.includes(second) &&
    parsed.minutes.includes(minute) &&
    parsed.hours.includes(hour) &&
    dayMatches(parsed, year, month, day)
  );
}

// ---------- time-zone conversion (Intl) ----------

const formatterCache = new Map();
function formatter(timeZone) {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    try {
      fmt = new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
      });
    } catch {
      fail(`unknown time zone "${timeZone}"`);
    }
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

function wallParts(instantMs, timeZone) {
  const parts = {};
  for (const p of formatter(timeZone).formatToParts(new Date(instantMs))) {
    if (p.type !== "literal") parts[p.type] = Number(p.value);
  }
  return {
    year: parts.year, month: parts.month, day: parts.day,
    hour: parts.hour % 24, minute: parts.minute, second: parts.second,
  };
}

function wallToMs({ year, month, day, hour, minute, second }) {
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

// Offset (wall - instant) in ms at a given instant.
function offsetAt(instantMs, timeZone) {
  const wall = wallToMs(wallParts(instantMs, timeZone));
  return wall - Math.floor(instantMs / 1000) * 1000;
}

// All instants whose wall time in `timeZone` equals wallMs.
// 0 in a DST gap, 1 normally, 2 in a fall-back overlap (sorted).
function wallToInstants(wallMs, timeZone) {
  if (timeZone === "UTC") return [wallMs];
  const found = new Set();
  const probes = [wallMs, wallMs - 3 * 3600e3, wallMs + 3 * 3600e3,
                  wallMs - 26 * 3600e3, wallMs + 26 * 3600e3];
  for (const probe of probes) {
    const candidate = wallMs - offsetAt(probe, timeZone);
    if (wallToMs(wallParts(candidate, timeZone)) === wallMs) found.add(candidate);
  }
  return [...found].sort((a, b) => a - b);
}

// ---------- next-fire search ----------

export function nextFires(expr, options = {}) {
  const parsed = typeof expr === "string" ? parseCron(expr) : expr;
  const from = options.from instanceof Date ? options.from : new Date(options.from ?? Date.now());
  if (Number.isNaN(from.getTime())) fail("invalid `from` date");
  const count = options.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > 1000) {
    fail("count must be an integer between 1 and 1000");
  }
  const timeZone = options.timeZone ?? "UTC";
  formatter(timeZone); // validate early

  const fromMs = from.getTime();
  const startWall = wallParts(fromMs, timeZone);
  // Start 2 wall-days early: fall-back can move the wall clock backwards,
  // and candidates are filtered by instant > from anyway.
  let cursor = Date.UTC(startWall.year, startWall.month - 1, startWall.day) - 2 * 86400e3;

  const results = [];
  for (let i = 0; i < SEARCH_DAYS && results.length < count; i++) {
    const d = new Date(cursor);
    const year = d.getUTCFullYear(), month = d.getUTCMonth() + 1, day = d.getUTCDate();
    cursor += 86400e3;
    if (!dayMatches(parsed, year, month, day)) continue;
    for (const hour of parsed.hours) {
      for (const minute of parsed.minutes) {
        for (const second of parsed.seconds) {
          const wallMs = Date.UTC(year, month - 1, day, hour, minute, second);
          const instants = wallToInstants(wallMs, timeZone);
          if (instants.length === 0) continue; // DST gap: skipped
          const instant = instants[0]; // overlap: first occurrence only
          if (instant > fromMs) {
            results.push(new Date(instant));
            if (results.length >= count) return results;
          }
        }
      }
    }
  }
  return results;
}

export function nextFire(expr, options = {}) {
  const [first] = nextFires(expr, { ...options, count: 1 });
  return first ?? null;
}
