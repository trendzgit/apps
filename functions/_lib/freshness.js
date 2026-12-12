// Is the dataset in B2 up to date? Pure functions, no I/O, easy to test.
//
// tejhq publishes each session's data between roughly 19:00 and 22:00 IST, so a
// session only becomes "expected" in our dataset from 22:30 IST onwards.

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 5.5 * 3_600_000; // India has no DST
const EXPECTED_FROM_IST_MINUTES = 22 * 60 + 30;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const isoDate = (date) => date.toISOString().slice(0, 10);
const isNonSession = (date, holidays) =>
  date.getUTCDay() === 0 || date.getUTCDay() === 6 || holidays.has(isoDate(date));

// Optional env NSE_HOLIDAYS="2026-12-25,2027-01-26" (weekday market holidays).
export function parseHolidays(value) {
  return new Set(String(value || "").split(/[\s,;]+/).filter((d) => ISO_DATE.test(d)));
}

// Latest session date (YYYY-MM-DD) whose data should be available by `now`.
export function expectedSession(now = new Date(), holidays = new Set()) {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  let day = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
  if (minutes < EXPECTED_FROM_IST_MINUTES) day = new Date(day.getTime() - DAY_MS);
  while (isNonSession(day, holidays)) day = new Date(day.getTime() - DAY_MS);
  return isoDate(day);
}

// Number of sessions after `lastBar` up to and including `expected`.
export function sessionsBehind(lastBar, expected, holidays = new Set()) {
  let day = new Date(`${lastBar}T00:00:00Z`);
  const end = new Date(`${expected}T00:00:00Z`);
  let behind = 0;
  for (let i = 0; i < 400 && day < end; i++) {
    day = new Date(day.getTime() + DAY_MS);
    if (!isNonSession(day, holidays)) behind++;
  }
  return behind;
}

// meta = serve/v1/meta.json written by pipeline/build_serving.py
export function assessFreshness(meta, now = new Date(), { holidays = new Set(), maxLagSessions = 0 } = {}) {
  const lastBar = meta?.last_bar_date;
  if (!ISO_DATE.test(lastBar || "")) {
    return { is_current: false, last_bar_date: lastBar ?? null, reason: "meta.json has no valid last_bar_date" };
  }
  const expected = expectedSession(now, holidays);
  const lag = sessionsBehind(lastBar, expected, holidays);
  // The pipeline records the newest session tejhq itself has published. If we hold all of it,
  // a short gap is a market holiday or an upstream delay, not a failure on our side.
  const upstream = ISO_DATE.test(meta?.upstream_trading_date || "") ? meta.upstream_trading_date : null;
  const matchesUpstream = upstream !== null && lastBar >= upstream;
  const isCurrent = lag <= maxLagSessions || (matchesUpstream && lag <= 2);
  return {
    is_current: isCurrent,
    last_bar_date: lastBar,
    expected_session: expected,
    lag_sessions: lag,
    matches_upstream: matchesUpstream,
  };
}
