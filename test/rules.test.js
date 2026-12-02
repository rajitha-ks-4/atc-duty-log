// Rule-level tests for cases the November snapshot does not exercise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { autoShortLeave, computeMonth, computeTotals, cycleTurn, slAllowance, OVERLAP_WARNING } from '../src/engine.js';
import { fmtDur, fmtTime, isWeekend, ordinal } from '../src/time.js';
import { loadSpecSections } from './spec-loader.js';

const base = (over = {}) => ({
  settings: { firstDayTurn: '2026-11-04', publicHolidays: [], asOf: '2026-12-02', ...over.settings },
  log: over.log || [],
  monthEnd: over.monthEnd || {},
  previousMonth: over.previousMonth,
});
const day = (r, date) => r.days.find((d) => d.date === date);

test('section 14: October 2026 totals are consistent with the claim formulas', () => {
  const kv = loadSpecSections(fileURLToPath(new URL('./fixtures/spec.csv', import.meta.url)))['14'].kv;
  const dur = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  // October 2026 has 9 weekend days; with 3 leave days the spec's 152:00 required
  // implies no weekday public holidays were entered that month.
  const oct = Array.from({ length: 31 }, (_, i) => `2026-10-${String(i + 1).padStart(2, '0')}`);
  const t = computeTotals({
    daysInMonth: 31, weekends: oct.filter(isWeekend).length, publicHolidays: 0,
    leaveDays: Number(kv['Leave (days)']), normalMin: dur(kv['Normal hours']), extraMin: dur(kv['Extra OT hours']),
  });
  assert.equal(fmtDur(t.requiredMin), kv['Hours required']);
  assert.equal(fmtDur(t.excessMin), kv['Excess from roster']);
  assert.equal(fmtDur(t.totalOtMin), kv['Total OT claimed']);
});

test('roster cycle works before the first DAY turn', () => {
  assert.equal(cycleTurn('2026-11-04', '2026-11-01'), 'N');
  assert.equal(cycleTurn('2026-11-04', '2026-11-03'), 'Off');
  assert.equal(cycleTurn('2026-11-04', '2026-10-31'), 'D');
  assert.equal(cycleTurn('2026-11-04', '2026-11-08'), 'D');
});

test('ordinals', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(ordinal),
    ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '31st']);
});

test('short leave allocation thresholds', () => {
  assert.equal(autoShortLeave(0, 0, 0), null);
  assert.equal(autoShortLeave(30, 0, 0), 'SL 1/2');
  assert.equal(autoShortLeave(30, 0, 3), '1/2 Day');   // 30-min SLs used up
  assert.equal(autoShortLeave(30, 2, 0), '1/2 Day');   // full SLs used up
  assert.equal(autoShortLeave(31, 0, 0), 'SL');
  assert.equal(autoShortLeave(90, 1, 0), 'SL');
  assert.equal(autoShortLeave(90, 1, 1), '1/2 Day');   // 2nd full SL not allowed once a 30-min SL was used
  assert.equal(autoShortLeave(90, 0, 2), 'SL');
  assert.equal(autoShortLeave(91, 0, 0), '1/2 Day');
});

test('short leave allowance check', () => {
  assert.equal(slAllowance(2, 0), 'OK');
  assert.equal(slAllowance(0, 3), 'OK');
  assert.equal(slAllowance(1, 3), 'OK');
  assert.equal(slAllowance(2, 1), 'EXCEEDED');
  assert.equal(slAllowance(3, 0), 'EXCEEDED');
  assert.equal(slAllowance(0, 4), 'EXCEEDED');
});

test('early sign-off counts as short time; early arrival is ignored', () => {
  const r = computeMonth(base({ log: [
    { id: 'a', date: '2026-11-04', turn: 'Day', actualOn: '08:00', actualOff: '16:10' }, // 20 min early off
    { id: 'b', date: '2026-11-08', turn: 'Day', actualOn: '08:45', actualOff: '16:00' }, // 15 + 30
  ] }));
  assert.equal(day(r, '2026-11-04').shortMin, 20);
  assert.equal(day(r, '2026-11-04').slFinal, 'SL 1/2');
  assert.equal(day(r, '2026-11-08').shortMin, 45);
  assert.equal(day(r, '2026-11-08').slFinal, 'SL');
});

