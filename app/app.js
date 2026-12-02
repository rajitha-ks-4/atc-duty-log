// Duty Log app: screens on top of src/engine.js. Data stays in this browser
// (localStorage) unless the user exports a backup.
import { computeMonth, cycleTurn, SHIFTS } from '../src/engine.js';
import {
  MONTHS, addDays, dayNum, dayOfMonth, daysInMonth, fmtClaimDate, fmtDayMon, fmtDays,
  fmtDur, fmtTime, ordinal, parseTime,
} from '../src/time.js';
import { sampleState } from './sample.js';

const KEY = 'atc-duty-log-v1';
const PREVIEW = (() => { try { return window.self !== window.top; } catch { return true; } })();

// ---------- state ----------

function blankState() {
  const s = sampleState();
  return {
    ...s, isSample: false,
    employee: { name: '', epfNo: '', designation: '', costCenter: '', salaryScale: '', employer: '', otParticulars: s.employee.otParticulars },
    months: {}, log: [], ui: { month: todayIso().slice(0, 7), tab: 'log' },
  };
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* storage unavailable */ }
  return null;
}
let S = load() || sampleState();
let storageOk = true;
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); storageOk = true; } catch { storageOk = false; }
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const monthKeyOf = (iso) => iso.slice(0, 7);
const monthLabel = (key) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
function shiftMonth(key, k) {
  let y = Number(key.slice(0, 4));
  let m = Number(key.slice(5, 7)) + k;
  while (m < 1) { m += 12; y--; }
  while (m > 12) { m -= 12; y++; }
  return `${y}-${String(m).padStart(2, '0')}`;
}
function monthRec(key, create = false) {
  if (!S.months[key] && create) S.months[key] = { firstDayTurn: '', publicHolidays: [], monthEnd: { days: {}, extras: {} } };
  const m = S.months[key];
  if (m) { m.monthEnd ||= { days: {}, extras: {} }; m.monthEnd.days ||= {}; m.monthEnd.extras ||= {}; m.publicHolidays ||= []; }
  return m;
}

/** First DAY turn for a month: as set, else continue last month's cycle (flagged as a guess). */
function firstDayFor(key) {
  const m = S.months[key];
  if (m?.firstDayTurn) return { date: m.firstDayTurn, guessed: false };
  const prev = S.months[shiftMonth(key, -1)];
  if (prev?.firstDayTurn) {
    const start = `${key}-01`;
    for (let i = 0; i < 4; i++) {
      const d = addDays(start, i);
      if (cycleTurn(prev.firstDayTurn, d) === 'D') return { date: d, guessed: true };
    }
  }
  return null;
}

function settingsFor(key) {
  const fd = firstDayFor(key);
  if (!fd) return null;
  const m = S.months[key] || {};
  return {
    firstDayTurn: fd.date,
    publicHolidays: m.publicHolidays || [],
    employee: S.employee,
    locations: Object.fromEntries(S.locations.map((l) => [l.name, l.desc])),
    otDefaults: S.otDefaults,
    asOf: todayIso(),
  };
}

function inputFor(key, extraLog = []) {
  const settings = settingsFor(key);
  if (!settings) return null;
  const prevKey = shiftMonth(key, -1);
  const prevSettings = S.months[prevKey]?.firstDayTurn ? settingsFor(prevKey) : null;
  return {
    settings,
    log: [...S.log, ...extraLog],
    monthEnd: monthRec(key)?.monthEnd || { days: {}, extras: {} },
    previousMonth: prevSettings ? { settings: prevSettings, monthEnd: monthRec(prevKey).monthEnd } : undefined,
  };
}

function compute(key, extraLog) {
  const input = inputFor(key, extraLog);
  if (!input) return { error: 'noFirstDay' };
  try { return { result: computeMonth(input) }; } catch (e) { return { error: e.message }; }
}

