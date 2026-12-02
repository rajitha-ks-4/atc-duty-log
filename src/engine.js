// Monthly attendance / overtime engine. Implements spec.csv sections 2–11.
// Pure functions: no storage, no DOM. All durations are minutes.
//
// Input shape (test/spec-loader.js builds the November 2026 example from spec.csv).
// Pass the whole log. To carry last month's final turn past midnight into this
// month, also pass previousMonth: { settings, monthEnd } for last month.
// {
//   settings: {
//     firstDayTurn: '2026-11-04',          // any D turn date in the month
//     publicHolidays: ['2026-11-24'],
//     employee: { name, epfNo, designation, costCenter, salaryScale },
//     locations: { 'Approach Control Center': 'ATC duties at CACC', ... },
//     otDefaults: { description: 'ATC duties at CACC', reason: 'Staff shortage' },
//     asOf: '2026-12-02',                  // "today", for the past/future accounted check
//   },
//   log: [ { id, date, turn: 'Day'|'Night'|'Other', actualOn, actualOff,
//            location, reason, remarks } ],
//   monthEnd: {
//     days:   { '2026-11-13': { absent: 'Leave'|'Off', slOverride: 'SL'|'SL 1/2'|'1/2 Day'|'None' } },
//     extras: { <log entry id>: { useAs: 'OT'|'RC'|'ME'|'', replaces: '2026-11-25' } },
//   },
//   previousMonth: { settings, monthEnd },   // optional, for the month-end carry-over
// }

import {
  MIN_PER_DAY, MONTHS, WEEKDAYS_SHORT, addDays, dayNum, dayOfMonth, daysInMonth,
  fmtDayMon, fmtDur, fmtTime, isWeekend, mod, ordinal, parseTime, weekday,
} from './time.js';

export const SHIFTS = {
  D: { on: 8 * 60 + 30, len: 8 * 60 },   // 08:30–16:30
  N: { on: 16 * 60 + 30, len: 16 * 60 }, // 16:30–08:30 next day
};
const TURN_TO_SHIFT = { Day: 'D', Night: 'N' };
const SHIFT_TO_TURN = { D: 'Day', N: 'Night' };
export const NORMAL_DAY_MIN = 8 * 60;
const CYCLE = ['D', 'N', 'Off', 'Off'];

export const SL_LIMITS = { halfMaxMin: 30, fullMaxMin: 90, maxFull: 2, maxHalf: 3 };
export const LEAVE_DAYS = { D: 1, N: 2, halfDay: 0.5 };
export const DEFAULT_LOCATION = 'Approach Control Center';
export const OVERLAP_WARNING = "Overlaps your rostered turn – that part can't be OT";

const USE_AS_LABEL = { OT: 'OT', RC: 'Roster Change', ME: 'Mutual Exchange' };

/** Section 3: position in the D, N, Off, Off cycle (works before firstDay too). */
export function cycleTurn(firstDay, date) {
  return CYCLE[mod(dayNum(date) - dayNum(firstDay), 4)];
}

/** Normalise 'Roster Change' / 'rc' / 'Mutual Exchange' / '' to 'RC' | 'ME' | 'OT'. */
export function normaliseUseAs(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (s === '' || s === 'ot') return 'OT';
  if (s === 'rc' || s === 'roster change') return 'RC';
  if (s === 'me' || s === 'mutual exchange') return 'ME';
  throw new Error(`Unknown "Use As" value "${v}"`);
}

/** Section 5: short leave allocation for one date given what earlier dates used. */
export function autoShortLeave(shortMin, fu, ha) {
  if (shortMin <= 0) return null;
  if (shortMin <= SL_LIMITS.halfMaxMin) {
    return ha < SL_LIMITS.maxHalf && fu < SL_LIMITS.maxFull ? 'SL 1/2' : '1/2 Day';
  }
  if (shortMin <= SL_LIMITS.fullMaxMin) {
    return fu < SL_LIMITS.maxFull && (fu + 1 < SL_LIMITS.maxFull || ha === 0) ? 'SL' : '1/2 Day';
  }
  return '1/2 Day';
}