test('later dates use the final (overridden) short leave of earlier dates', () => {
  const log = ['2026-11-04', '2026-11-08', '2026-11-12'].map((date, i) => ({ id: `d${i}`, date, turn: 'Day', actualOn: '09:30' }));
  const auto = computeMonth(base({ log }));
  assert.deepEqual(['2026-11-04', '2026-11-08', '2026-11-12'].map((d) => day(auto, d).slFinal), ['SL', 'SL', '1/2 Day']);
  assert.equal(day(auto, '2026-11-12').leaveDays, 0.5);
  const over = computeMonth(base({ log, monthEnd: { days: { '2026-11-04': { slOverride: 'None' } } } }));
  assert.deepEqual(['2026-11-04', '2026-11-08', '2026-11-12'].map((d) => day(over, d).slFinal), [null, 'SL', 'SL']);
  assert.equal(over.shortLeave.allowance, 'OK');
});

test('an extra turn overlapping a rostered turn earns no OT and is flagged', () => {
  // 06-Nov is Off; a Night turn on 07-Nov (Off) ending 08:30 on 08-Nov does not overlap 08-Nov Day.
  // An 'Other' turn on 05-Nov 12:00–18:00 overlaps the 05-Nov Night turn from 16:30.
  const r = computeMonth(base({ log: [
    { id: 'x', date: '2026-11-05', turn: 'Other', actualOn: '12:00', actualOff: '18:00' },
    { id: 'y', date: '2026-11-07', turn: 'Night' },
  ] }));
  const x = r.extras.find((e) => e.id === 'x');
  assert.equal(x.overlapMin, 90);
  assert.equal(x.otMinutes, 0);
  assert.equal(x.warning, OVERLAP_WARNING);
  assert.equal(r.extras.find((e) => e.id === 'y').otMinutes, 16 * 60);
  assert.deepEqual(r.claim.sectionB.map((s) => s.date), ['2026-11-07']);
});

test("Absent = 'Off' removes the turn everywhere", () => {
  const r = computeMonth(base({
    log: [{ id: 'a', date: '2026-11-04', turn: 'Day' }],
    monthEnd: { days: { '2026-11-04': { absent: 'Off' } } },
  }));
  const d = day(r, '2026-11-04');
  assert.equal(d.turnWorked, 'Off');
  assert.equal(d.normalMin, 0);
  assert.equal(d.leaveDays, 0);
  assert.equal(d.accounted, '✓ Off (roster change)');
  assert.equal(r.entries[0].type, 'Extra'); // now classified as extra work
  assert.equal(r.entries[0].warning, null);
});

test('accounted-for check: past vs future, and RC with no turn picked', () => {
  const r = computeMonth(base({
    settings: { asOf: '2026-11-20' },
    log: [{ id: 'a', date: '2026-11-06', turn: 'Day' }],
    monthEnd: { extras: { a: { useAs: 'Roster Change' } } },
  }));
  assert.equal(day(r, '2026-11-04').accounted, '✗ Not accounted for');
  assert.equal(day(r, '2026-11-24').accounted, '');
  assert.equal(day(r, '2026-11-06').accounted, '✗ Pick turn it replaces');
  // with no log entry the duty still counts at scheduled hours
  assert.equal(day(r, '2026-11-04').normalMin, 480);
});

test('several extra turns on one date are allowed', () => {
  const r = computeMonth(base({ log: [
    { id: 'a', date: '2026-11-06', turn: 'Other', actualOn: '10:00', actualOff: '14:00' },
    { id: 'b', date: '2026-11-06', turn: 'Other', actualOn: '18:00', actualOff: '22:00' },
  ] }));
  assert.equal(day(r, '2026-11-06').otMin, 8 * 60);
  assert.equal(r.claim.sectionB.length, 2);
});

test('mutual exchange labels', () => {
  const r = computeMonth(base({
    log: [{ id: 'a', date: '2026-11-06', turn: 'Day' }],
    monthEnd: { extras: { a: { useAs: 'Mutual Exchange', replaces: '2026-11-12' } } },
  }));
  assert.equal(day(r, '2026-11-12').turnWorked, 'Off (ME)');
  assert.equal(day(r, '2026-11-12').description, 'ME – worked 6th day');
  assert.equal(day(r, '2026-11-12').accounted, '✓ ME');
  assert.equal(day(r, '2026-11-06').turnWorked, 'ME');
  assert.equal(r.claim.rows.find((x) => x.date === '2026-11-06').description, 'ME for 12th');
});

test('register end day for an overnight OT turn', () => {
  const r = computeMonth(base({ log: [{ id: 'a', date: '2026-11-10', turn: 'Night' }] }));
  assert.equal(r.register[0].hoursText, '10 16:30 to 11 08:30');
});

// ---- turns crossing month end: split at midnight (Rajitha, 2-Dec-2026) ----

const NOV_29 = { settings: { firstDayTurn: '2026-11-29', publicHolidays: [] }, monthEnd: {} }; // 29 D, 30 N

