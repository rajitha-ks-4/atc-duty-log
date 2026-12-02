// Section 13 of spec.csv: November 2026 frozen snapshot. Every expected value
// is read from the spec file, so a change to the spec is a change to the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { computeMonth } from '../src/engine.js';
import { fmtClaimDate, fmtDayMon, fmtDays, fmtDur, fmtTime } from '../src/time.js';
import { buildNov2026Input, loadSpecSections, specDate } from './spec-loader.js';

const SPEC = fileURLToPath(new URL('./fixtures/spec.csv', import.meta.url));
const sections = loadSpecSections(SPEC);

function buildInput() {
  const input = buildNov2026Input(sections);
  // The workbook keys "Use As" by date (one extra turn per date); the app keys it
  // by log entry, so attach each date's choice to that date's extra entry.
  const probe = computeMonth(input);
  for (const [date, choice] of Object.entries(input.extrasByDate)) {
    const xs = probe.extras.filter((x) => x.date === date);
    assert.equal(xs.length, 1, `exactly one extra turn on ${date}`);
    if (choice.replaces) {
      assert.equal(probe.days.find((d) => d.date === choice.replaces).rostered,
        choice.replacesTurn === 'Day' ? 'D' : 'N', `replaced turn label on ${choice.replaces}`);
    }
    input.monthEnd.extras[xs[0].id] = { useAs: choice.useAs, replaces: choice.replaces };
  }
  return input;
}

const result = computeMonth(buildInput());
const dash = (min) => (min ? fmtDur(min) : '-');

test('13a: month and employee', () => {
  assert.equal(result.month.label, 'November 2026');
  assert.equal(result.month.days, 30);
  assert.equal(result.employee.epfNo, '0000');
  assert.equal(result.claim.title, 'Duty turns for the Month of November 2026');
});

test('13d: per-day results', () => {
  const expected = sections['13d'].objects;
  assert.equal(result.days.length, expected.length);
  for (const [i, exp] of expected.entries()) {
    const d = result.days[i];
    const actual = {
      Date: fmtDayMon(d.date),
      Day: d.weekday,
      Rostered: d.rostered,
      'Turn Worked': d.turnWorked,
      Absent: d.absent,
      'Sign-on': fmtTime(d.signOn),
      'Sign-off': fmtTime(d.signOff),
      'Extra Turn': d.extraTurnText,
      'Use As': d.useAsText,
      Replaces: d.replacesText,
      'Normal Hrs': dash(d.normalMin),
      'OT Hrs': dash(d.otMin),
      Override: d.slOverride,
      'SL / ½ Day': d.slFinal || '',
      Leave: d.leaveDays ? fmtDays(d.leaveDays) : '-',
      Description: d.description,
      Accounted: d.accounted,
    };
    assert.deepEqual(actual, exp, `row ${exp.Date}`);
  }
});

test('13e: claim form attendance list', () => {
  const actual = result.claim.rows.map((r) => ({
    Date: fmtClaimDate(r.date),
    From: fmtTime(r.from, { pad: false }),
    To: fmtTime(r.to, { pad: false }),
    'Normal Hrs': fmtDur(r.normalMin),
    'Extra Hrs': fmtDur(r.extraMin),
    Description: r.description,
  }));
  assert.deepEqual(actual, sections['13e'].objects);
});

test('13f: section (B) extra overtime', () => {
  const actual = result.claim.sectionB.map((r) => ({
    Date: fmtClaimDate(r.date),
    From: fmtTime(r.from, { pad: false }),
    To: fmtTime(r.to, { pad: false }),
    Hours: fmtDur(r.minutes),
  }));
  assert.deepEqual(actual, sections['13f'].objects);
  assert.equal(fmtDur(result.claim.sectionBTotalMin), sections['13h'].kv['Σ extra OT hours']);
});

test('13g: OT work register rows', () => {
  const expected = sections['13g'].rows.map((r) => ({
    Date: r[0], 'Description of work': r[1], Reason: r[2], 'Hours text': r[3],
    Commenced: r[6], Ended: r[8], Hours: r[9],
  }));
  const actual = result.register.map((r) => ({
    Date: fmtClaimDate(r.date), 'Description of work': r.descriptionOfWork, Reason: r.reason,
    'Hours text': r.hoursText, Commenced: r.commenced, Ended: r.ended, Hours: fmtDur(r.minutes),
  }));
  assert.deepEqual(actual, expected);
});

test('13h: totals', () => {
  const t = result.claim.totals;
  const sl = result.shortLeave;
  const actual = {
    'Weekends (days)': String(t.weekends),
    'Public holidays (days)': String(t.publicHolidays),
    'Leave (days)': fmtDays(t.leaveDays),
    'Total off days': fmtDays(t.totalOffDays),
    'Hours required': fmtDur(t.requiredMin),
    'Σ normal hours': fmtDur(t.normalMin),
    'Σ extra OT hours': fmtDur(t.extraMin),
    'Hours worked': fmtDur(t.workedMin),
    'Excess from roster': fmtDur(t.excessMin),
    'Total OT claimed': fmtDur(t.totalOtMin),
    'Full SL used': String(sl.full),
    '30-min SL used': String(sl.half),
    '½ Day (late)': String(sl.halfDays),
    'SL allowance': sl.allowance,
  };
  assert.deepEqual(actual, sections['13h'].kv);
});

test('no unexpected warnings in the November case', () => {
  assert.deepEqual(result.warnings, []);
});

test('spec dates parse', () => {
  assert.equal(specDate('04-Nov-2026'), '2026-11-04');
  assert.equal(specDate('8-Nov'), '2026-11-08');
});