// ---------- helpers ----------

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, root = document) => root.querySelector(sel);
const hrs = (m) => (m ? fmtDur(m) : '–');
const TURN_CLASS = { D: 'day', N: 'night', Off: 'off' };
const turnName = { D: 'Day', N: 'Night', Off: 'Off' };
const weekdayShort = (iso) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(dayNum(iso) * 864e5).getUTCDay()];
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
}
function uid() { return `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; }

// ---------- log screen ----------

let form = null;
function newForm(date = todayIso()) {
  return { id: null, date, turn: 'Day', actualOn: '', actualOff: '', location: S.locations[0]?.name || 'Approach Control Center', reason: '', remarks: '', showTimes: false };
}

function draftEntry() {
  return {
    id: '__draft', date: form.date, turn: form.turn, actualOn: form.actualOn || null, actualOff: form.actualOff || null,
    location: form.location, reason: form.reason, remarks: form.remarks,
  };
}

function draftCheck() {
  if (!form.date) return { text: 'Pick a date.' };
  if (form.turn === 'Other' && (!form.actualOn || !form.actualOff)) return { text: 'Enter both times for an Other turn.' };
  const key = monthKeyOf(form.date);
  const others = S.log.filter((e) => e.id !== form.id);
  const saveLog = S.log;
  S.log = others;
  const { result, error } = compute(key, [draftEntry()]);
  S.log = saveLog;
  if (error === 'noFirstDay') return { text: `Set the first DAY turn for ${monthLabel(key)} in Settings to see how this turn counts.` };
  if (error) return { text: error, bad: true };
  const e = result.entries.find((x) => x.id === '__draft');
  const d = result.days.find((x) => x.date === form.date);
  if (!e) return { text: '' };
  const rost = `Rostered ${turnName[d.rostered] || d.rostered}`;
  if (e.type === 'Roster') return { text: `${rost} · counts as your rostered turn · ${fmtDur(e.minutes)}`, kind: 'roster' };
  if (e.warning) return { text: `${rost} · ${e.warning}`, bad: true, kind: 'extra' };
  return { text: `${rost} · extra turn, OT by default · ${fmtDur(e.minutes)}`, kind: 'extra' };
}

function renderLog(res, key) {
  if (!form) form = newForm(monthKeyOf(todayIso()) === key ? todayIso() : `${key}-01`);
  const chk = draftCheck();
  const entries = S.log.filter((e) => monthKeyOf(e.date) === key)
    .sort((a, b) => (b.date + (b.turn === 'Night' ? 'b' : 'a')).localeCompare(a.date + (a.turn === 'Night' ? 'b' : 'a')));
  const byId = new Map((res.result?.entries || []).map((e) => [e.id, e]));
  const locOpts = S.locations.map((l) => `<option ${l.name === form.location ? 'selected' : ''}>${esc(l.name)}</option>`).join('');
  return `
  <section class="card entry" aria-labelledby="entry-h">
    <h2 id="entry-h">${form.prompt ? (form.pendingOff ? 'Sign on' : 'Sign off') : form.id ? 'Edit turn' : 'Log a turn'}</h2>
    ${form.prompt ? `<p class="banner loc">${esc(form.prompt)}</p>` : ''}
    <form id="entry-form" class="stack" novalidate>
      <div class="row2">
        <label class="field"><span>Date</span><input id="f-date" type="date" value="${esc(form.date)}" required></label>
        <div class="field"><span>Turn</span>
          <div class="seg" role="radiogroup" aria-label="Turn">
            ${['Day', 'Night', 'Other'].map((t) => `<button type="button" role="radio" aria-checked="${form.turn === t}" class="seg-btn ${form.turn === t ? 'on' : ''}" data-turn="${t}">${t}</button>`).join('')}
          </div>
        </div>
      </div>
      <p class="hint">${form.turn === 'Day' ? 'Std 08:30 – 16:30' : form.turn === 'Night' ? 'Std 16:30 – 08:30 next day · use the sign-on date' : 'Type both times'}</p>
      ${form.turn !== 'Other' && !form.showTimes && !form.actualOn && !form.actualOff
        ? '<button type="button" class="link" id="f-show-times">Signed on or off at a different time?</button>'
        : `<div class="row2">
            <label class="field"><span>Actual sign-on</span><input id="f-on" type="time" value="${esc(form.actualOn)}"></label>
            <label class="field"><span>Actual sign-off</span><input id="f-off" type="time" value="${esc(form.actualOff)}"></label>
          </div>`}
      <label class="field"><span>Location</span><select id="f-loc">${locOpts}</select></label>
      <div class="row2">
        <label class="field"><span>Reason for OT</span><input id="f-reason" type="text" value="${esc(form.reason)}" placeholder="${esc(S.otDefaults.reason)}"></label>
        <label class="field"><span>Remarks</span><input id="f-remarks" type="text" value="${esc(form.remarks)}"></label>
      </div>
      <p class="check ${chk.bad ? 'bad' : ''} ${chk.kind || ''}" id="f-check" aria-live="polite">${esc(chk.text)}</p>
      <div class="actions">
        ${form.id || form.prompt ? '<button type="button" class="btn ghost" id="f-cancel">Cancel</button>' : ''}
        <button type="submit" class="btn primary">${form.prompt ? (form.pendingOff ? 'Save sign-on' : 'Save sign-off') : form.id ? 'Save changes' : 'Save turn'}</button>
      </div>
    </form>
  </section>
  <section aria-labelledby="list-h">
    <h2 class="section-h" id="list-h">Logged in ${monthLabel(key)} <span class="count">${entries.length}</span></h2>
    ${entries.length ? `<ul class="strips">${entries.map((e) => {
      const x = byId.get(e.id);
      const on = x ? fmtTime(x.signOn) : e.actualOn || '';
      const off = x ? fmtTime(x.signOff) : e.actualOff || '';
      const cls = e.turn === 'Day' ? 'day' : e.turn === 'Night' ? 'night' : 'other';
      return `<li class="strip ${cls}">
        <button class="strip-main" data-edit="${esc(e.id)}" aria-label="Edit ${esc(fmtDayMon(e.date))} ${esc(e.turn)}">
          <span class="s-date"><b>${dayOfMonth(e.date)}</b><small>${weekdayShort(e.date)}</small></span>
          <span class="s-body"><span class="s-turn">${esc(e.turn)}${x ? ` <em class="tag ${x.type === 'Roster' ? 'tag-roster' : 'tag-extra'}">${x.type}</em>` : ''}${e.pendingOff ? ' <em class="tag tag-duty">On duty</em>' : ''}</span>
            <span class="mono">${esc(on)}–${esc(off)}</span>
            ${e.remarks ? `<small class="muted">${esc(e.remarks)}</small>` : ''}
            ${x?.warning ? `<small class="bad">${esc(x.warning)}</small>` : ''}</span>
          <span class="s-hrs mono">${x ? fmtDur(x.minutes) : ''}</span>
        </button>
        ${pendingDelete === e.id
          ? `<span class="del-confirm"><button class="btn danger sm" data-del-yes="${esc(e.id)}">Delete</button><button class="btn ghost sm" data-del-no>Keep</button></span>`
          : `<button class="icon-btn" data-del="${esc(e.id)}" aria-label="Delete this turn">×</button>`}
      </li>`;
    }).join('')}</ul>` : `<p class="empty">No turns logged for ${monthLabel(key)} yet. Each time you sign off, add the turn above.</p>`}
  </section>`;
}
let pendingDelete = null;

function bindLog() {
  const f = $('#entry-form');
  if (!f) return;
  const sync = () => {
    form.date = $('#f-date').value;
    form.actualOn = $('#f-on')?.value ?? form.actualOn;
    form.actualOff = $('#f-off')?.value ?? form.actualOff;
    form.location = $('#f-loc').value;
    form.reason = $('#f-reason').value;
    form.remarks = $('#f-remarks').value;
    const chk = draftCheck();
    const el = $('#f-check');
    el.textContent = chk.text; el.className = `check ${chk.bad ? 'bad' : ''} ${chk.kind || ''}`;
  };
  f.addEventListener('input', sync);
  f.addEventListener('change', sync);
  f.querySelectorAll('[data-turn]').forEach((b) => b.addEventListener('click', () => { sync(); form.turn = b.dataset.turn; render(); }));
  $('#f-show-times')?.addEventListener('click', () => { sync(); form.showTimes = true; render(); $('#f-on')?.focus(); });
  $('#f-cancel')?.addEventListener('click', () => { form = null; render(); });
  f.addEventListener('submit', (ev) => {
    ev.preventDefault();
    sync();
    if (!form.date) return toast('Pick a date first');
    if (form.turn === 'Other' && (!form.actualOn || !form.actualOff)) return toast('Enter both times for an Other turn');
    try { parseTime(form.actualOn); parseTime(form.actualOff); } catch { return toast('Times must be hh:mm'); }
    const rec = {
      id: form.id || uid(), date: form.date, turn: form.turn, actualOn: form.actualOn || null, actualOff: form.actualOff || null,
      location: form.location, reason: form.reason.trim(), remarks: form.remarks.trim(),
    };
    // A turn saved from the arrival prompt stays "on duty" until it is signed off.
    if (form.pendingOff && !form.actualOff) rec.pendingOff = true;
    const i = S.log.findIndex((e) => e.id === rec.id);
    if (i >= 0) S.log[i] = rec; else S.log.push(rec);
    S.ui.month = monthKeyOf(rec.date);
    monthRec(S.ui.month, true);
    const wasEdit = !!form.id;
    form = newForm(rec.date);
    save(); render();
    toast(rec.pendingOff ? `Signed on for the ${rec.turn} turn` : wasEdit ? 'Turn updated' : `${rec.turn} turn saved for ${fmtDayMon(rec.date)}`);
  });
  document.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
    const e = S.log.find((x) => x.id === b.dataset.edit);
    form = { ...newForm(), ...e, actualOn: e.actualOn || '', actualOff: e.actualOff || '', showTimes: !!(e.actualOn || e.actualOff) };
    render(); window.scrollTo({ top: 0, behavior: 'smooth' });
  }));
  document.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => { pendingDelete = b.dataset.del; render(); }));
  document.querySelectorAll('[data-del-no]').forEach((b) => b.addEventListener('click', () => { pendingDelete = null; render(); }));
  document.querySelectorAll('[data-del-yes]').forEach((b) => b.addEventListener('click', () => {
    S.log = S.log.filter((e) => e.id !== b.dataset.delYes);
    for (const m of Object.values(S.months)) delete m.monthEnd?.extras?.[b.dataset.delYes];
    pendingDelete = null; save(); render(); toast('Turn deleted');
  }));
}

// ---------- month review ----------

let openDay = null;
function renderMonth(res, key) {
  if (res.error) return needFirstDay(key, res.error);
  const r = res.result;
  const fd = firstDayFor(key);
  const missing = r.days.filter((d) => d.accounted.startsWith('✗'));
  const sl = r.shortLeave;
  const dutyOpts = r.days.filter((d) => SHIFTS[d.rostered])
    .map((d) => ({ value: d.date, label: `${fmtDayMon(d.date)} ${turnName[d.rostered]}` }));
  return `
  ${fd.guessed ? `<p class="banner">This month's roster is assumed to continue last month's cycle (first Day turn ${fmtDayMon(fd.date)}). <button class="link" data-goto="settings">Confirm in Settings</button></p>` : ''}
  <section class="summary card">
    <div class="sum-item ${missing.length ? 'bad' : 'ok'}"><b>${missing.length ? missing.length : '✓'}</b><span>${missing.length ? 'turns to sort out' : 'all turns accounted for'}</span></div>
    <div class="sum-item ${sl.allowance === 'OK' ? '' : 'bad'}"><b>${sl.full} + ${sl.half}</b><span>full + 30-min SL · ${sl.allowance}</span></div>
    <div class="sum-item"><b class="mono">${fmtDur(r.claim.totals.totalOtMin)}</b><span>OT to claim</span></div>
  </section>
  ${r.warnings.length ? `<ul class="warnings">${r.warnings.map((w) => `<li>${esc(fmtDayMon(w.date))}: ${esc(w.message)}</li>`).join('')}</ul>` : ''}
  <p class="hint">Tap a day to mark leave, change short leave, or say how an extra turn is used.</p>
  <ol class="days">
    ${r.days.map((d) => {
      const extras = r.extras.filter((x) => x.date === d.date);
      const open = openDay === d.date;
      const status = d.accounted ? `<span class="pill ${d.accounted.startsWith('✗') ? 'pill-bad' : 'pill-ok'}">${esc(d.accounted)}</span>` : '';
      const ph = (S.months[key]?.publicHolidays || []).includes(d.date);
      return `<li class="day-row ${TURN_CLASS[d.rostered] || 'off'} ${open ? 'open' : ''}">
        <button class="day-main" data-day="${d.date}" aria-expanded="${open}">
          <span class="s-date"><b>${dayOfMonth(d.date)}</b><small>${d.weekday}${ph ? ' · PH' : ''}</small></span>
          <span class="d-body">
            <span class="d-line"><span class="chip ${TURN_CLASS[d.rostered] || 'off'}">${d.rostered}</span>
              ${d.turnWorked !== d.rostered ? `<span class="arrow" aria-label="worked as">→</span><b>${esc(d.turnWorked)}</b>` : ''}
              ${d.signOn !== null ? `<span class="mono muted">${fmtTime(d.signOn)}–${fmtTime(d.signOff)}</span>` : ''}</span>
            ${d.extraTurnText ? `<span class="d-line small">+ ${esc(d.extraTurnText)}</span>` : ''}
            ${d.description ? `<span class="d-line small muted">${esc(d.description)}</span>` : ''}
            ${status}
          </span>
          <span class="d-hrs mono"><span>${hrs(d.normalMin)}</span>${d.otMin ? `<span class="ot">OT ${fmtDur(d.otMin)}</span>` : ''}${d.leaveDays ? `<span class="lv">${fmtDays(d.leaveDays)} d</span>` : ''}</span>
        </button>
        ${open ? `<div class="day-edit stack">
          ${SHIFTS[d.cycleTurn] ? `<label class="field"><span>Absent</span>
            <select data-absent="${d.date}">
              <option value="" ${!d.absent ? 'selected' : ''}>No</option>
              <option value="Leave" ${d.absent === 'Leave' ? 'selected' : ''}>Leave (missed turn, leave charged)</option>
              <option value="Off" ${d.absent === 'Off' ? 'selected' : ''}>Off (turn taken off the roster)</option>
            </select></label>` : ''}
          ${d.rosterEntryId || d.slOverride ? `<label class="field"><span>Short leave ${d.shortMin ? `(${d.shortMin} min short, auto: ${esc(d.slAuto || 'none')})` : ''}</span>
            <select data-sl="${d.date}">
              ${[['', 'Automatic'], ['SL', 'SL'], ['SL 1/2', 'SL 1/2'], ['1/2 Day', '½ Day'], ['None', 'None']].map(([v, l]) => `<option value="${v}" ${d.slOverride === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select></label>` : ''}
          ${extras.map((x) => `<fieldset class="extra">
            <legend>${esc(x.turn)} ${fmtTime(x.signOn)}–${fmtTime(x.signOff)} · ${fmtDur(x.minutes)}</legend>
            <label class="field"><span>Use as</span>
              <select data-useas="${esc(x.id)}">
                ${[['OT', 'Overtime'], ['RC', 'Roster change'], ['ME', 'Mutual exchange']].map(([v, l]) => `<option value="${v}" ${x.useAs === v ? 'selected' : ''}>${l}</option>`).join('')}
              </select></label>
            ${x.useAs !== 'OT' ? `<label class="field"><span>Replaces turn</span>
              <select data-replaces="${esc(x.id)}">
                <option value="">Pick the turn it replaces</option>
                ${dutyOpts.map((o) => `<option value="${o.value}" ${x.replaces === o.value ? 'selected' : ''}>${o.label}</option>`).join('')}
              </select></label>` : ''}
          </fieldset>`).join('')}
          ${!SHIFTS[d.cycleTurn] && !extras.length ? '<p class="muted">Off day. Log a turn to claim it as OT or a roster change.</p>' : ''}
        </div>` : ''}
      </li>`;
    }).join('')}
  </ol>`;
}

function bindMonth(key) {
  document.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => {
    openDay = openDay === b.dataset.day ? null : b.dataset.day; render();
  }));
  const me = () => monthRec(key, true).monthEnd;
  const setDay = (date, k, v) => {
    const d = (me().days[date] ||= {});
    if (v) d[k] = v; else delete d[k];
    if (!Object.keys(d).length) delete me().days[date];
    save(); render();
  };
  document.querySelectorAll('[data-absent]').forEach((s) => s.addEventListener('change', () => setDay(s.dataset.absent, 'absent', s.value)));
  document.querySelectorAll('[data-sl]').forEach((s) => s.addEventListener('change', () => setDay(s.dataset.sl, 'slOverride', s.value)));
  document.querySelectorAll('[data-useas]').forEach((s) => s.addEventListener('change', () => {
    const x = (me().extras[s.dataset.useas] ||= {});
    x.useAs = s.value; if (s.value === 'OT') delete x.replaces;
    save(); render();
  }));
  document.querySelectorAll('[data-replaces]').forEach((s) => s.addEventListener('change', () => {
    const x = (me().extras[s.dataset.replaces] ||= {});
    x.replaces = s.value || undefined; save(); render();
  }));
}

function needFirstDay(key, error) {
  if (error !== 'noFirstDay') return `<p class="banner bad">Something in this month's data can't be calculated: ${esc(error)}</p>`;
  return `<section class="card stack">
    <h2>Set up ${monthLabel(key)}</h2>
    <p>Enter the date of your first DAY turn this month. The roster follows Day, Night, Off, Off from there.</p>
    <label class="field"><span>First DAY turn</span><input type="date" id="setup-first" min="${key}-01" max="${key}-${daysInMonth(Number(key.slice(0, 4)), Number(key.slice(5, 7)))}"></label>
    <div class="actions"><button class="btn primary" id="setup-save">Set roster</button></div>
  </section>`;
}
function bindSetup(key) {
  $('#setup-save')?.addEventListener('click', () => {
    const v = $('#setup-first').value;
    if (!v || monthKeyOf(v) !== key) return toast(`Pick a date in ${monthLabel(key)}`);
    monthRec(key, true).firstDayTurn = v; save(); render(); toast('Roster set');
  });
}

// ---------- claim screen ----------

function renderClaim(res, key) {
  if (res.error) return needFirstDay(key, res.error);
  const r = res.result;
  const t = r.claim.totals;
  const missing = r.days.filter((d) => d.accounted.startsWith('✗')).length;
  return `
  ${missing ? `<p class="banner bad">${missing} turn${missing > 1 ? 's are' : ' is'} not accounted for yet. <button class="link" data-goto="month">Review the month</button></p>` : ''}
  <section class="card totals">
    <h2>${monthLabel(key)} claim</h2>
    <dl class="kv">
      <div><dt>Hours to be worked</dt><dd class="mono">${fmtDur(t.requiredMin)}</dd></div>
      <div class="sub"><dt>(${r.month.days} days − ${t.weekends} weekend − ${t.publicHolidays} PH − ${fmtDays(t.leaveDays)} leave) × 8:00</dt><dd></dd></div>
      <div><dt>Hours worked</dt><dd class="mono">${fmtDur(t.workedMin)}</dd></div>
      <div><dt>Excess from the roster</dt><dd class="mono">${fmtDur(t.excessMin)}</dd></div>
      <div><dt>Extra OT</dt><dd class="mono">${fmtDur(t.extraMin)}</dd></div>
      <div class="grand"><dt>Total OT claimed</dt><dd class="mono">${fmtDur(t.totalOtMin)}</dd></div>
    </dl>
  </section>
  <div class="actions wrap">
    <button class="btn primary" data-print="claim">Claim Form PDF</button>
    <button class="btn primary" data-print="register">OT Work Register PDF</button>
  </div>
  <p class="hint">${PREVIEW ? 'This preview can\'t print or save files. In the app on your phone, the Claim Form opens Print (choose Save as PDF or Share) and the Work Register is made as a landscape PDF you can share.' : 'Claim Form opens Print: choose Save as PDF or Share. The Work Register is made as an A4 landscape PDF and opens the Share sheet.'}</p>
  <h2 class="section-h">Claim Form</h2>
  <div class="sheet-scroll"><div class="sheet-wrap">${claimSheets(r)}</div></div>
  <h2 class="section-h">OT Work Register</h2>
  <div class="sheet-scroll"><div class="sheet-wrap">${registerSheet(r)}</div></div>`;
}

const longDate = (iso) => `${ordinal(dayOfMonth(iso))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const dmy = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;

function claimSheets(r) {
  const e = S.employee;
  const t = r.claim.totals;
  const blanks = (n, cols) => Array.from({ length: Math.max(0, n) }, () => `<tr class="blank">${'<td>&nbsp;</td>'.repeat(cols)}</tr>`).join('');
  const att = r.claim.rows.map((x) => `<tr><td>${fmtClaimDate(x.date)}</td><td>${fmtTime(x.from, { pad: false })}</td><td>${fmtTime(x.to, { pad: false })}</td><td>${fmtDur(x.normalMin)}</td><td>${fmtDur(x.extraMin)}</td><td>${esc(x.description)}</td></tr>`).join('');
  const b = r.claim.sectionB.map((x) => `<tr><td>${fmtClaimDate(x.date)}</td><td>${fmtTime(x.from, { pad: false })}</td><td>${fmtTime(x.to, { pad: false })}</td><td>${fmtDur(x.minutes)}</td><td></td><td>${esc(x.description)}</td></tr>`).join('');
  const cols = '<colgroup><col style="width:15%"><col style="width:11%"><col style="width:11%"><col style="width:11%"><col style="width:12%"><col></colgroup>';
  const dots = (v = '') => `<span class="dots">${esc(v) || '&nbsp;'}</span>`;
  return `
  <article class="sheet portrait">
    <header class="p1-head">
      <p class="p1-title">Duty turns for the Month of <b>${monthLabel(r.month.start.slice(0, 7))}</b></p>
      <p class="p1-name"><span>Name: ${esc(e.name)}</span><span>EPF No: ${esc(e.epfNo)}</span></p>
    </header>
    <table class="ft lined">
      ${cols}
      <thead><tr><th>Date</th><th>From</th><th>To</th><th>Actual Normal Hours</th><th>Actual Extra Hours</th><th>Description</th></tr></thead>
      <tbody>${att}${blanks(40 - r.claim.rows.length, 6)}</tbody>
      <tfoot><tr><td></td><td></td><td></td><td>${fmtDur(t.normalMin)}</td><td>${fmtDur(t.extraMin)}</td><td></td></tr></tfoot>
    </table>
    <div class="p1-sign">
      <p>Attendance checked with the<br>Attendance register &amp; found Correct</p>
      <p class="sigrow"><span>Signature :</span>${dots()}</p>
      <p class="sigrow"><span>Date :</span>${dots()}</p>
    </div>
  </article>
  <article class="sheet portrait">
    <header class="p2-head">
      ${e.employer ? `<p class="u-title">${esc(e.employer)}</p>` : ''}
      <p class="u-title">OVERTIME CLAIM</p>
    </header>
    <div class="p2-id">
      <div class="kvs">
        <span>Name</span><span>:</span><span>${esc(e.name)}</span>
        <span>Designation</span><span>:</span><span>${esc(e.designation)}</span>
      </div>
      <div class="kvs">
        <span>Date</span><span>:</span><span>${longDate(r.month.end)}</span>
        <span>Cost Center</span><span>:</span><span>${esc(e.costCenter)}</span>
        <span>Salary Scale</span><span>:</span><span>${esc(e.salaryScale)}</span>
      </div>
    </div>
    <p>Rate of Overtime Rs. ……………… per hour.</p>
    <h4 class="rule-h">(A) PRIOR APPROVAL.</h4>
    <p>Particulars of Overtime work : ${esc(e.otParticulars)}</p>
    <p class="from-to">From <b>${dmy(r.month.start)}</b> to <b>${dmy(r.month.end)}</b> no of hours/days required</p>
    <p>Signature of Authorising Officer</p>
    <p class="sigrow"><span>Designation :</span>${dots()}</p>
    <p class="sigrow"><span>Date :</span>${dots()}</p>
    <h4 class="rule-h">(B) CLAIM <span class="spaced">EXTRA OVERTIME</span></h4>
    <table class="ft lined">
      ${cols}
      <thead><tr><th>Date</th><th>From</th><th>To</th><th>Actual No of Hours</th><th>No of Days Lieu Leave</th><th>Description</th></tr></thead>
      <tbody>${b}${blanks(16 - r.claim.sectionB.length, 6)}</tbody>
      <tfoot><tr><td></td><td></td><td></td><td>${fmtDur(r.claim.sectionBTotalMin)}</td><td></td><td></td></tr></tfoot>
    </table>
    <p><b>APPROVED</b></p>
    <div class="two-sigs"><span>Signature of Approving Officer</span><span>Signature of Claimant</span></div>
    <table class="sumtab">
      <tr><td>No. of hrs to be worked for the month :</td><td class="v">${fmtDur(t.requiredMin)}</td><td>Weekends :</td><td class="v">${t.weekends}</td></tr>
      <tr><td>No. of hrs worked in the month :</td><td class="v">${fmtDur(t.workedMin)}</td><td>Public Holidays :</td><td class="v">${t.publicHolidays}</td></tr>
      <tr><td>No. of hrs Excess from the roster :</td><td class="v">${fmtDur(t.excessMin)}</td><td>Leave :</td><td class="v">${fmtDays(t.leaveDays)}</td></tr>
      <tr><td>No. of hrs from extra O/T :</td><td class="v">${fmtDur(t.extraMin)}</td><td>Total :</td><td class="v">${fmtDays(t.totalOffDays)}</td></tr>
      <tr><td>Total number of O/T hrs claimed :</td><td class="v grand">${fmtDur(t.totalOtMin)}</td><td></td><td></td></tr>
    </table>
    <p>Checked and found correct</p>
    <p class="sig-under">Checking Officer</p>
  </article>`;
}

function registerSheet(r) {
  const e = S.employee;
  const rows = r.register.map((x) => `<tr><td>${fmtClaimDate(x.date)}</td><td>${esc(x.descriptionOfWork)}</td><td>${esc(x.reason)}</td><td>${esc(x.hoursText)}</td><td></td><td></td><td>${esc(x.commenced)}</td><td></td><td>${esc(x.ended)}</td><td>${fmtDur(x.minutes)}</td><td></td><td></td></tr>`).join('');
  const blanks = Array.from({ length: Math.max(0, 16 - r.register.length) }, () => `<tr class="blank">${'<td>&nbsp;</td>'.repeat(12)}</tr>`).join('');
  const w = [8, 12, 11, 11, 6.5, 6.5, 7.5, 7, 7.5, 5.5, 7, 7];
  return `<article class="sheet landscape">
    <p class="u-title plain">OVERTIME WORK REGISTER</p>
    <div class="reg-head">
      <p><span>Name:</span> <b>${esc(e.name)} (${esc(e.epfNo)})</b></p>
      <div><p><span>Month:</span> <b>${monthLabel(r.month.start.slice(0, 7))}</b></p><p><span>Designation:</span> <b>${esc(e.designation)}</b></p></div>
    </div>
    <table class="ft grid">
      <colgroup>${w.map((x) => `<col style="width:${x}%">`).join('')}</colgroup>
      <thead><tr><th>Date</th><th>Description of Work to be Done</th><th>Reasons for having to work Overtime</th><th>Hours During which Work is to be Done</th><th>Approved / Not Approved</th><th>Ints. of Approving Officer</th><th>Date and Time Work Commenced</th><th>Signature of Employee</th><th>Date and Time Work Ended</th><th>No. of hrs. Worked</th><th>Signature of Employee</th><th>Signature of Approving Officer</th></tr></thead>
      <tbody>${rows}${blanks}</tbody>
    </table>
  </article>`;
}

/**
 * OT Work Register as a real A4 landscape PDF. The page is drawn on a canvas
 * at 300 dpi with the phone's own Gill Sans (no font file is shipped), then
 * placed on a landscape page with jsPDF.
 */
const FORM_FONT = '"Gill Sans", "Gill Sans MT", "Gill Sans Nova", Calibri, "Trebuchet MS", sans-serif';

function registerCanvas(r) {
  const e = S.employee;
  const MM = 300 / 25.4; // px per mm at 300 dpi
  const W = 297; const H = 210; const M = 12;
  const c = document.createElement('canvas');
  c.width = Math.round(W * MM); c.height = Math.round(H * MM);
  const g = c.getContext('2d');
  g.scale(MM, MM); // draw in millimetres
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#000'; g.strokeStyle = '#000'; g.textBaseline = 'middle';
  const font = (pt, bold = false) => { g.font = `${bold ? '600 ' : ''}${(pt * 25.4) / 72}px ${FORM_FONT}`; };
  const text = (s, x, y, align = 'left') => { g.textAlign = align; g.fillText(s, x, y); };

  font(11, true); text('OVERTIME WORK REGISTER', W / 2, 18, 'center');
  font(9.5); text('Name:', M, 28); font(9.5, true); text(`${e.name} (${e.epfNo})`, M + 16, 28);
  const rx = W - M - 78;
  font(9.5); text('Month:', rx, 28); text('Designation:', rx, 33.5);
  font(9.5, true); text(monthLabel(r.month.start.slice(0, 7)), rx + 21, 28); text(e.designation || '', rx + 21, 33.5);

  const head = ['Date', 'Description of Work to be Done', 'Reasons for having to work Overtime', 'Hours During which Work is to be Done', 'Approved / Not Approved', 'Ints. of Approving Officer', 'Date and Time Work Commenced', 'Signature of Employee', 'Date and Time Work Ended', 'No. of hrs. Worked', 'Signature of Employee', 'Signature of Approving Officer'];
  const body = r.register.map((x) => [fmtClaimDate(x.date), x.descriptionOfWork, x.reason, x.hoursText, '', '', x.commenced, '', x.ended, fmtDur(x.minutes), '', '']);
  while (body.length < 14) body.push(Array(12).fill(''));
  const pct = [8, 12, 11, 11, 6.5, 6.5, 7.5, 7, 7.5, 5.5, 7, 7];
  const usable = W - 2 * M;
  const xs = [M];
  for (const p of pct) xs.push(xs[xs.length - 1] + (usable * p) / 100);
  const top = 39; const headH = 15; const rowH = 8.6;
  const bottom = top + headH + body.length * rowH;

  // wrap a cell's text into lines that fit its width
  const wrap = (s, w) => {
    const words = String(s).split(' '); const lines = []; let line = '';
    for (const word of words) {
      const t = line ? `${line} ${word}` : word;
      if (g.measureText(t).width > w && line) { lines.push(line); line = word; } else line = t;
    }
    if (line) lines.push(line);
    return lines;
  };
  const cell = (s, i, yMid, pt, bold) => {
    font(pt, bold);
    const w = xs[i + 1] - xs[i] - 1.6;
    const lines = wrap(s, w);
    const lh = (pt * 25.4) / 72 * 1.15;
    lines.forEach((ln, k) => text(ln, (xs[i] + xs[i + 1]) / 2, yMid + (k - (lines.length - 1) / 2) * lh, 'center'));
  };
  head.forEach((h, i) => cell(h, i, top + headH / 2, 8.5, true));
  body.forEach((row, ri) => row.forEach((v, i) => v && cell(v, i, top + headH + ri * rowH + rowH / 2, 8.5, false)));

  // grid: one continuous line per edge, so nothing breaks
  g.lineWidth = 0.25; g.beginPath();
  for (const x of xs) { g.moveTo(x, top); g.lineTo(x, bottom); }
  g.moveTo(M, top); g.lineTo(xs[xs.length - 1], top);
  for (let k = 0; k <= body.length; k++) { const y = top + headH + k * rowH; g.moveTo(M, y); g.lineTo(xs[xs.length - 1], y); }
  g.stroke();
  return c;
}

function registerPdf(r) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  doc.addImage(registerCanvas(r), 'PNG', 0, 0, 297, 210, undefined, 'FAST');
  doc.setProperties({ title: `OT Work Register ${monthLabel(r.month.start.slice(0, 7))}` });
  return doc;
}

async function sharePdf(doc, filename) {
  const blob = doc.output('blob');
  const file = new File([blob], filename, { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return; } catch (err) { if (err?.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

function bindClaim(res) {
  document.querySelectorAll('[data-print]').forEach((b) => b.addEventListener('click', async () => {
    const r = res.result;
    const which = b.dataset.print;
    const month = monthLabel(r.month.start.slice(0, 7));
    if (which === 'register') {
      if (document.fonts?.ready) await document.fonts.ready;
      if (!window.jspdf) return toast("The PDF maker didn't load. Reload the app and try again.");
      if (PREVIEW) return toast('Saving files works in the app on your phone, not in this preview');
      return sharePdf(registerPdf(r), `OT Work Register ${month}.pdf`);
    }
    if (PREVIEW) return toast('Printing works in the app on your phone, not in this preview');
    $('#print-root').innerHTML = claimSheets(r);
    $('#page-style').textContent = '@page { size: A4 portrait; margin: 12mm; }';
    const prevTitle = document.title;
    document.title = `OT Claim Form ${month}`;
    window.print();
    setTimeout(() => { document.title = prevTitle; }, 500);
  }));
}

// ---------- settings ----------

function renderSettings(key) {
  const m = monthRec(key) || { firstDayTurn: '', publicHolidays: [] };
  const fd = firstDayFor(key);
  const e = S.employee;
  const fld = (id, label, val, attrs = '') => `<label class="field"><span>${label}</span><input id="${id}" value="${esc(val)}" ${attrs}></label>`;
  return `
  ${S.isSample ? `<p class="banner">You're looking at example data (the November 2026 test case, with a sample name). <button class="link" id="start-fresh">Start fresh with my own data</button></p>` : ''}
  <section class="card stack">
    <h2>${monthLabel(key)}</h2>
    <label class="field"><span>First DAY turn</span><input type="date" id="s-first" value="${esc(m.firstDayTurn || '')}" min="${key}-01" max="${key}-${daysInMonth(Number(key.slice(0, 4)), Number(key.slice(5, 7)))}"></label>
    ${!m.firstDayTurn && fd ? `<p class="hint">Not set. Continuing last month's cycle gives ${fmtDayMon(fd.date)}.</p>` : ''}
    <div class="field"><span>Public holidays</span>
      <ul class="chips">${(m.publicHolidays || []).slice().sort().map((d) => `<li><span>${fmtDayMon(d)} ${weekdayShort(d)}</span><button class="icon-btn sm" data-ph-del="${d}" aria-label="Remove ${fmtDayMon(d)}">×</button></li>`).join('') || '<li class="muted">None</li>'}</ul>
      <div class="inline"><input type="date" id="s-ph" min="${key}-01" max="${key}-${daysInMonth(Number(key.slice(0, 4)), Number(key.slice(5, 7)))}" aria-label="Add a public holiday"><button class="btn ghost sm" id="s-ph-add">Add</button></div>
    </div>
  </section>
  <section class="card stack">
    <h2>You</h2>
    ${fld('s-name', 'Name', e.name)}
    <div class="row2">${fld('s-epf', 'EPF No', e.epfNo, 'inputmode="numeric"')}${fld('s-desig', 'Designation', e.designation)}</div>
    <div class="row2">${fld('s-cc', 'Cost Center', e.costCenter)}${fld('s-scale', 'Salary Scale', e.salaryScale)}</div>
    ${fld('s-employer', 'Employer name (top of the OT claim)', e.employer)}
    ${fld('s-part', 'Particulars of overtime work', e.otParticulars)}
  </section>
  <section class="card stack">
    <h2>OT defaults</h2>
    <div class="row2">${fld('s-otdesc', 'Description of work', S.otDefaults.description)}${fld('s-otreason', 'Reason for OT', S.otDefaults.reason)}</div>
    <div class="field"><span>Work locations → description on the register</span>
      <div class="loc-list">${S.locations.map((l, i) => `<div class="inline"><input data-loc-name="${i}" value="${esc(l.name)}" aria-label="Location"><input data-loc-desc="${i}" value="${esc(l.desc)}" aria-label="Description of work"><button class="icon-btn sm" data-loc-del="${i}" aria-label="Remove location">×</button></div>`).join('')}</div>
      <button class="btn ghost sm" id="loc-add">Add location</button>
    </div>
  </section>
  <section class="card stack">
    <h2>Location prompts</h2>
    <p class="muted">Your iPhone can open the app when you arrive at work and when you leave, with the sign-on or sign-off ready to save. Times are taken from the moment it opens: arriving early or up to 5 minutes late records the standard sign-on, and leaving after the end or up to 5 minutes before it records the standard sign-off. Outside that grace period the actual time is filled in. You can change either before saving.</p>
    ${[['signon', 'Arrive link'], ['signoff', 'Leave link']].map(([a, l]) => `<div class="field"><span>${l}</span><div class="inline"><input readonly value="${esc(appUrl())}?action=${a}" aria-label="${l}"><button class="btn ghost sm" data-copy-url="${a}">Copy</button></div></div>`).join('')}
    <details class="howto">
      <summary>Set it up in Shortcuts</summary>
      <ol>
        <li>Open the <b>Shortcuts</b> app, tap <b>Automation</b>, then <b>+</b> (or <b>New Automation</b>).</li>
        <li>Choose <b>Arrive</b>. Tap <b>Location</b>, search for the Approach Control Center, and drag the circle down to a small radius, about 200 m.</li>
        <li>Pick <b>Run After Confirmation</b> if you want a notification to tap, or <b>Run Immediately</b>. Tap <b>Next</b>.</li>
        <li>Add the action <b>Open URLs</b> and paste the Arrive link above. Tap <b>Done</b>.</li>
        <li>Make a second automation the same way, choosing <b>Leave</b>, the same place, a larger radius such as 1 km, and the Leave link.</li>
      </ol>
      <p class="hint">Shortcuts opens links in Safari, and on iPhone a home-screen app keeps its data apart from Safari. Use the app in Safari, or move your data across with Download backup and Import backup.</p>
    </details>
  </section>
  <section class="card stack">
    <h2>Backup</h2>
    <p class="muted">Your data stays on this phone. Export a backup now and then, and import it on a new phone.${storageOk ? '' : ' <b class="bad">This browser is not saving data: export before you close it.</b>'}</p>
    <div class="actions wrap start">
      <button class="btn ghost" id="b-export">Download backup</button>
      <button class="btn ghost" id="b-copy">Copy backup text</button>
      <label class="btn ghost" for="b-file">Import backup</label><input type="file" id="b-file" accept="application/json,.json" hidden>
    </div>
    ${pendingImport ? `<p class="banner">Replace everything in the app with the backup from ${esc(pendingImport.when)}? <button class="btn danger sm" id="b-import-yes">Replace</button> <button class="btn ghost sm" id="b-import-no">Cancel</button></p>` : ''}
    ${confirmFresh ? `<p class="banner">Clear the example data and start with an empty log? <button class="btn danger sm" id="fresh-yes">Clear</button> <button class="btn ghost sm" id="fresh-no">Cancel</button></p>` : ''}
  </section>`;
}
let pendingImport = null;
let confirmFresh = false;

function bindSettings(key) {
  const onChange = (id, fn) => $(id)?.addEventListener('change', (ev) => { fn(ev.target.value.trim()); save(); });
  onChange('#s-first', (v) => { monthRec(key, true).firstDayTurn = v; render(); });
  onChange('#s-name', (v) => { S.employee.name = v; });
  onChange('#s-epf', (v) => { S.employee.epfNo = v; });
  onChange('#s-desig', (v) => { S.employee.designation = v; });
  onChange('#s-cc', (v) => { S.employee.costCenter = v; });
  onChange('#s-scale', (v) => { S.employee.salaryScale = v; });
  onChange('#s-employer', (v) => { S.employee.employer = v; });
  onChange('#s-part', (v) => { S.employee.otParticulars = v; });
  onChange('#s-otdesc', (v) => { S.otDefaults.description = v; });
  onChange('#s-otreason', (v) => { S.otDefaults.reason = v; });
  $('#s-ph-add')?.addEventListener('click', () => {
    const v = $('#s-ph').value;
    if (!v || monthKeyOf(v) !== key) return toast(`Pick a date in ${monthLabel(key)}`);
    const m = monthRec(key, true);
    if (!m.publicHolidays.includes(v)) m.publicHolidays.push(v);
    save(); render();
  });
  document.querySelectorAll('[data-ph-del]').forEach((b) => b.addEventListener('click', () => {
    const m = monthRec(key, true); m.publicHolidays = m.publicHolidays.filter((d) => d !== b.dataset.phDel); save(); render();
  }));
  document.querySelectorAll('[data-loc-name]').forEach((i) => i.addEventListener('change', () => { S.locations[i.dataset.locName].name = i.value.trim(); save(); }));
  document.querySelectorAll('[data-loc-desc]').forEach((i) => i.addEventListener('change', () => { S.locations[i.dataset.locDesc].desc = i.value.trim(); save(); }));
  document.querySelectorAll('[data-loc-del]').forEach((b) => b.addEventListener('click', () => { S.locations.splice(Number(b.dataset.locDel), 1); save(); render(); }));
  $('#loc-add')?.addEventListener('click', () => { S.locations.push({ name: '', desc: '' }); render(); });
  const backupText = () => JSON.stringify({ app: 'atc-duty-log', exportedAt: new Date().toISOString(), data: S }, null, 1);
  document.querySelectorAll('[data-copy-url]').forEach((btn) => btn.addEventListener('click', () => {
    navigator.clipboard?.writeText(`${appUrl()}?action=${btn.dataset.copyUrl}`).then(() => toast('Link copied'), () => toast('Copy was blocked by this browser'));
  }));
  $('#b-export')?.addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([backupText()], { type: 'application/json' }));
    a.download = `duty-log-backup-${todayIso()}.json`;
    document.body.append(a); a.click(); a.remove();
    if (PREVIEW) toast('Downloads are blocked in this preview. Use Copy backup text.');
  });
  $('#b-copy')?.addEventListener('click', () => {
    navigator.clipboard?.writeText(backupText()).then(() => toast('Backup copied'), () => toast('Copy was blocked by this browser'));
  });
  $('#b-file')?.addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    try {
      const j = JSON.parse(await file.text());
      if (j.app !== 'atc-duty-log' || !j.data?.log) throw new Error();
      pendingImport = { data: j.data, when: new Date(j.exportedAt).toLocaleString() };
      render();
    } catch { toast("That file isn't a Duty Log backup"); }
  });
  $('#b-import-yes')?.addEventListener('click', () => { S = pendingImport.data; pendingImport = null; save(); form = null; render(); toast('Backup restored'); });
  $('#b-import-no')?.addEventListener('click', () => { pendingImport = null; render(); });
  $('#start-fresh')?.addEventListener('click', () => { confirmFresh = true; render(); });
  $('#fresh-yes')?.addEventListener('click', () => { S = blankState(); confirmFresh = false; form = null; save(); render(); toast('Example data cleared'); });
  $('#fresh-no')?.addEventListener('click', () => { confirmFresh = false; render(); });
}

// ---------- arrive / leave prompts (opened by iPhone Shortcuts automations) ----------

const SITE_URL = 'https://rajitha-ks-4.github.io/atc-duty-log/';
const appUrl = () => (PREVIEW || !/^https?:/.test(location.protocol) ? SITE_URL : location.origin + location.pathname);

const hm = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
const STD = { Day: { on: 510, off: 990 }, Night: { on: 990, off: 510 } };
const GRACE = 5; // minutes: up to 5 late in or 5 early out still records the standard time

function handleLocationAction(action) {
  const now = new Date();
  const t = now.getHours() * 60 + now.getMinutes();
  const today = todayIso();
  if (action === 'signon') {
    const fd = firstDayFor(monthKeyOf(today));
    const rost = fd ? cycleTurn(fd.date, today) : null;
    const turn = rost === 'D' && t < 990 ? 'Day' : rost === 'N' && t >= 720 ? 'Night' : t < 720 ? 'Day' : 'Night';
    // Arriving early is not signing on early: only a late arrival changes the sign-on time.
    const late = t - STD[turn].on > GRACE ? t - STD[turn].on : 0;
    form = { ...newForm(today), turn, actualOn: late ? hm(t) : '', showTimes: !!late, pendingOff: true,
      prompt: `You arrived at ${hm(t)}. Check the turn and save to sign on${late ? ` (${late} min after ${hm(STD[turn].on)})` : ''}.` };
  } else {
    const yesterday = addDays(today, -1);
    const open = S.log.filter((e) => e.pendingOff && (e.date === today || e.date === yesterday))
      .sort((a, b) => (b.date + b.turn).localeCompare(a.date + a.turn))[0];
    const base = open || { ...newForm(t < 720 ? yesterday : today), turn: t < 720 ? 'Night' : 'Day' };
    const std = STD[base.turn];
    // Leaving after the end of the turn is a normal sign-off; leaving before it is an early sign-off.
    // Minutes before the standard end of the turn, counted from the turn's own date.
    const leftAt = (base.date === today ? 0 : 1440) + t;
    const endAt = base.turn === 'Night' ? 1440 + std.off : std?.off;
    const early = base.turn === 'Other' || endAt - leftAt > GRACE;
    const off = early ? hm(t) : '';
    form = { ...newForm(base.date), ...base, actualOn: base.actualOn || '', actualOff: off, showTimes: !!(base.actualOn || off), pendingOff: false,
      prompt: open ? `You left at ${hm(t)}. Save to sign off the ${base.turn} turn of ${fmtDayMon(base.date)}.`
        : `You left at ${hm(t)}, but there was no sign-on to close. Check the date and turn, then save.` };
  }
  S.ui.tab = 'log';
  S.ui.month = monthKeyOf(form.date);
}

// ---------- shell ----------

const svg = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICONS = {
  log: svg('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>'),
  month: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  claim: svg('<path d="M6 3h9l3 3v15H6z"/><path d="M9 12h6M9 16h6M9 8h3"/>'),
  settings: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>'),
};

const TABS = [
  { id: 'log', label: 'Log' },
  { id: 'month', label: 'Month' },
  { id: 'claim', label: 'Claim' },
  { id: 'settings', label: 'Setup' },
];

function render() {
  const key = S.ui.month;
  const tab = S.ui.tab;
  const res = compute(key);
  $('#month-label').textContent = monthLabel(key);
  $('#sample-flag').hidden = !S.isSample;
  document.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-current', b.dataset.tab === tab ? 'page' : 'false'));
  const view = $('#view');
  if (tab === 'log') { view.innerHTML = renderLog(res, key); bindLog(); }
  if (tab === 'month') { view.innerHTML = renderMonth(res, key); bindMonth(key); bindSetup(key); }
  if (tab === 'claim') { view.innerHTML = renderClaim(res, key); if (!res.error) bindClaim(res); bindSetup(key); }
  if (tab === 'settings') { view.innerHTML = renderSettings(key); bindSettings(key); }
  document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => go(b.dataset.goto)));
}
function go(tab) { S.ui.tab = tab; save(); render(); window.scrollTo(0, 0); }

$('#tabs').innerHTML = TABS.map((t) => `<button class="tab" data-tab="${t.id}"><span class="tab-ico" aria-hidden="true">${ICONS[t.id]}</span><span>${t.label}</span></button>`).join('');
document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => go(b.dataset.tab)));
$('#prev-month').addEventListener('click', () => { S.ui.month = shiftMonth(S.ui.month, -1); form = null; openDay = null; save(); render(); });
$('#next-month').addEventListener('click', () => { S.ui.month = shiftMonth(S.ui.month, 1); form = null; openDay = null; save(); render(); });
const startAction = new URLSearchParams(location.search).get('action');
if (startAction === 'signon' || startAction === 'signoff') {
  handleLocationAction(startAction);
  try { history.replaceState(null, '', location.pathname + location.hash); } catch { /* ignore */ }
}
render();