test('rostered night on the last day: hours to 24:00 this month, the rest next month from 00:00', () => {
  const log = [{ id: 'n', date: '2026-11-30', turn: 'Night' }];
  const nov = computeMonth(base({ settings: { firstDayTurn: '2026-11-29' }, log }));
  const d30 = day(nov, '2026-11-30');
  assert.equal(d30.normalMin, 7 * 60 + 30);
  assert.equal(d30.signOff, 8 * 60 + 30); // the day row still shows the real sign-off
  const r30 = nov.claim.rows.find((r) => r.date === '2026-11-30');
  assert.deepEqual([fmtTime(r30.from), fmtTime(r30.to), fmtDur(r30.normalMin)], ['16:30', '24:00', '7:30']);
  assert.equal(nov.carryOut[0].normalMin, 8 * 60 + 30);

  // 1-Dec Off, 2-Dec Off, 3-Dec D
  const dec = computeMonth(base({ settings: { firstDayTurn: '2026-12-03' }, log, previousMonth: NOV_29 }));
  const r1 = dec.claim.rows[0];
  assert.deepEqual([r1.date, fmtTime(r1.from), fmtTime(r1.to), fmtDur(r1.normalMin), fmtDur(r1.extraMin), r1.description],
    ['2026-12-01', '00:00', '08:30', '8:30', '0:00', 'Continued from 30th']);
  assert.equal(day(dec, '2026-12-01').normalMin, 8 * 60 + 30);
  assert.equal(day(dec, '2026-12-01').description, '8:30 carried over from 30-Nov night');
  assert.equal(day(dec, '2026-12-01').accounted, ''); // 1-Dec is an Off day
  assert.equal(dec.claim.sectionB.length, 0);
});

test('without last month\'s settings nothing is carried over, with a warning', () => {
  const log = [{ id: 'n', date: '2026-11-30', turn: 'Night' }];
  const dec = computeMonth(base({ settings: { firstDayTurn: '2026-12-03' }, log }));
  assert.equal(dec.carryIn.length, 0);
  assert.match(dec.warnings[0].message, /not given/);
});

test('OT night on the last day: OT to 24:00 this month, the rest is OT next month', () => {
  // October cycle from 03-Oct: 31-Oct is a D turn and the Night after it is extra.
  const OCT = { settings: { firstDayTurn: '2026-10-03', publicHolidays: [] }, monthEnd: {} };
  const log = [
    { id: 'd', date: '2026-10-31', turn: 'Day' },
    { id: 'x', date: '2026-10-31', turn: 'Night' },
  ];
  const oct = computeMonth(base({ ...OCT, log }));
  assert.equal(day(oct, '2026-10-31').otMin, 7 * 60 + 30);
  assert.deepEqual(oct.register.map((r) => [r.hoursText, fmtDur(r.minutes)]), [['31 16:30 to 31 24:00', '7:30']]);
  assert.deepEqual(oct.claim.sectionB.map((r) => fmtTime(r.to)), ['24:00']);

  const nov = computeMonth(base({ log, previousMonth: OCT }));
  assert.deepEqual(nov.register.map((r) => [r.date, r.hoursText, fmtDur(r.minutes)]), [['2026-11-01', '1 00:00 to 1 08:30', '8:30']]);
  assert.equal(nov.claim.sectionB[0].description, 'OT, continued from 31st');
  assert.equal(day(nov, '2026-11-01').otMin, 8 * 60 + 30);
  assert.equal(nov.claim.totals.extraMin, 8 * 60 + 30);
  assert.equal(nov.carryIn.length, 1); // 31-Oct Day ends at 16:30, nothing to carry
});

test('no carry-over when the last-day night was taken as leave or replaced', () => {
  const log = [{ id: 'n', date: '2026-11-30', turn: 'Night' }];
  const leave = computeMonth(base({ settings: { firstDayTurn: '2026-12-03' }, log,
    previousMonth: { ...NOV_29, monthEnd: { days: { '2026-11-30': { absent: 'Leave' } } } } }));
  assert.equal(leave.carryIn.length, 0);
  const rc = computeMonth(base({ settings: { firstDayTurn: '2026-12-03' },
    log: [{ id: 'r', date: '2026-11-27', turn: 'Day' }],
    previousMonth: { ...NOV_29, monthEnd: { extras: { r: { useAs: 'RC', replaces: '2026-11-30' } } } } }));
  assert.equal(rc.carryIn.length, 0);
});

test('a rostered night on the last day with no log entry still carries over at scheduled times', () => {
  const dec = computeMonth(base({ settings: { firstDayTurn: '2026-12-03' }, previousMonth: NOV_29 }));
  assert.equal(dec.carryIn.length, 1);
  assert.equal(dec.carryIn[0].normalMin, 8 * 60 + 30);
});
