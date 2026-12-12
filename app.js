/* =====================================================
   NB Fitness Tracker — single-page PWA, data in localStorage
   ===================================================== */
'use strict';
const KEY = 'nb-fitness-v1';
let state = null;
let currentView = 'dashboard';
let draft = null;          // workout being logged/edited
let histFilter = 'all';
let progressEx = '';       // selected exercise for chart
let cmpTemplate = '';      // selected template for comparison
let openHistoryIds = new Set();

/* ---------- helpers ---------- */
const $ = sel => document.querySelector(sel);
const view = () => $('#view');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);

function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}
function saveState() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { toast('Save failed: storage full?'); } }

function parseDate(s) { return new Date(s); }
function fmtDate(s) {
  const d = parseDate(s);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
function fmtDateTime(s) {
  const d = parseDate(s);
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) +
    ' · ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
function toLocalInput(d) {
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
}
function daysAgo(s) {
  const ms = Date.now() - parseDate(s).getTime();
  return Math.max(0, Math.floor(ms / 86400000));
}
function startOfWeek(d) {
  const x = new Date(d); const day = (x.getDay() + 6) % 7; // Monday=0
  x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - day); return x;
}
const pad2 = n => String(n).padStart(2, '0');
// All week keys use LOCAL date components (never toISOString, which shifts days across timezones)
const localKey = d => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
const keyToDate = k => { const [y, m, dd] = k.split('-').map(Number); return new Date(y, m - 1, dd); };
function toLocalISO(d) { return localKey(d) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
const weekKey = d => localKey(startOfWeek(d));
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
const addWeeks = (d, n) => addDays(d, n * 7);

/* ---------- seed & state ---------- */
function buildStateFromSeed() {
  return {
    version: 1,
    settings: { restSec: 90, backupPrompt: true, lastBackup: null, snoozeUntil: null },
    warmupOptions: SEED.warmupOptions.slice(),
    cooldownOptions: SEED.cooldownOptions.slice(),
    exercises: SEED.exercises.map(e => ({ ...e })),
    templates: SEED.templates.map(t => ({ ...t, exerciseIds: t.exerciseIds.slice() })),
    sessions: SEED.sessions.map(s => ({ ...s, warmups: s.warmups.slice(), cooldowns: s.cooldowns.slice(),
      entries: s.entries.map(e => ({ exerciseId: e.exerciseId, status: e.status, sets: e.sets.map(x => ({ ...x })) })) })),
  };
}
function loadState() {
  try { const raw = localStorage.getItem(KEY); if (raw) state = JSON.parse(raw); } catch (e) { /* ignore */ }
  if (!state || !state.version) { state = buildStateFromSeed(); saveState(); }
}

/* ---------- model lookups ---------- */
const tpl = id => state.templates.find(t => t.id === id);
const tplName = id => (tpl(id) || { name: id.toUpperCase() }).name;
const ex = id => state.exercises.find(e => e.id === id);
const exName = id => (ex(id) || { name: '(removed exercise)' }).name;
const sessionsSorted = () => state.sessions.slice().sort((a, b) => parseDate(a.date) - parseDate(b.date));
const sessionsForTemplate = tid => sessionsSorted().filter(s => s.templateId === tid);

function lastWeightFor(exId) {
  for (let i = state.sessions.length - 1; i >= 0; i--) {
    const e = state.sessions[i].entries.find(en => en.exerciseId === exId);
    if (e) { for (let j = e.sets.length - 1; j >= 0; j--) { const w = e.sets[j].weight; if (w !== null && w !== undefined && w !== '') return w; } }
  }
  return '';
}
function lastSessionForTemplate(tid) { const s = sessionsForTemplate(tid); return s.length ? s[s.length - 1] : null; }
function suggestedTemplate() {
  let best = null, bestDate = null;
  for (const t of state.templates) {
    const last = lastSessionForTemplate(t.id);
    const d = last ? parseDate(last.date) : new Date(0);
    if (!bestDate || d < bestDate) { bestDate = d; best = t; }
  }
  return best ? best.id : (state.templates[0] || {}).id;
}

/* ---------- streaks ---------- */
function calcStreaks(minPerWeek = 3) {
  const counts = {};
  state.sessions.forEach(s => { const k = weekKey(parseDate(s.date)); counts[k] = (counts[k] || 0) + 1; });
  // A "streak week" = a week with at least minPerWeek workouts logged
  const weeks = new Set(Object.keys(counts).filter(k => counts[k] >= minPerWeek));
  let cur = 0, d = startOfWeek(new Date());
  if (!weeks.has(localKey(d))) d = addWeeks(d, -1);
  while (weeks.has(localKey(d))) { cur++; d = addWeeks(d, -1); }
  const ws = [...weeks].sort();
  let best = 0, run = 0, prev = null;
  for (const w of ws) {
    run = (prev && localKey(addWeeks(keyToDate(prev), 1)) === w) ? run + 1 : 1;
    if (run > best) best = run;
    prev = w;
  }
  return { current: cur, longest: best, totalWeeks: ws.length };
}
function workoutsThisWeek() {
  const ws = startOfWeek(new Date());
  return state.sessions.filter(s => parseDate(s.date) >= ws).length;
}

/* ---------- router ---------- */
const TITLES = { dashboard: 'Dashboard', log: 'Log Workout', history: 'History', progress: 'Progress', more: 'More', workout: draft ? '' : '', templates: 'Workout Templates', templateEdit: 'Edit Template', settings: 'Settings' };
function showView(name) {
  currentView = name;
  document.querySelectorAll('.navbtn').forEach(b => b.classList.toggle('active', b.dataset.view === (['templates','templateEdit','settings'].includes(name) ? 'more' : name)));
  $('#topbar-title').textContent = TITLES[name] || 'NB Fitness';
  const renderers = { dashboard: renderDashboard, log: renderLog, history: renderHistory, progress: renderProgress, more: renderMore, templates: renderTemplates, templateEdit: renderTemplateEdit, settings: renderSettings, workout: renderWorkoutForm };
  (renderers[name] || renderDashboard)();
  window.scrollTo(0, 0);
}
document.querySelectorAll('.navbtn').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));