export function slAllowance(full, half) {
  const exceeded = full > SL_LIMITS.maxFull || half > SL_LIMITS.maxHalf
    || (full === SL_LIMITS.maxFull && half > 0);
  return exceeded ? 'EXCEEDED' : 'OK';
}

function overlapMin(a0, a1, b0, b1) {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

export function computeMonth(input) {
  const { settings, log = [], monthEnd = {} } = input;
  const dayInputs = monthEnd.days || {};
  const extraInputs = monthEnd.extras || {};
  const holidays = new Set(settings.publicHolidays || []);
  const locations = settings.locations || {};
  const otDefaults = settings.otDefaults || { description: 'ATC duties at CACC', reason: 'Staff shortage' };
  const firstDay = settings.firstDayTurn;
  const warnings = [];

  // ---- month bounds (section 2) ----
  const year = Number(firstDay.slice(0, 4));
  const month1 = Number(firstDay.slice(5, 7));
  const nDays = daysInMonth(year, month1);
  const monthStart = `${firstDay.slice(0, 7)}-01`;
  const dates = Array.from({ length: nDays }, (_, i) => addDays(monthStart, i));
  const lastDate = dates[nDays - 1];
  const prevLast = addDays(monthStart, -1);              // last day of previous month
  const inMonth = (d) => d >= monthStart && d <= lastDate;
  // Month boundaries in absolute minutes. A turn crossing either boundary is split
  // at midnight: each month counts only the part inside it (Rajitha, 2-Dec-2026).
  const mStart = dayNum(monthStart) * MIN_PER_DAY;
  const mEnd = (dayNum(lastDate) + 1) * MIN_PER_DAY;
  const clip = (start, end) => {
    const s = Math.max(start, mStart);
    const e = Math.min(end, mEnd);
    return e > s ? { start: s, end: e, minutes: e - s } : null;
  };

  // ---- roster (section 3): Absent = 'Off' removes the turn everywhere ----
  const absentOf = (d) => dayInputs[d]?.absent || '';
  // The cycle can restart between months, so dates before this month use the
  // previous month's first DAY turn when it is given.
  const prevFirstDay = input.previousMonth?.settings?.firstDayTurn || firstDay;
  const rosteredTurn = (d) => (absentOf(d) === 'Off' ? 'Off' : cycleTurn(d < monthStart ? prevFirstDay : firstDay, d));
  const rosterInterval = (d) => {
    const t = rosteredTurn(d);
    if (!SHIFTS[t]) return null;
    const start = dayNum(d) * MIN_PER_DAY + SHIFTS[t].on;
    return [start, start + SHIFTS[t].len];
  };

  // ---- daily log (section 4) ----
  const rosterEntryByDate = new Map();
  const entries = log
    .filter((e) => inMonth(e.date))
    .map((e) => {
      const shift = TURN_TO_SHIFT[e.turn];
      if (!shift && e.turn !== 'Other') throw new Error(`Entry ${e.id}: unknown turn "${e.turn}"`);
      const std = shift ? SHIFTS[shift] : null;
      const actualOn = parseTime(e.actualOn);
      const actualOff = parseTime(e.actualOff);
      if (!std && (actualOn === null || actualOff === null)) {
        throw new Error(`Entry ${e.id}: an 'Other' turn needs both times`);
      }
      const signOn = actualOn ?? std.on;
      const signOff = actualOff ?? mod(std.on + std.len, MIN_PER_DAY);
      let dur = signOff - signOn;
      if (dur <= 0) dur += MIN_PER_DAY;
      const start = dayNum(e.date) * MIN_PER_DAY + signOn;
      const end = start + dur;

      let type = shift && rosteredTurn(e.date) === shift ? 'Roster' : 'Extra';
      if (type === 'Roster') {
        if (rosterEntryByDate.has(e.date)) type = 'Extra'; // a second entry for the same duty is extra
        else rosterEntryByDate.set(e.date, e.id);
      }

      let overlap = 0;
      for (const k of [-1, 0, 1]) {
        const iv = rosterInterval(addDays(e.date, k));
        if (iv) overlap += overlapMin(start, end, iv[0], iv[1]);
      }

      return {
        id: e.id, date: e.date, turn: e.turn, shift: shift || null,
        signOn, signOff, start, end, minutes: dur, type,
        location: e.location || DEFAULT_LOCATION,
        reason: e.reason || '', remarks: e.remarks || '',
        overlapMin: type === 'Extra' ? overlap : 0,
        warning: type === 'Extra' && overlap > 0 ? OVERLAP_WARNING : null,
      };
    })
    .sort((a, b) => a.start - b.start);

  const entryById = new Map(entries.map((e) => [e.id, e]));

  // ---- extra turns: OT vs RC vs ME (section 5) ----
  const extras = entries.filter((e) => e.type === 'Extra').map((e) => {
    const inp = extraInputs[e.id] || {};
    const useAs = normaliseUseAs(inp.useAs);
    const replaces = useAs === 'OT' ? null : (inp.replaces || null);
    // An OT turn overlapping a rostered turn earns nothing (it can only be an entry mistake).
    const counts = useAs !== 'OT' || e.overlapMin === 0;
    const part = counts ? clip(e.start, e.end) : null; // part inside this month
    const inMonthMin = part ? part.minutes : 0;
    return {
      ...e, useAs, useAsInput: inp.useAs || '', replaces, part,
      otMinutes: useAs === 'OT' ? inMonthMin : 0,
      normalMinutes: useAs === 'OT' ? 0 : inMonthMin,
      claimDescription: useAs === 'OT' ? 'OT'
        : replaces ? `${useAs} for ${ordinal(dayOfMonth(replaces))}` : useAs,
    };
  });

  const replacedBy = new Map(); // duty date -> extra
  for (const x of extras) {
    if (!x.replaces) continue;
    if (!inMonth(x.replaces) || !SHIFTS[rosteredTurn(x.replaces)]) {
      warnings.push({ date: x.date, entryId: x.id, message: `${x.useAs} replaces ${x.replaces}, which is not a D/N duty turn this month` });
      continue;
    }
    if (replacedBy.has(x.replaces)) {
      warnings.push({ date: x.date, entryId: x.id, message: `${fmtDayMon(x.replaces)} is already replaced by another turn` });
      continue;
    }
    replacedBy.set(x.replaces, x);
  }
  for (const x of extras) if (x.warning) warnings.push({ date: x.date, entryId: x.id, message: x.warning });

  /** The worked rostered duty on a date (any month), or null if on leave / replaced / not a duty. */
  const workedDuty = (date) => {
    const t = rosteredTurn(date);
    if (!SHIFTS[t] || absentOf(date) === 'Leave' || replacedBy.has(date)) return null;
    const re = entryById.get(rosterEntryByDate.get(date)) || null;
    const sh = SHIFTS[t];
    const on = re ? re.signOn : sh.on;
    const off = re ? re.signOff : mod(sh.on + sh.len, MIN_PER_DAY);
    const start = dayNum(date) * MIN_PER_DAY + on;
    return { turn: t, rosterEntry: re, on, off, start, end: start + mod(off - on, MIN_PER_DAY) };
  };

  // ---- carry-over across month end ----
  // carryOut: parts of turns that start on this month's last day and run past
  // midnight. Next month receives them as carryIn (from 00:00 on the 1st).
  const carryOut = [];
  const lastDuty = workedDuty(lastDate);
  if (lastDuty && lastDuty.end > mEnd) {
    carryOut.push({ kind: 'duty', date: lastDate, turn: SHIFT_TO_TURN[lastDuty.turn],
      part: { start: mEnd, end: lastDuty.end, minutes: lastDuty.end - mEnd }, normalMin: lastDuty.end - mEnd, extraMin: 0 });
  }
  for (const x of extras) {
    if (x.date !== lastDate || x.end <= mEnd || !(x.useAs !== 'OT' || x.overlapMin === 0)) continue;
    const m = x.end - mEnd;
    carryOut.push({
      kind: x.useAs === 'OT' ? 'ot' : x.useAs.toLowerCase(), date: lastDate, turn: x.turn,
      part: { start: mEnd, end: x.end, minutes: m },
      normalMin: x.useAs === 'OT' ? 0 : m, extraMin: x.useAs === 'OT' ? m : 0,
      extra: { location: x.location, reason: x.reason, claimDescription: x.claimDescription },
    });
  }
  let carryIn = [];
  if (input.previousMonth) {
    carryIn = computeMonth({ ...input.previousMonth, log, previousMonth: undefined }).carryOut;
  } else if (log.some((e) => e.date === prevLast)) {
    warnings.push({ date: monthStart, message: `Last month's settings were not given, so nothing from ${fmtDayMon(prevLast)} is carried over` });
  }
  const carryInText = (c) => `${fmtDur(c.part.minutes)} carried over from ${fmtDayMon(prevLast)} ${c.turn.toLowerCase()}`;

  // ---- per-date rows (sections 6–9) ----
  let fu = 0; // full SL used so far
  let ha = 0; // 30-min SL used so far
  let halfDays = 0;
  const days = dates.map((date) => {
    const cyc = cycleTurn(firstDay, date);
    const rostered = rosteredTurn(date);
    const absent = absentOf(date);
    const isDuty = !!SHIFTS[rostered];
    const onLeave = isDuty && absent === 'Leave';
    const replaced = isDuty ? replacedBy.get(date) || null : null;
    const dayExtras = extras.filter((x) => x.date === date);
    const otMin = dayExtras.reduce((s, x) => s + x.otMinutes, 0);
    const rcme = dayExtras.filter((x) => x.useAs !== 'OT');
    const rcmeMin = rcme.reduce((s, x) => s + x.normalMinutes, 0);
    const duty = isDuty ? workedDuty(date) : null;
    const rosterEntry = duty?.rosterEntry || null;
    const worked = !!duty;
    const dayCarry = date === monthStart ? carryIn : [];

    // Turn Worked
    let turnWorked;
    if (absent === 'Off') turnWorked = 'Off';
    else if (replaced) turnWorked = `Off (${replaced.useAs})`;
    else if (!isDuty && otMin > 0) turnWorked = 'OT';
    else if (!isDuty && rcmeMin > 0) turnWorked = rcme[0].useAs;
    else turnWorked = rostered;

    // Hours for the rostered duty: logged times if any, else scheduled times
    let signOn = null;
    let signOff = null;
    let rosteredNormal = 0;
    if (worked) {
      rosteredNormal = clip(duty.start, duty.end)?.minutes || 0;
      if (rosterEntry) { signOn = duty.on; signOff = duty.off; }
    }

    // Short leave (section 7) on worked duty turns with a log entry
    let shortMin = 0;
    if (worked && rosterEntry) {
      const sh = SHIFTS[rostered];
      const late = mod(signOn - sh.on, MIN_PER_DAY);
      const early = mod(mod(sh.on + sh.len, MIN_PER_DAY) - signOff, MIN_PER_DAY);
      shortMin = (late > 720 ? 0 : late) + (early > 720 ? 0 : early);
    }
    const slAuto = autoShortLeave(shortMin, fu, ha);
    const slOverride = dayInputs[date]?.slOverride || '';
    const slFinal = slOverride ? (slOverride === 'None' ? null : slOverride) : slAuto;
    if (slFinal === 'SL') fu += 1;
    else if (slFinal === 'SL 1/2') ha += 1;
    else if (slFinal === '1/2 Day') halfDays += 1;

    // Leave (section 8)
    const leaveDays = (onLeave ? LEAVE_DAYS[rostered] : 0) + (slFinal === '1/2 Day' ? LEAVE_DAYS.halfDay : 0);

    // Description
    let description;
    if (replaced) {
      const wt = replaced.turn === 'Other' ? 'turn' : replaced.turn.toLowerCase();
      description = `${replaced.useAs} – worked ${ordinal(dayOfMonth(replaced.date))} ${wt}`;
    } else {
      const parts = dayCarry.map(carryInText);
      if (onLeave) parts.push('Leave');
      if (slFinal) parts.push(slFinal);
      if (worked && rosterEntry?.remarks) parts.push(rosterEntry.remarks);
      for (const x of rcme) {
        parts.push(`+ ${x.useAs} turn (${x.replaces ? x.claimDescription : 'pick the turn it replaces'})`);
      }
      if (turnWorked === 'OT') parts.push('OT');
      description = parts.join(', ');
    }

    // Turn accounted for? (section 9)
    let accounted = '';
    if (rcme.some((x) => !x.replaces)) accounted = '✗ Pick turn it replaces';
    else if (SHIFTS[cyc]) {
      if (replaced) accounted = `✓ ${replaced.useAs}`;
      else if (absent === 'Off') accounted = '✓ Off (roster change)';
      else if (onLeave) accounted = '✓ Leave';
      else if (rosterEntry) accounted = slFinal ? `✓ Worked + ${slFinal}` : '✓ Worked';
      else if (settings.asOf && date < settings.asOf) accounted = '✗ Not accounted for';
    }

    return {
      date, weekday: WEEKDAYS_SHORT[weekday(date)], cycleTurn: cyc, rostered, turnWorked, absent,
      signOn, signOff,
      extras: dayExtras.map((x) => x.id),
      extraTurnText: dayExtras.map((x) => `${x.turn} ${fmtTime(x.signOn)}–${fmtTime(x.signOff)}`).join('; '),
      useAsText: dayExtras.map((x) => (x.useAsInput ? USE_AS_LABEL[x.useAs] : '')).join('; '),
      replacesText: dayExtras.map((x) => (x.replaces ? `${fmtDayMon(x.replaces)} ${SHIFT_TO_TURN[rosteredTurn(x.replaces)]}` : '')).join('; '),
      rosteredNormalMin: rosteredNormal,
      carryInNormalMin: dayCarry.reduce((s, c) => s + c.normalMin, 0),
      carryInOtMin: dayCarry.reduce((s, c) => s + c.extraMin, 0),
      normalMin: rosteredNormal + rcmeMin + dayCarry.reduce((s, c) => s + c.normalMin, 0),
      otMin: otMin + dayCarry.reduce((s, c) => s + c.extraMin, 0),
      shortMin, slAuto, slOverride, slFinal, leaveDays, description, accounted,
      rosterEntryId: rosterEntry?.id || null,
      remarks: worked && rosterEntry ? rosterEntry.remarks : '',
    };
  });

  // ---- claim form (section 10) ----
  // from/to are minutes from midnight of the row's date; a split turn ends at 1440 (24:00).
  const rowTimes = (part, date) => {
    const base = dayNum(date) * MIN_PER_DAY;
    return { from: part.start - base, to: part.end >= mEnd ? part.end - base : mod(part.end - base, MIN_PER_DAY) };
  };
  const rows = [];
  for (const c of carryIn) {
    rows.push({
      date: monthStart, from: 0, to: c.part.end - mStart, start: c.part.start,
      normalMin: c.normalMin, extraMin: c.extraMin, kind: c.kind, carriedOver: true,
      description: c.kind === 'duty' ? `Continued from ${ordinal(dayOfMonth(prevLast))}`
        : `${c.extra.claimDescription}, continued from ${ordinal(dayOfMonth(prevLast))}`,
    });
  }
  for (const d of days) {
    if (!d.rosteredNormalMin) continue;
    const duty = workedDuty(d.date);
    const part = clip(duty.start, duty.end);
    rows.push({
      date: d.date, ...rowTimes(part, d.date), start: part.start,
      normalMin: d.rosteredNormalMin, extraMin: 0, kind: 'duty',
      description: [d.slFinal, d.remarks].filter(Boolean).join(', '),
    });
  }
  for (const x of extras) {
    if (!x.part) continue; // fully overlapping OT is not claimable
    rows.push({
      date: x.date, ...rowTimes(x.part, x.date), start: x.part.start,
      normalMin: x.normalMinutes, extraMin: x.otMinutes,
      kind: x.useAs === 'OT' ? 'ot' : x.useAs.toLowerCase(),
      description: x.claimDescription, entryId: x.id,
    });
  }
  rows.sort((a, b) => a.start - b.start);

  const otRows = rows.filter((r) => r.extraMin > 0);
  const sectionB = otRows.map((r) => ({
    date: r.date, from: r.from, to: r.to, minutes: r.extraMin, lieuLeave: '',
    description: r.carriedOver ? r.description : 'OT',
  }));

  const weekends = dates.filter(isWeekend).length;
  const publicHolidays = dates.filter((d) => holidays.has(d) && !isWeekend(d)).length;
  const leaveDays = days.reduce((s, d) => s + d.leaveDays, 0);
  const totals = computeTotals({
    daysInMonth: nDays, weekends, publicHolidays, leaveDays,
    normalMin: rows.reduce((s, r) => s + r.normalMin, 0),
    extraMin: rows.reduce((s, r) => s + r.extraMin, 0),
  });

  // ---- OT work register (section 11) ----
  const register = otRows.map((r) => {
    const x = r.carriedOver ? carryIn.find((c) => c.part.start === r.start).extra : extras.find((e) => e.id === r.entryId);
    const d1 = dayOfMonth(r.date);
    const d2 = d1 + (r.to <= r.from ? 1 : 0); // overnight within the month: next day
    const commenced = `${d1} ${fmtTime(r.from)}`;
    const ended = `${d2} ${fmtTime(r.to)}`;
    return {
      date: r.date,
      descriptionOfWork: locations[x.location] || otDefaults.description,
      reason: x.reason || otDefaults.reason,
      hoursText: `${commenced} to ${ended}`,
      commenced, ended, minutes: r.extraMin, carriedOver: !!r.carriedOver,
    };
  });

  return {
    month: { year, month: month1, label: `${MONTHS[month1 - 1]} ${year}`, start: monthStart, end: lastDate, days: nDays },
    employee: settings.employee || {},
    entries, extras, carryIn, carryOut, days,
    shortLeave: { full: fu, half: ha, halfDays, allowance: slAllowance(fu, ha) },
    claim: { title: `Duty turns for the Month of ${MONTHS[month1 - 1]} ${year}`, rows, sectionB, sectionBTotalMin: sectionB.reduce((s, r) => s + r.minutes, 0), totals },
    register,
    warnings,
  };
}

/** Section 10 totals. Exported separately so month totals can be checked on their own. */
export function computeTotals({ daysInMonth: nDays, weekends, publicHolidays, leaveDays, normalMin, extraMin }) {
  const totalOffDays = weekends + publicHolidays + leaveDays;
  const requiredMin = Math.round((nDays - totalOffDays) * NORMAL_DAY_MIN);
  const workedMin = normalMin + extraMin;
  const excessMin = workedMin - requiredMin - extraMin;
  return {
    weekends, publicHolidays, leaveDays, totalOffDays,
    requiredMin, normalMin, extraMin, workedMin, excessMin,
    totalOtMin: excessMin + extraMin,
  };
}
