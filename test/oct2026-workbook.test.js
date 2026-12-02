// October 2026, checked against Rajitha's working Excel workbook
// (11_OT_November_2026.xlsx on their Mac, which holds October's data).
// The workbook's daily log uses an older layout (Sign On / Sign Off / Type);
// it is converted here into the app's log format. Its section 14 totals are the
// same figures as spec.csv section 14.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeMonth, cycleTurn } from '../src/engine.js';
import { fmtDur, fmtTime } from '../src/time.js';

const wb = JSON.parse(readFileSync(new URL('./fixtures/oct2026-workbook.json', import.meta.url), 'utf8'));

function buildInput() {
  const firstDay = wb.firstDayTurn;
  const log = wb.log.map((e, i) => {
    const rostered = cycleTurn(firstDay, e.date);
    const overnight = e.signOff <= e.signOn;
    let turn;
    if (e.type === 'Roster' && rostered !== 'Off') turn = rostered === 'D' ? 'Day' : 'Night';
    else turn = overnight || e.signOn >= '16:30' ? 'Night' : 'Day';
    return { id: `w${i + 1}`, date: e.date, turn, actualOn: e.signOn, actualOff: e.signOff,
      location: e.location, reason: e.reason, remarks: e.type === 'Roster' && rostered !== 'Off' ? e.remarks : '' };
  });
  const days = {};
  const extras = {};
  for (const r of wb.roster) {
    if (r.absent || r.override) days[r.date] = { absent: r.absent, slOverride: r.override };
    // Changed Turn D/N on an Off day = the worked RC turn; its remark names the replaced date.
    if ((r.changedTurn === 'D' || r.changedTurn === 'N') && r.rostered === 'Off') {
      const m = /^(RC|ME)\b.*?(\d+)/.exec(r.remarks);
      const entry = log.find((e) => e.date === r.date);
      extras[entry.id] = { useAs: m[1], replaces: `${r.date.slice(0, 8)}${m[2].padStart(2, '0')}` };
    }
  }
  return {
    settings: {
      firstDayTurn: firstDay, publicHolidays: wb.holidays, asOf: '2026-11-01',
      locations: { 'Approach Control Center': 'ATC duties at CACC' },
      otDefaults: { description: 'ATC duties at CACC', reason: 'Staff shortage' },
    },
    log,
    monthEnd: { days, extras },
    // September's roster started its cycle on a different day (28-Sep was a D turn).
    previousMonth: { settings: { firstDayTurn: '2026-09-28' }, monthEnd: {} },
  };
}

const result = computeMonth(buildInput());
const z = (min) => fmtDur(min);

test('October: per-day hours, short leave and leave match the workbook', () => {
  for (const exp of wb.roster) {
    const d = result.days.find((x) => x.date === exp.date);
    let turnWorked = exp.turnWorked;
    if (exp.changedTurn === 'Off') turnWorked = 'Off (RC)';
    else if (exp.changedTurn && exp.rostered === 'Off') turnWorked = 'RC';
    assert.deepEqual({
      rostered: d.rostered, turnWorked: d.turnWorked, absent: d.absent,
      normal: z(d.normalMin), ot: z(d.otMin), shortMin: d.shortMin,
      autoSl: d.slAuto || '', finalSl: d.slFinal || '', leave: d.leaveDays,
    }, {
      rostered: exp.rostered, turnWorked, absent: exp.absent,
      normal: exp.normal, ot: exp.ot, shortMin: exp.shortMin,
      autoSl: exp.autoSl, finalSl: exp.finalSl, leave: exp.leave,
    }, exp.date);
    if (!exp.changedTurn) assert.equal(d.description, exp.description, `${exp.date} description`);
  }
  assert.deepEqual(result.shortLeave, {
    full: wb.slSummary.full, half: wb.slSummary.half, halfDays: wb.slSummary.halfDays, allowance: wb.slSummary.allowance,
  });
});

test('October: claim form attendance list matches the workbook', () => {
  const actual = result.claim.rows.map((r) => [r.date, fmtTime(r.from, { pad: false }),
    fmtTime(r.to, { pad: false }), fmtDur(r.normalMin), fmtDur(r.extraMin), r.description]);
  const expected = wb.claim.map((r) => [r[0], r[1], r[2], r[3], r[4], r[5]]);
  assert.deepEqual(actual, expected);
});

test('October: section (B) and work register match the workbook', () => {
  assert.deepEqual(result.claim.sectionB.map((r) => [r.date, fmtTime(r.from, { pad: false }), fmtTime(r.to, { pad: false }), fmtDur(r.minutes), r.description]), wb.sectionB);
  assert.deepEqual(result.register.map((r) => [r.date, r.descriptionOfWork, r.reason, r.hoursText, r.commenced, r.ended, fmtDur(r.minutes)]), wb.register);
});

test('October: totals match the workbook (and spec section 14)', () => {
  const t = result.claim.totals;
  assert.deepEqual({
    normalSum: z(t.normalMin), extraSum: z(t.extraMin), required: z(t.requiredMin), worked: z(t.workedMin),
    excess: z(t.excessMin), extra: z(t.extraMin), totalOt: z(t.totalOtMin),
    weekends: t.weekends, ph: t.publicHolidays, leave: t.leaveDays, total: t.totalOffDays,
  }, wb.totals);
  assert.deepEqual(result.carryIn, []);
  assert.deepEqual(result.warnings, []);
});