/* =====================================================
   DASHBOARD
   ===================================================== */
function recentChangesFor(tid) {
  const list = sessionsForTemplate(tid);
  if (list.length < 2) return [];
  const cur = list[list.length - 1], prev = list[list.length - 2];
  const out = [];
  const wOf = (sess, exId) => {
    const e = sess.entries.find(en => en.exerciseId === exId);
    if (!e) return null;
    for (let j = e.sets.length - 1; j >= 0; j--) { const w = e.sets[j].weight; if (w !== null && w !== undefined && w !== '') return +w; }
    return null;
  };
  for (const entry of cur.entries) {
    const c = wOf(cur, entry.exerciseId), p = wOf(prev, entry.exerciseId);
    if (c === null) continue;
    const short = exName(entry.exerciseId).split(' - ')[0].split(' (')[0];
    if (p === null) out.push({ name: short, delta: null, cur: c });
    else if (c !== p) out.push({ name: short, delta: +(c - p).toFixed(1), cur: c });
  }
  return out;
}

function renderDashboard() {
  const st = calcStreaks();
  const wk = workoutsThisWeek();
  const last = state.sessions.length ? sessionsSorted()[state.sessions.length - 1] : null;
  const sugg = suggestedTemplate();

  let html = '';

  // backup banner
  if (backupPromptDue()) {
    html += `<div class="banner"><b>📦 Time for a backup</b><div class="muted">Your data lives in this browser. Download a backup so nothing is ever lost.</div>
      <div class="row"><button class="btn small" onclick="exportJSON()">Download backup</button>
      <button class="chip" onclick="snoozeBackup()">Later</button></div></div>`;
  }

  html += `<div class="grid3">
    <div class="stat"><div class="num">${wk}</div><div class="lbl">This week</div></div>
    <div class="stat"><div class="num">${st.current}</div><div class="lbl">Streak (wks)</div></div>
    <div class="stat"><div class="num">${st.longest}</div><div class="lbl">Best streak</div></div>
  </div>`;
  if (st.current === 0 && wk === 0) html += `<p class="muted" style="text-align:center;margin:6px 0 0">Streak = ${'<b>3+ workouts</b>'} in a week. Log one to get rolling!</p>`;

  html += `<div class="section-title">Your Workouts</div>`;
  for (const t of state.templates) {
    const ls = lastSessionForTemplate(t.id);
    const isNext = t.id === sugg;
    html += `<div class="tplcard tappable" onclick="startWorkout('${t.id}')">
      <div><span class="big">${esc(t.name)}</span> ${isNext ? '<span class="badge nextup">Next up</span>' : ''}
        <div class="muted">${ls ? 'Last: ' + fmtDate(ls.date) + ' (' + daysAgo(ls.date) + 'd ago)' : 'Never logged'}</div></div>
      <div style="font-size:1.3rem">▶</div></div>`;
  }

  // recent changes
  const changes = [];
  for (const t of state.templates) {
    const ch = recentChangesFor(t.id);
    if (ch.length) changes.push({ t, ch });
  }
  if (changes.length) {
    html += `<div class="section-title">Recent Changes</div>`;
    for (const { t, ch } of changes) {
      html += `<div class="card"><h3>${esc(t.name)}</h3>`;
      for (const c of ch) {
        if (c.delta === null) html += `<div class="row spread"><span>${esc(c.name)}</span><span class="badge nextup">new · ${c.cur} lbs</span></div>`;
        else {
          const cls = c.delta > 0 ? 'delta-pos' : 'delta-neg';
          const sign = c.delta > 0 ? '+' : '';
          html += `<div class="row spread"><span>${esc(c.name)}</span><span class="${cls}">${sign}${c.delta} → ${c.cur} lbs</span></div>`;
        }
      }
      html += `</div>`;
    }
  }

  // latest workout
  if (last) {
    const done = last.entries.filter(e => e.status === 'Completed').length;
    html += `<div class="section-title">Latest Workout</div>
      <div class="card tappable" onclick="viewSession('${last.id}')">
        <div class="row spread"><b>${esc(tplName(last.templateId))}</b><span class="muted">${fmtDateTime(last.date)}</span></div>
        <div class="muted" style="margin-top:4px">${done} of ${last.entries.length} exercises completed</div>
        <div style="margin-top:8px">${last.warmups.map(w => `<span class="wu-badge">${esc(w)}</span>`).join('')}</div>
      </div>`;
  }

  view().innerHTML = html;
}

function backupPromptDue() {
  const s = state.settings;
  if (!s.backupPrompt || !state.sessions.length) return false;
  if (s.snoozeUntil && Date.now() < s.snoozeUntil) return false;
  if (!s.lastBackup) return true;
  return (Date.now() - parseDate(s.lastBackup).getTime()) > 7 * 86400000;
}
function snoozeBackup() { state.settings.snoozeUntil = Date.now() + 3 * 86400000; saveState(); renderDashboard(); }

/* =====================================================
   WORKOUT LOGGING FORM (new + edit)
   ===================================================== */
