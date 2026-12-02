// Reads the section 13 test case straight out of spec.csv, so the tests check
// the engine against the spec file itself rather than a hand-copied version.
import { readFileSync } from 'node:fs';

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const MON = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };
/** '04-Nov-2026', '4-Nov-2026' or '08-Nov' (+ default year) -> '2026-11-04' */
export function specDate(s, year = '2026') {
  const [d, m, y] = s.trim().split('-');
  return `${y || year}-${MON[m]}-${d.padStart(2, '0')}`;
}

/** Returns { [sectionId]: { header: [...], rows: [[...]], kv: {...} } } for 13a..13h and 14. */
export function loadSpecSections(path) {
  const rows = parseCsv(readFileSync(path, 'utf8'));
  const sections = {};
  let cur = null;
  for (const r of rows) {
    const tag = r[0].trim();
    if (/^(13[a-h]|14)$/.test(tag)) { cur = { title: r[1], header: null, rows: [] }; sections[tag] = cur; continue; }
    if (/^\d+$/.test(tag)) { cur = null; continue; }
    if (!cur) continue;
    const cells = r.slice(1);
    while (cells.length && cells[cells.length - 1] === '') cells.pop();
    if (!cells.length) continue;
    if (!cur.header) { cur.header = cells; continue; }
    cur.rows.push(cells);
  }
  for (const s of Object.values(sections)) {
    s.kv = Object.fromEntries(s.rows.map((r) => [r[0], r[1]]));
    s.objects = s.rows.map((r) => Object.fromEntries(s.header.map((h, i) => [h, r[i] ?? ''])));
  }
  return sections;
}

/** Builds the engine input for the November 2026 case from sections 13a–13c. */
export function buildNov2026Input(sections) {
  const s = sections['13a'].kv;
  const settings = {
    firstDayTurn: specDate(s['First DAY turn']),
    publicHolidays: s['Public holidays'].split(/[;,]/).map((d) => specDate(d)),
    employee: { name: s.Name, epfNo: s['EPF No'], designation: s.Designation },
    locations: {
      'Approach Control Center': 'ATC duties at CACC',
      Tower: 'ATC duties at Tower',
      'PANS-OPS Office': 'PANS-OPS duties',
    },
    otDefaults: { description: 'ATC duties at CACC', reason: 'Staff shortage' },
    asOf: '2026-12-02', // date of the frozen snapshot
  };
  const log = sections['13b'].objects.map((o, i) => ({
    id: `e${i + 1}`,
    date: specDate(o.Date),
    turn: o.Turn,
    actualOn: o['Actual On'] || null,
    actualOff: o['Actual Off'] || null,
    location: o.Location,
    reason: o.Reason,
    remarks: o.Remarks,
  }));
  const days = {};
  const extrasByDate = {};
  for (const o of sections['13c'].objects) {
    const date = specDate(o.Date);
    if (o.Absent || o['SL Override']) days[date] = { absent: o.Absent || '', slOverride: o['SL Override'] || '' };
    if (o['Use As']) {
      const [rd, rt] = (o['Replaces Turn'] || '').split(' ');
      extrasByDate[date] = { useAs: o['Use As'], replaces: rd ? specDate(rd) : null, replacesTurn: rt || null };
    }
  }
  return { settings, log, extrasByDate, monthEnd: { days, extras: {} } };
}
