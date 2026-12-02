// Date and time helpers. Dates are ISO strings 'YYYY-MM-DD'; times and
// durations are whole minutes. No time zones: everything is local wall time.

export const MIN_PER_DAY = 1440;
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
export const MONTHS_SHORT = MONTHS.map((m) => m.slice(0, 3));
export const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function dayNum(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
}

export function fromDayNum(n) {
  return new Date(n * 86400000).toISOString().slice(0, 10);
}

export const addDays = (iso, k) => fromDayNum(dayNum(iso) + k);
export const weekday = (iso) => new Date(dayNum(iso) * 86400000).getUTCDay(); // 0 = Sunday
export const isWeekend = (iso) => weekday(iso) === 0 || weekday(iso) === 6;
export const dayOfMonth = (iso) => Number(iso.slice(8, 10));

export function daysInMonth(year, month1) {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

/** '09:00' or '9:00' -> 540. Returns null for empty input. */
export function parseTime(s) {
  if (s === null || s === undefined || s === '') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s).trim());
  if (!m) throw new Error(`Bad time "${s}" (expected hh:mm)`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) throw new Error(`Bad time "${s}"`);
  return h * 60 + min;
}

export const mod = (a, n) => ((a % n) + n) % n;

/** 1st, 2nd, 3rd, 4th … 11th, 12th, 13th … 21st, 22nd, 23rd … 31st */
export function ordinal(n) {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return n + ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
}

// ---------- display formatting ----------

const pad2 = (n) => String(n).padStart(2, '0');

/** Clock time of day: 510 -> '08:30' (pad) or '8:30'. */
export function fmtTime(min, { pad = true } = {}) {
  if (min === null || min === undefined) return '';
  if (min === MIN_PER_DAY) return '24:00'; // end of a turn split at month end
  const m = mod(min, MIN_PER_DAY);
  const h = Math.floor(m / 60);
  return `${pad ? pad2(h) : h}:${pad2(m % 60)}`;
}

/** Duration as [h]:mm: 7050 -> '117:30', -90 -> '-1:30'. */
export function fmtDur(min) {
  const sign = min < 0 ? '-' : '';
  const a = Math.abs(min);
  return `${sign}${Math.floor(a / 60)}:${pad2(a % 60)}`;
}

/** '2026-11-08' -> '08-Nov' */
export function fmtDayMon(iso) {
  return `${iso.slice(8, 10)}-${MONTHS_SHORT[Number(iso.slice(5, 7)) - 1]}`;
}

/** '2026-11-08' -> '8-Nov-2026' */
export function fmtClaimDate(iso) {
  return `${dayOfMonth(iso)}-${MONTHS_SHORT[Number(iso.slice(5, 7)) - 1]}-${iso.slice(0, 4)}`;
}

/** Leave days: 2 -> '2.0', 0.5 -> '0.5' */
export const fmtDays = (d) => d.toFixed(1);