function makeDefaultSets(exId) {
  const e = ex(exId);
  const sets = [{ weight: e && e.hasWeight ? lastWeightFor(exId) : null, reps: e ? e.defaultReps : '', notes: '' }];
  return sets;
}
function startWorkout(tid) {
  const t = tpl(tid);
  draft = {
    editId: null, templateId: tid, date: toLocalInput(new Date()),
    warmups: [], warmupNotes: '', cooldowns: [],
    entries: t.exerciseIds.map(id => ({ exerciseId: id, status: 'Completed', sets: makeDefaultSets(id) })),
  };
  showView('workout');
}
function editSession(id) {
  const s = state.sessions.find(x => x.id === id);
  if (!s) return;
  closeModal();
  draft = JSON.parse(JSON.stringify(s));
  draft.editId = s.id;
  draft.date = toLocalInput(parseDate(s.date));
  showView('workout');
}
function viewSession(id) {
  const s = state.sessions.find(x => x.id === id);
  if (!s) return;
  let html = `<div class="card"><div class="row spread"><h3 style="margin:0">${esc(tplName(s.templateId))}</h3><span class="muted">${fmtDateTime(s.date)}</span></div>`;
  if (s.warmups.length) html += `<div style="margin-top:8px">${s.warmups.map(w => `<span class="wu-badge">${esc(w)}</span>`).join('')}</div>`;
  if (s.warmupNotes) html += `<p class="muted">📝 ${esc(s.warmupNotes)}</p>`;
  for (const e of s.entries) {
    const eName = exName(e.exerciseId);
    let setTxt = e.sets.map(st => {
      const parts = [];
      if (st.weight !== null && st.weight !== undefined && st.weight !== '') parts.push(st.weight + ' lbs');
      if (st.reps) parts.push(st.reps + ' reps');
      return parts.join(' × ') || '—';
    }).join(' , ');
    html += `<div class="hrow"><span>${esc(eName)}${e.sets.some(st => st.notes) ? ' 📝' : ''}</span><span><span class="badge ${e.status.toLowerCase()}">${e.status}</span> <b>${esc(setTxt)}</b></span></div>`;
  }
  if (s.cooldowns.length) html += `<div style="margin-top:10px">${s.cooldowns.map(c => `<span class="wu-badge">${esc(c)}</span>`).join('')}</div>`;
  html += `<div class="row" style="margin-top:12px"><button class="btn small" onclick="editSession('${s.id}')">✏️ Edit</button>
    <button class="btn small danger" onclick="deleteSession('${s.id}')">Delete</button>
    <button class="btn small secondary" onclick="showView('history')">Back</button></div></div>`;
  openModal(html);
}

function renderWorkoutForm() {
  if (!draft) return renderLog();
  const t = tpl(draft.templateId);
  const isEdit = !!draft.editId;
  let html = `<div class="card">
    <div class="row spread"><h3 style="margin:0">${isEdit ? 'Edit' : 'Log'} ${esc(t ? t.name : '')}</h3>
    <span class="muted">${draft.entries.length} exercises</span></div>
    <label class="fld">Date & time</label>
    <input type="datetime-local" value="${esc(draft.date)}" oninput="draft.date=this.value">
  </div>`;

  // warmups
  html += `<div class="card"><h4>Warmups</h4>`;
  for (const w of state.warmupOptions) {
    const on = draft.warmups.includes(w);
    html += `<label class="check"><input type="checkbox" ${on ? 'checked' : ''} onchange="toggleDraftList('warmups','${esc(w).replace(/'/g, "\\'")}')"> ${esc(w)}</label>`;
  }
  html += `<label class="fld">Notes about warmup</label><textarea rows="2" placeholder="e.g. Didn't do the treadmill" oninput="draft.warmupNotes=this.value">${esc(draft.warmupNotes)}</textarea></div>`;

  // exercises
  draft.entries.forEach((entry, i) => {
    const e = ex(entry.exerciseId) || { name: '(removed)', hasWeight: false, defaultReps: '' };
    html += `<div class="excard">
      <div class="exname">${i + 1}. ${esc(e.name)}</div>
      <div class="exhint">${e.defaultReps ? 'Target: ' + esc(e.defaultReps) + ' reps' : ''}</div>
      <div class="statusbtns">`;
    for (const stt of ['Completed', 'Skipped', 'DNF']) {
      html += `<button class="sbtn ${entry.status === stt ? 'on-' + stt.toLowerCase() : ''}" onclick="setEntryStatus(${i},'${stt}')">${stt === 'Completed' ? '✓ Done' : stt}</button>`;
    }
    html += `</div>`;
    if (entry.status === 'Completed' && e.hasWeight) {
      html += `<div class="setrow" style="color:var(--muted);font-size:.72rem;font-weight:700"><span class="setnum">#</span><span class="w">LBS</span><span class="r">REPS</span><span class="n">NOTES</span><span style="width:28px"></span></div>`;
      entry.sets.forEach((set, j) => {
        html += `<div class="setrow">
          <span class="setnum">${j + 1}</span>
          <input class="w" type="number" inputmode="decimal" placeholder="—" value="${set.weight ?? ''}" oninput="draft.entries[${i}].sets[${j}].weight=this.value===''?null:+this.value">
          <input class="r" type="text" inputmode="text" placeholder="${esc(e.defaultReps || 'reps')}" value="${esc(set.reps || '')}" oninput="draft.entries[${i}].sets[${j}].reps=this.value">
          <input class="n" type="text" placeholder="note" value="${esc(set.notes || '')}" oninput="draft.entries[${i}].sets[${j}].notes=this.value">
          <button class="rm" onclick="removeSet(${i},${j})">✕</button>
        </div>`;
      });
      html += `<div class="row"><button class="btn small secondary" onclick="addSet(${i})">+ Set</button>
        <button class="btn small secondary" onclick="startRest(state.settings.restSec)">▶ Rest timer</button></div>`;
    }
    html += `</div>`;
  });

  // cooldowns
  html += `<div class="card"><h4>Cooldowns</h4>`;
  for (const c of state.cooldownOptions) {
    const on = draft.cooldowns.includes(c);
    html += `<label class="check"><input type="checkbox" ${on ? 'checked' : ''} onchange="toggleDraftList('cooldowns','${esc(c).replace(/'/g, "\\'")}')"> ${esc(c)}</label>`;
  }
  html += `</div>`;

  html += `<div class="row" style="margin-bottom:8px">
    <button class="btn" style="flex:1" onclick="saveDraft()">💾 ${isEdit ? 'Save Changes' : 'Save Workout'}</button>
    <button class="btn secondary" onclick="cancelDraft()">Cancel</button></div>`;
  view().innerHTML = html;
}

function toggleDraftList(field, val) {
  const arr = draft[field];
  const i = arr.indexOf(val);
  if (i >= 0) arr.splice(i, 1); else arr.push(val);
}
function setEntryStatus(i, stt) { draft.entries[i].status = stt; renderWorkoutForm(); }
function addSet(i) {
  const e = ex(draft.entries[i].exerciseId);
  draft.entries[i].sets.push({ weight: e && e.hasWeight ? (lastWeightFor(draft.entries[i].exerciseId) || '') : null, reps: e ? e.defaultReps : '', notes: '' });
  renderWorkoutForm();
}
function removeSet(i, j) { draft.entries[i].sets.splice(j, 1); if (!draft.entries[i].sets.length) draft.entries[i].sets.push({ weight: null, reps: '', notes: '' }); renderWorkoutForm(); }
function cancelDraft() { draft = null; showView(currentView === 'workout' ? 'dashboard' : currentView); }

function saveDraft() {
  if (!draft.entries.some(e => e.status)) { toast('Mark at least one exercise'); return; }
  const d = new Date(draft.date);
  if (isNaN(d)) { toast('Invalid date'); return; }
  const num = v => (v === '' || v === null || v === undefined) ? null : +v;
  const sess = {
    id: draft.editId || uid(), templateId: draft.templateId, date: toLocalISO(d),
    warmups: draft.warmups.slice(), warmupNotes: draft.warmupNotes, cooldowns: draft.cooldowns.slice(),
    entries: draft.entries.map(e => ({ exerciseId: e.exerciseId, status: e.status, sets: e.sets.map(s => ({ weight: num(s.weight), reps: String(s.reps ?? '').trim(), notes: String(s.notes ?? '').trim() })) })),
  };
  if (draft.editId) {
    const i = state.sessions.findIndex(s => s.id === draft.editId);
    if (i >= 0) state.sessions[i] = sess;
    toast('Workout updated ✓');
  } else {
    state.sessions.push(sess);
    toast('Workout saved ✓');
  }
  saveState(); draft = null; showView('dashboard');
}

function deleteSession(id) {
  if (!confirm('Delete this workout? This cannot be undone.')) return;
  state.sessions = state.sessions.filter(s => s.id !== id);
  saveState(); closeModal(); toast('Workout deleted');
  if (currentView === 'history') renderHistory(); else renderDashboard();
}

/* =====================================================
   LOG VIEW (pick workout)
   ===================================================== */
function renderLog() {
  const sugg = suggestedTemplate();
  let html = `<div class="card"><h3>Start a workout</h3><p class="muted" style="margin-top:0">Pick a routine — ${esc(tplName(sugg))} is next in your rotation.</p></div>`;
  for (const t of state.templates) {
    const ls = lastSessionForTemplate(t.id);
    html += `<div class="tplcard tappable" onclick="startWorkout('${t.id}')">
      <div><span class="big">${esc(t.name)}</span> ${t.id === sugg ? '<span class="badge nextup">Next up</span>' : ''}
        <div class="muted">${ls ? 'Last: ' + fmtDate(ls.date) : 'Never logged'}</div></div>
      <div style="font-size:1.3rem">▶</div></div>`;
  }
  html += `<p class="muted" style="text-align:center;margin-top:14px">Need a different routine? Manage templates under <b>More → Templates</b>.</p>`;
  view().innerHTML = html;
}

/* =====================================================
   HISTORY
   ===================================================== */
function renderHistory() {
  const list = sessionsSorted().reverse().filter(s => histFilter === 'all' || s.templateId === histFilter);
  let html = `<div class="filterbar">
    <button class="chip ${histFilter === 'all' ? 'on' : ''}" onclick="setHistFilter('all')">All</button>`;
  for (const t of state.templates) html += `<button class="chip ${histFilter === t.id ? 'on' : ''}" onclick="setHistFilter('${t.id}')">${esc(t.name)}</button>`;
  html += `</div>`;

  if (!list.length) html += `<p class="muted" style="text-align:center">No workouts yet.</p>`;

  for (const s of list) {
    const open = openHistoryIds.has(s.id);
    const done = s.entries.filter(e => e.status === 'Completed').length;
    html += `<div class="history-item ${open ? 'open' : ''}">
      <div class="history-head" onclick="toggleHistory('${s.id}')">
        <div><b>${esc(tplName(s.templateId))}</b> <span class="badge nextup" style="visibility:${done === s.entries.length ? 'hidden' : 'visible'}">${done}/${s.entries.length}</span>
          <div class="muted">${fmtDateTime(s.date)}</div></div>
        <div style="color:var(--muted)">${open ? '▲' : '▼'}</div>
      </div>
      <div class="history-body">`;
    if (s.warmupNotes) html += `<p class="muted" style="margin:4px 0">📝 ${esc(s.warmupNotes)}</p>`;
    for (const e of s.entries) {
      const setTxt = e.sets.map(st => {
        const p = [];
        if (st.weight !== null && st.weight !== undefined && st.weight !== '') p.push(st.weight + ' lbs');
        if (st.reps) p.push(st.reps + ' reps');
        return p.join(' × ');
      }).filter(Boolean).join(' , ');
      html += `<div class="hrow"><span>${esc(exName(e.exerciseId))}</span><span><span class="badge ${e.status.toLowerCase()}">${e.status}</span>${setTxt ? ' <b>' + esc(setTxt) + '</b>' : ''}</span></div>`;
    }
    if (s.cooldowns.length) html += `<div style="margin-top:8px">${s.cooldowns.map(c => `<span class="wu-badge">${esc(c)}</span>`).join('')}</div>`;
    html += `<div class="row" style="margin-top:10px"><button class="btn small secondary" onclick="editSession('${s.id}')">✏️ Edit</button>
      <button class="btn small danger" onclick="deleteSession('${s.id}')">Delete</button></div>
      </div></div>`;
  }
  view().innerHTML = html;
}
function setHistFilter(f) { histFilter = f; renderHistory(); }
function toggleHistory(id) { if (openHistoryIds.has(id)) openHistoryIds.delete(id); else openHistoryIds.add(id); renderHistory(); }

/* =====================================================
   PROGRESS + CHARTS
   ===================================================== */
function progressExercises() {
  // all exercises that appear in any session or template, in library order
  const ids = new Set();
  state.sessions.forEach(s => s.entries.forEach(e => ids.add(e.exerciseId)));
  state.templates.forEach(t => t.exerciseIds.forEach(id => ids.add(id)));
  return state.exercises.filter(e => ids.has(e.id));
}

function renderProgress() {
  const list = progressExercises();
  if (!progressEx.length || !list.find(e => e.id === progressEx)) progressEx = list.length ? list[0].id : '';

  let html = `<div class="section-title">Weight Progress</div><div class="card">
    <select onchange="progressEx=this.value;renderProgress()">
      ${list.map(e => `<option value="${e.id}" ${e.id === progressEx ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}
    </select>
    <div style="margin-top:12px"><canvas id="chart" width="600" height="240"></canvas></div>
    <p class="muted" id="chart-note" style="margin-bottom:0"></p>
  </div>`;

  html += `<div class="section-title">Last 3 Workouts — Side by Side</div><div class="card">
    <div class="row" style="margin-bottom:10px">`;
  for (const t of state.templates) html += `<button class="chip ${cmpTemplate === t.id ? 'on' : ''}" onclick="cmpTemplate='${t.id}';renderProgress()">${esc(t.name)}</button>`;
  html += `</div>`;
  html += comparisonTable(cmpTemplate && tpl(cmpTemplate) ? cmpTemplate : suggestedTemplate());
  html += `</div>`;
  view().innerHTML = html;

  drawExerciseChart();
}

function exercisePoints(exId) {
  const pts = [];
  for (const s of sessionsSorted()) {
    const e = s.entries.find(en => en.exerciseId === exId);
    if (!e) continue;
    let w = null, r = '';
    for (let j = e.sets.length - 1; j >= 0; j--) {
      const st = e.sets[j];
      if (w === null && st.weight !== null && st.weight !== undefined && st.weight !== '') w = +st.weight;
      if (!r && st.reps) r = st.reps;
    }
    if (w !== null) pts.push({ date: s.date, val: w, kind: 'lbs' });
    else if (r) pts.push({ date: s.date, val: parseFloat(r), kind: 'reps', raw: r });
  }
  return pts;
}

function drawExerciseChart() {
  const cv = $('#chart'); if (!cv) return;
  const e = ex(progressEx);
  const pts = exercisePoints(progressEx);
  const note = $('#chart-note');
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height, padL = 44, padR = 14, padT = 18, padB = 34;
  ctx.clearRect(0, 0, W, H);
  if (pts.length < 2) { if (note) note.textContent = pts.length ? 'Only one logged session so far — keep going!' : 'No weight data logged for this exercise yet.'; drawEmpty(ctx, W, H); return; }

  const vals = pts.map(p => p.val);
  let min = Math.min(...vals), max = Math.max(...vals);
  if (min === max) { min -= 5; max += 5; }
  const range = max - min; min -= range * 0.12; max += range * 0.12;

  const X = i => padL + (W - padL - padR) * (i / (pts.length - 1));
  const Y = v => padT + (H - padT - padB) * (1 - (v - min) / (max - min));

  // gridlines + y labels
  ctx.strokeStyle = '#2c3242'; ctx.fillStyle = '#9aa3b2'; ctx.font = '11px sans-serif'; ctx.textAlign = 'right';
  const steps = 4;
  for (let i = 0; i <= steps; i++) {
    const v = min + (max - min) * (i / steps); const y = Y(v);
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    ctx.fillText(String(Math.round(v)), padL - 6, y + 4);
  }
  // line
  ctx.strokeStyle = '#4f8cff'; ctx.lineWidth = 2.5; ctx.beginPath();
  pts.forEach((p, i) => { const x = X(i), y = Y(p.val); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.stroke();
  // points + value labels
  ctx.textAlign = 'center';
  pts.forEach((p, i) => {
    const x = X(i), y = Y(p.val);
    ctx.fillStyle = '#4f8cff'; ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fill();
    ctx.fillStyle = '#e8eaf0'; ctx.font = 'bold 11px sans-serif';
    ctx.fillText(String(p.raw ?? p.val), x, y - 9);
    ctx.fillStyle = '#9aa3b2'; ctx.font = '10px sans-serif';
    const d = parseDate(p.date);
    ctx.fillText((d.getMonth() + 1) + '/' + d.getDate(), x, H - 14);
  });
  if (note) note.textContent = `${e ? e.name : ''} — ${pts.length} sessions` + (pts[0].kind === 'reps' ? ' (reps)' : ' (lbs)');
}
function drawEmpty(ctx, W, H) {
  ctx.fillStyle = '#9aa3b2'; ctx.font = '13px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('No data to chart yet', W / 2, H / 2);
}

function comparisonTable(tid) {
  const t = tpl(tid);
  if (!t) return '<p class="muted">No workouts yet.</p>';
  const last3 = sessionsForTemplate(tid).slice(-3);
  if (!last3.length) return '<p class="muted">No ' + esc(t.name) + ' workouts logged yet.</p>';

  const wOf = (sess, exId) => {
    const e = sess.entries.find(en => en.exerciseId === exId);
    if (!e) return { txt: '—', delta: null };
    let w = null;
    for (let j = e.sets.length - 1; j >= 0; j--) { const v = e.sets[j].weight; if (v !== null && v !== undefined && v !== '') { w = +v; break; } }
    return { val: w, status: e.status };
  };

  let html = '<div style="overflow-x:auto"><table class="cmp"><tr><th>Exercise</th>';
  last3.forEach(s => html += `<th style="text-align:right">${fmtDate(s.date)}</th>`);
  html += '<th style="text-align:right">Change</th></tr>';

  for (const exId of t.exerciseIds) {
    html += `<tr><td>${esc(exName(exId))}</td>`;
    last3.forEach(s => {
      const r = wOf(s, exId);
      if (r.val !== null && r.val !== undefined) {
        html += `<td class="num">${r.val}</td>`;
      } else {
        html += `<td class="num muted">${r.status === 'Skipped' ? 'skip' : r.status === 'DNF' ? 'DNF' : '—'}</td>`;
      }
    });
    // change = last minus first known
    const vals = last3.map(s => { const r = wOf(s, exId); return (r.val === null || r.val === undefined) ? null : r.val; }).filter(v => v !== null);
    let changeTxt = '<span class="delta-zero">—</span>';
    if (vals.length >= 2) {
      const d = +(vals[vals.length - 1] - vals[0]).toFixed(1);
      if (d > 0) changeTxt = `<span class="delta-pos">+${d}</span>`;
      else if (d < 0) changeTxt = `<span class="delta-neg">${d}</span>`;
      else changeTxt = `<span class="delta-zero">0</span>`;
    }
    html += `<td class="num">${changeTxt}</td></tr>`;
  }
  html += '</table></div>';
  return html;
}

/* =====================================================
   REST TIMER
   ===================================================== */
let restTimer = null;
function fmtClock(sec) { return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
function startRest(sec) {
  restStop();
  let remaining = Math.max(5, Math.round(sec));
  const bar = $('#restbar'); bar.classList.remove('hidden', 'done');
  $('#restbar-time').textContent = fmtClock(remaining);
  restTimer = setInterval(() => {
    remaining--;
    if (remaining <= 0) {
      restStop(true);
      beep();
      if (navigator.vibrate) navigator.vibrate([250, 120, 250]);
      toast('Rest over — next set! 💪');
      return;
    }
    $('#restbar-time').textContent = fmtClock(remaining);
  }, 1000);
}
function restAdd(n) { startRest((restTimer ? 0 : 0) + parseInt($('#restbar-time').textContent.split(':')[0]) * 60 + parseInt($('#restbar-time').textContent.split(':')[1]) + n); }
function restStop(finished) {
  if (restTimer) { clearInterval(restTimer); restTimer = null; }
  const bar = $('#restbar');
  if (!finished) bar.classList.add('hidden');
  else { bar.classList.add('done'); setTimeout(() => bar.classList.add('hidden'), 4000); }
}
function beep() {
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.25, 0.5].forEach(t => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.connect(g); g.connect(ac.destination);
      o.frequency.value = 880; o.type = 'sine';
      g.gain.setValueAtTime(0.001, ac.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.3, ac.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + t + 0.18);
      o.start(ac.currentTime + t); o.stop(ac.currentTime + t + 0.2);
    });
  } catch (e) { /* audio blocked — vibration only */ }
}

/* =====================================================
   MODAL
   ===================================================== */
function openModal(html) { $('#modal').innerHTML = html; $('#modal').classList.remove('hidden'); $('#modal-backdrop').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); $('#modal-backdrop').classList.add('hidden'); }

/* =====================================================
   MORE MENU
   ===================================================== */
function renderMore() {
  view().innerHTML = `
    <div class="menu-item tappable" onclick="showView('templates')">🗂️ Workout Templates <span>›</span></div>
    <div class="menu-item tappable" onclick="showView('settings')">⚙️ Settings & Data <span>›</span></div>
    <div class="menu-item tappable" onclick="exportJSON()">📦 Download Backup (JSON)</div>
    <div class="menu-item tappable" onclick="exportCSV()">📄 Export Sessions (CSV)</div>
    <div class="menu-item tappable" onclick="exportXLSX()">📊 Export Sessions (Excel)</div>
    <p class="muted" style="text-align:center;margin-top:18px">NB Fitness Tracker · data stored on this device</p>`;
}

/* =====================================================
   TEMPLATES
   ===================================================== */
function renderTemplates() {
  let html = `<p class="muted">Edit your routines — add, remove, or reorder exercises. Changing a template never deletes your logged history.</p>`;
  for (const t of state.templates) {
    html += `<div class="card"><div class="row spread">
      <div><b style="font-size:1.05rem">${esc(t.name)}</b><div class="muted">${t.exerciseIds.length} exercises · ${sessionsForTemplate(t.id).length} sessions logged</div></div>
      <div class="row"><button class="btn small secondary" onclick="editingTemplate='${t.id}';showView('templateEdit')">✏️ Edit</button>
      <button class="btn small danger" onclick="deleteTemplate('${t.id}')">🗑</button></div></div></div>`;
  }
  html += `<button class="btn block" onclick="addTemplate()">+ New Template</button>
    <div style="height:10px"></div>
    <button class="btn secondary block" onclick="showView('more')">← Back</button>`;
  view().innerHTML = html;
}
let editingTemplate = '';

function addTemplate() {
  const name = prompt('Template name (e.g. A4):');
  if (!name) return;
  const t = { id: uid(), name: name.trim(), exerciseIds: [] };
  state.templates.push(t); saveState();
  editingTemplate = t.id; renderTemplateEdit();
}
function deleteTemplate(id) {
  const t = tpl(id);
  const n = sessionsForTemplate(id).length;
  if (!confirm(`Delete template "${t.name}"?` + (n ? `\n\nYour ${n} logged ${t.name} session(s) will remain in History.` : ''))) return;
  state.templates = state.templates.filter(x => x.id !== id);
  saveState(); renderTemplates();
}

function renderTemplateEdit() {
  const t = tpl(editingTemplate);
  if (!t) return showView('templates');
  let html = `<div class="card"><label class="fld">Template name</label>
    <input value="${esc(t.name)}" oninput="tpl('${t.id}').name=this.value;saveState()"></div>`;
  html += `<div class="card"><h4>Exercises (in order)</h4>`;
  t.exerciseIds.forEach((exId, i) => {
    const e = ex(exId) || { name: '(removed)' };
    html += `<div class="listline">
      <span class="grow">${i + 1}. ${esc(e.name)}${e.hasWeight ? ' <span class="muted">· lbs</span>' : ''}</span>
      <button class="chip" ${i === 0 ? 'disabled' : ''} onclick="moveEx(${i},-1)">↑</button>
      <button class="chip" ${i === t.exerciseIds.length - 1 ? 'disabled' : ''} onclick="moveEx(${i},1)">↓</button>
      <button class="chip danger" onclick="removeExFromTpl(${i})">✕</button>
    </div>`;
  });
  html += `</div>
    <button class="btn block" onclick="openAddExercise()">+ Add exercise to ${esc(t.name)}</button>
    <div style="height:10px"></div>
    <button class="btn secondary block" onclick="saveState();showView('templates')">← Done</button>`;
  view().innerHTML = html;
}
function moveEx(i, dir) {
  const t = tpl(editingTemplate);
  const j = i + dir;
  [t.exerciseIds[i], t.exerciseIds[j]] = [t.exerciseIds[j], t.exerciseIds[i]];
  saveState(); renderTemplateEdit();
}
function removeExFromTpl(i) {
  const t = tpl(editingTemplate);
  if (!confirm('Remove "' + exName(t.exerciseIds[i]) + '" from this template?')) return;
  t.exerciseIds.splice(i, 1); saveState(); renderTemplateEdit();
}
function openAddExercise() {
  const used = new Set(tpl(editingTemplate).exerciseIds);
  const available = state.exercises.filter(e => !used.has(e.id));
  let html = `<h3>Add exercise</h3>
    <select id="add-ex-sel" size="8" style="height:auto">
      <option value="">— create new —</option>
      ${available.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}
    </select>
    <div id="new-ex-fields" class="hidden">
      <label class="fld">New exercise name</label><input id="new-ex-name" placeholder="e.g. Cable Woodchoppers (x12)">
    </div>
    <div class="row" style="margin-top:14px">
      <button class="btn" onclick="confirmAddExercise()">Add</button>
      <button class="btn secondary" onclick="closeModal()">Cancel</button>
    </div>`;
  openModal(html);
  $('#add-ex-sel').addEventListener('change', e => $('#new-ex-fields').classList.toggle('hidden', e.target.value !== ''));
}
function confirmAddExercise() {
  const t = tpl(editingTemplate);
  const sel = $('#add-ex-sel').value;
  if (sel) { t.exerciseIds.push(sel); }
  else {
    const name = $('#new-ex-name').value.trim();
    if (!name) { toast('Enter a name'); return; }
    const e = { id: uid(), name, hasWeight: false, defaultReps: '' };
    // try to parse default reps like "(x12)"
    const m = name.match(/\(([^)]*)\)/);
    if (m) { const nums = m[1].match(/\d+/g); if (nums) e.defaultReps = nums.length > 1 ? nums[0] + '-' + nums[1] : nums[0]; }
    state.exercises.push(e); t.exerciseIds.push(e.id);
  }
  saveState(); closeModal(); renderTemplateEdit(); toast('Exercise added ✓');
}

/* =====================================================
   SETTINGS
   ===================================================== */
function renderSettings() {
  const s = state.settings;
  let html = `<div class="card"><h4>Rest Timer</h4>
    <label class="fld">Default rest (seconds)</label>
    <input type="number" inputmode="numeric" min="5" value="${s.restSec}" onchange="state.settings.restSec=Math.max(5,+this.value||90);saveState()">
    <div style="margin-top:8px"><button class="btn small secondary" onclick="startRest(state.settings.restSec)">▶ Test timer</button></div></div>`;

  html += `<div class="card"><h4>Backup Reminders</h4>
    <label class="check"><input type="checkbox" ${s.backupPrompt ? 'checked' : ''} onchange="state.settings.backupPrompt=this.checked;saveState()"> Show backup prompt on dashboard (weekly)</label>
    <div class="muted">${s.lastBackup ? 'Last backup: ' + fmtDateTime(s.lastBackup) : 'No backup yet.'}</div></div>`;

  html += `<div class="card"><h4>Data</h4>
    <div class="row">
      <button class="btn small" onclick="exportJSON()">⬇ Backup (JSON)</button>
      <button class="btn small secondary" onclick="document.getElementById('import-file').click()">⬆ Restore (JSON)</button>
    </div>
    <div class="row" style="margin-top:8px">
      <button class="btn small secondary" onclick="exportCSV()">CSV</button>
      <button class="btn small secondary" onclick="exportXLSX()">Excel</button>
    </div>
    <p class="muted" style="margin-bottom:0">Restore replaces everything currently in the app. Exports need internet only for the Excel format.</p></div>`;

  html += `<div class="section-title">Warmup Options</div><div class="card">` + optionEditor('warmupOptions') + `</div>`;
  html += `<div class="section-title">Cooldown Options</div><div class="card">` + optionEditor('cooldownOptions') + `</div>`;

  html += `<div class="section-title">Exercise Library</div><div class="card">`;
  for (const e of state.exercises) {
    html += `<div class="listline tappable" onclick="editExercise('${e.id}')"><span class="grow">${esc(e.name)}</span><span class="muted">${e.hasWeight ? 'lbs' : 'bw'}${e.defaultReps ? ' · ' + esc(e.defaultReps) + ' reps' : ''}</span><span>›</span></div>`;
  }
  html += `<div style="margin-top:10px"><button class="btn small secondary" onclick="addLibraryExercise()">+ Add exercise</button></div></div>`;

  html += `<div class="section-title">Danger Zone</div><div class="card">
    <button class="btn danger block" onclick="wipeAll()">Erase all data</button>
    <p class="muted" style="margin-bottom:0">Clears the app completely (back to the state seeded from your spreadsheet). Download a backup first if unsure.</p></div>`;

  html += `<div style="height:10px"></div><button class="btn secondary block" onclick="showView('more')">← Back</button>`;
  view().innerHTML = html;
}

function optionEditor(field) {
  let html = state[field].map((opt, i) => `<div class="listline">
    <input class="grow" value="${esc(opt)}" onchange="state['${field}'][${i}]=this.value;saveState()">
    <button class="chip danger" onclick="removeOption('${field}',${i})">✕</button></div>`).join('');
  html += `<div style="margin-top:10px"><button class="btn small secondary" onclick="addOption('${field}')">+ Add option</button></div>`;
  return html;
}
function addOption(field) {
  const v = prompt('New option:');
  if (!v || !v.trim()) return;
  state[field].push(v.trim()); saveState(); renderSettings();
}
function removeOption(field, i) {
  if (!confirm('Remove this option? (Past workouts keep their recorded values.)')) return;
  state[field].splice(i, 1); saveState(); renderSettings();
}

function editExercise(id) {
  const e = ex(id);
  openModal(`<h3>Edit exercise</h3>
    <label class="fld">Name</label><input id="ee-name" value="${esc(e.name)}">
    <label class="fld">Default reps (e.g. 10 or 8-10)</label><input id="ee-reps" value="${esc(e.defaultReps)}" placeholder="">
    <label class="check" style="margin-top:12px"><input type="checkbox" id="ee-weight" ${e.hasWeight ? 'checked' : ''}> Tracks weight (lbs)</label>
    <div class="row" style="margin-top:12px">
      <button class="btn" onclick="saveExerciseEdit('${id}')">Save</button>
      <button class="btn secondary" onclick="closeModal()">Cancel</button>
    </div>`);
}
function saveExerciseEdit(id) {
  const e = ex(id);
  e.name = $('#ee-name').value.trim() || e.name;
  e.defaultReps = $('#ee-reps').value.trim();
  e.hasWeight = $('#ee-weight').checked;
  saveState(); closeModal(); renderSettings(); toast('Saved ✓');
}
function addLibraryExercise() {
  const name = prompt('Exercise name:');
  if (!name || !name.trim()) return;
  state.exercises.push({ id: uid(), name: name.trim(), hasWeight: false, defaultReps: '' });
  saveState(); renderSettings();
}

function wipeAll() {
  if (!confirm('Erase ALL app data and re-seed from your spreadsheet?')) return;
  if (!confirm('Really sure? This deletes every workout logged in the app.')) return;
  localStorage.removeItem(KEY);
  state = buildStateFromSeed(); saveState();
  toast('Data reset'); showView('dashboard');
}

/* =====================================================
   BACKUP / EXPORT / IMPORT
   ===================================================== */
function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function stamp() { const d = new Date(); return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0'); }

function exportJSON() {
  download('fitness-backup-' + stamp() + '.json', JSON.stringify(state, null, 1), 'application/json');
  state.settings.lastBackup = new Date().toISOString(); state.settings.snoozeUntil = null; saveState();
  toast('Backup downloaded ✓');
  if (currentView === 'dashboard') renderDashboard();
}

document.getElementById('import-file').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  const r = new FileReader();
  r.onload = () => {
    try {
      const data = JSON.parse(r.result);
      if (!data.sessions || !data.templates) throw new Error('bad file');
      if (!confirm('Restore this backup? It replaces everything currently in the app (' + data.sessions.length + ' sessions).')) return;
      state = data; saveState(); toast('Backup restored ✓'); showView('dashboard');
    } catch (err) { toast('Could not read that file'); }
    e.target.value = '';
  };
  r.readAsText(file);
});

function sessionRows() {
  const rows = [];
  for (const s of sessionsSorted()) {
    const base = {
      Date: s.date, Workout: tplName(s.templateId),
      Warmups: s.warmups.join(', '), 'Warmup Notes': s.warmupNotes || '', Cooldowns: s.cooldowns.join(', '),
    };
    if (!s.entries.length) rows.push({ ...base, Exercise: '', Status: '', Set: '', Weight: '', Reps: '', Notes: '' });
    s.entries.forEach(en => {
      en.sets.forEach((st, i) => rows.push({
        ...base, Exercise: exName(en.exerciseId), Status: en.status, Set: i + 1,
        Weight: st.weight ?? '', Reps: st.reps || '', Notes: st.notes || '',
      }));
    });
  }
  return rows;
}
function exportCSV() {
  const rows = sessionRows();
  const cols = ['Date', 'Workout', 'Warmups', 'Warmup Notes', 'Exercise', 'Status', 'Set', 'Weight', 'Reps', 'Notes', 'Cooldowns'];
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const csv = [cols.join(',')].concat(rows.map(r => cols.map(c => q(r[c])).join(','))).join('\r\n');
  download('workouts-' + stamp() + '.csv', '\ufeff' + csv, 'text/csv');
  toast('CSV exported ✓');
}

function ensureXLSX() {
  return new Promise((resolve, reject) => {
    if (window.XLSX) return resolve();
    const s = document.createElement('script');
    s.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
    s.onload = resolve;
    s.onerror = () => reject(new Error('offline'));
    document.head.appendChild(s);
  });
}
async function exportXLSX() {
  toast('Preparing Excel export…');
  try { await ensureXLSX(); } catch (e) { toast('Excel export needs internet. Use CSV instead.'); return; }
  const rows = sessionRows();
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sessions');
  const tpls = XLSX.utils.json_to_sheet(state.templates.map(t => ({ Template: t.name, Exercises: t.exerciseIds.map(id => exName(id)).join(', ') })));
  XLSX.utils.book_append_sheet(wb, tpls, 'Templates');
  XLSX.writeFile(wb, 'workouts-' + stamp() + '.xlsx');
  toast('Excel exported ✓');
}

/* =====================================================
   INIT
   ===================================================== */
loadState();
showView('dashboard');
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
