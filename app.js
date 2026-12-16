'use strict';

const STORE_KEY = 'values-homework-v1';

const DEFAULT_STATE = {
  version: 1,
  settings: {
    startDate: '2026-11-30',
    days: 28,
    reminderTime: '20:30'
  },
  plan: {
    values: [
      'Be part of a group',
      'Behave respectfully',
      'Be self-respected',
      'Be secure',
      'See the good of things'
    ],
    chosenValue: 'See the good of things',
    goal: 'Each day for the next 4 weeks, write down 3 good things I noticed that day, including one small or ordinary thing.',
    actionSteps: [
      'Tonight: write down one good thing on a note or in my phone.',
      'Set a phone reminder around 8:30 PM that says "3 good things."',
      'Each evening: notice 3 good things in your surroundings and write a short phrase for each.',
      'When you catch a critical thought, add "and what\'s good about this?"',
      'Weekly: review the list and pick the one that surprised you most.'
    ]
  },
  entries: {},
  reviews: {},
  avoidance: {},
  meta: {
    lastOpenedAt: null
  }
};

const STEP_DEFS = [
  {
    key: 'notice',
    label: 'Took a short break and noticed 3 good things in my surroundings',
    hint: 'Pause for a minute and name three good things you can see, hear, or feel.'
  },
  {
    key: 'critical',
    label: 'Caught a critical thought and added "and what\'s good about this?"',
    hint: 'Notice the critical thought, then look for one good thing about the situation.'
  },
  {
    key: 'reminder',
    label: 'Used my evening reminder to write 3 good things',
    hint: 'Let the reminder cue the nightly practice instead of relying on memory.'
  }
];

let state;
let diaryDate = todayKey();
let viewDate = todayKey();
let avoidDate = todayKey();
let reviewWeek = mondayKey(new Date());
let calCursor = new Date();
let deferredPrompt = null;
let previousLastOpenedAt = null;
let recoveryDismissed = false;
let summarySince = '';
let dataFileHandle = null;
let pendingFileHandle = null;
let renderedDayKey = '';
let fileWriteBusy = false;
let fileWriteAgain = false;

const $ = (id) => document.getElementById(id);

function todayKey() {
  return toKey(new Date());
}

function toKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function fromKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function daysBetweenKeys(a, b) {
  return Math.round((fromKey(b) - fromKey(a)) / 86400000);
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function mondayKey(date) {
  const day = startOfDay(date);
  const offset = (day.getDay() + 6) % 7;
  return toKey(addDays(day, -offset));
}

function formatDate(key) {
  return fromKey(key).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function cloneDefault() {
  return JSON.parse(JSON.stringify(DEFAULT_STATE));
}

function normalizeEntry(entry = {}) {
  return {
    goodThings: Array.isArray(entry.goodThings) ? entry.goodThings.slice(0, 3).map((thing) => String(thing ?? '')) : [],
    ordinary: Boolean(entry.ordinary),
    steps: {
      notice: Boolean(entry.steps && entry.steps.notice),
      critical: Boolean(entry.steps && entry.steps.critical),
      reminder: Boolean(entry.steps && entry.steps.reminder)
    },
    diary: {
      value: entry.diary && entry.diary.value ? entry.diary.value : '',
      goal: entry.diary && entry.diary.goal ? entry.diary.goal : '',
      action: entry.diary && entry.diary.action ? entry.diary.action : '',
      nextStep: entry.diary && entry.diary.nextStep ? entry.diary.nextStep : ''
    }
  };
}

function normalizeAvoidance(item = {}) {
  return {
    past: Number.isFinite(item.past) ? item.past : 0,
    now: Number.isFinite(item.now) ? item.now : 0,
    reasons: item.reasons || '',
    plan: item.plan || ''
  };
}

function goodThingsOf(entry) {
  if (!entry || !Array.isArray(entry.goodThings)) return [];
  return entry.goodThings.map((thing) => String(thing ?? '').trim()).filter(Boolean);
}

function hasDiaryContent(entry) {
  const diary = entry && entry.diary;
  return Boolean(diary && (diary.value || diary.goal || diary.action || diary.nextStep));
}

function entryIsEmpty(entry) {
  const steps = entry.steps || {};
  return !goodThingsOf(entry).length && !hasDiaryContent(entry) && !entry.ordinary &&
    !steps.notice && !steps.critical && !steps.reminder;
}

function pruneEntryIfEmpty(key) {
  const entry = state.entries[key];
  if (entry && entryIsEmpty(entry)) delete state.entries[key];
}

function normalizeState(parsed = {}) {
  const source = parsed && typeof parsed === 'object' ? parsed : {};
  const next = {
    ...cloneDefault(),
    ...source,
    settings: { ...DEFAULT_STATE.settings, ...(source.settings || {}) },
    plan: { ...DEFAULT_STATE.plan, ...(source.plan || {}) }
  };
  next.entries = next.entries || {};
  next.reviews = next.reviews || {};
  next.avoidance = next.avoidance || {};
  if (!Array.isArray(next.plan.values) || !next.plan.values.length) {
    next.plan.values = DEFAULT_STATE.plan.values.slice();
  }
  if (!Array.isArray(next.plan.actionSteps)) {
    next.plan.actionSteps = DEFAULT_STATE.plan.actionSteps.slice();
  }
  next.plan.chosenValue = next.plan.chosenValue || DEFAULT_STATE.plan.chosenValue;
  next.plan.goal = next.plan.goal || DEFAULT_STATE.plan.goal;
  next.meta = {
    ...DEFAULT_STATE.meta,
    ...((source.meta && typeof source.meta === 'object') ? source.meta : {})
  };
  for (const key of Object.keys(next.entries)) {
    next.entries[key] = normalizeEntry(next.entries[key]);
  }
  for (const key of Object.keys(next.avoidance)) {
    next.avoidance[key] = normalizeAvoidance(next.avoidance[key]);
  }
  return next;
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    state = raw ? normalizeState(JSON.parse(raw)) : cloneDefault();
  } catch {
    state = cloneDefault();
  }
}

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch {
    showToast('Could not save — browser storage is full or blocked');
  }
  if (dataFileHandle) syncStateToFile();
}

async function syncStateToFile() {
  if (!dataFileHandle) return;
  if (fileWriteBusy) {
    fileWriteAgain = true;
    return;
  }
  fileWriteBusy = true;
  try {
    do {
      fileWriteAgain = false;
      await writeStateToFile();
    } while (fileWriteAgain && dataFileHandle);
  } catch {
    showToast('Could not save to the connected data file');
  } finally {
    fileWriteBusy = false;
  }
}

function idbOpen() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('values-homework-fs', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('handles');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbGet(key) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const request = db.transaction('handles', 'readonly').objectStore('handles').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbSet(key, value) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const request = db.transaction('handles', 'readwrite').objectStore('handles').put(value, key);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function writeStateToFile() {
  if (!dataFileHandle) return;
  let permission = await dataFileHandle.queryPermission({ mode: 'readwrite' });
  if (permission !== 'granted') {
    permission = await dataFileHandle.requestPermission({ mode: 'readwrite' });
  }
  if (permission !== 'granted') throw new Error('permission denied');
  const writable = await dataFileHandle.createWritable();
  await writable.write(JSON.stringify(state, null, 2));
  await writable.close();
}

async function loadStateFromHandle(handle) {
  const file = await handle.getFile();
  const text = await file.text();
  if (!text.trim()) return;
  const parsed = JSON.parse(text);
  const data = parsed && typeof parsed === 'object' && parsed.data && typeof parsed.data === 'object'
    ? parsed.data
    : parsed;
  state = normalizeState(data);
  summarySince = state.settings.startDate || todayKey();
}

async function restoreFileHandle() {
  pendingFileHandle = null;
  try {
    const handle = await idbGet('dataFile');
    if (!handle) return;
    let permission = await handle.queryPermission({ mode: 'readwrite' });
    if (permission !== 'granted') {
      try {
        permission = await handle.requestPermission({ mode: 'readwrite' });
      } catch {
        permission = 'prompt';
      }
    }
    if (permission !== 'granted') {
      pendingFileHandle = handle;
      return;
    }
    dataFileHandle = handle;
    await loadStateFromHandle(handle);
  } catch {
    dataFileHandle = null;
  }
}

async function useDataFileHandle(handle, loadExisting) {
  dataFileHandle = handle;
  pendingFileHandle = null;
  await idbSet('dataFile', handle);
  if (loadExisting) {
    await loadStateFromHandle(handle);
    save();
    renderAll();
  } else {
    await writeStateToFile();
    save();
  }
}

async function connectExistingFile() {
  if (!window.showOpenFilePicker) {
    setStatus('fileStatus', 'File picker is not supported in this browser — use Download backup instead.', 'err');
    return;
  }
  try {
    const [handle] = await window.showOpenFilePicker({
      mode: 'readwrite',
      types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }]
    });
    await useDataFileHandle(handle, true);
    setStatus('fileStatus', 'Data file connected. Entries will save to that file.', 'ok');
    showToast('Data file connected');
  } catch (error) {
    if (error && error.name !== 'AbortError') {
      setStatus('fileStatus', 'Could not connect that file.', 'err');
    }
  }
}

async function createDataFile() {
  if (!window.showSaveFilePicker) {
    setStatus('fileStatus', 'File picker is not supported in this browser — use Download backup instead.', 'err');
    return;
  }
  try {
    const handle = await window.showSaveFilePicker({
      suggestedName: 'values-homework-data.json',
      types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }]
    });
    await useDataFileHandle(handle, false);
    setStatus('fileStatus', 'Data file created. Entries will save to that file.', 'ok');
    showToast('Data file created');
  } catch (error) {
    if (error && error.name !== 'AbortError') {
      setStatus('fileStatus', 'Could not create that file.', 'err');
    }
  }
}

function backupPayload() {
  return {
    app: 'values-homework',
    version: 1,
    exportedAt: new Date().toISOString(),
    data: state
  };
}

function exportBackup() {
  const json = JSON.stringify(backupPayload(), null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `values-homework-backup-${todayKey()}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  setStatus('backupStatus', 'Backup downloaded.', 'ok');
  showToast('Backup downloaded');
}

async function copyBackup() {
  try {
    await navigator.clipboard.writeText(JSON.stringify(backupPayload(), null, 2));
    setStatus('backupStatus', 'Backup JSON copied to clipboard.', 'ok');
    showToast('Backup copied');
  } catch {
    setStatus('backupStatus', 'Clipboard is unavailable here — use Download backup instead.', 'err');
  }
}

function importBackupData(parsed) {
  const data = parsed && typeof parsed === 'object' && parsed.data && typeof parsed.data === 'object'
    ? parsed.data
    : parsed;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Invalid backup');
  }
  state = normalizeState(data);
  summarySince = state.settings.startDate || todayKey();
  diaryDate = todayKey();
  avoidDate = todayKey();
  viewDate = todayKey();
  reviewWeek = mondayKey(new Date());
  $('diaryDate').value = diaryDate;
  $('avoidDate').value = avoidDate;
  save();
  renderAll();
  setStatus('backupStatus', 'Backup restored.', 'ok');
  showToast('Backup restored');
}

function getEntry(key) {
  return state.entries[key] || null;
}

function ensureEntry(key) {
  if (!state.entries[key]) {
    state.entries[key] = normalizeEntry({});
  }
  state.entries[key] = normalizeEntry(state.entries[key]);
  return state.entries[key];
}

function challengeInfo() {
  const start = startOfDay(fromKey(state.settings.startDate));
  const today = startOfDay(new Date());
  const diff = Math.round((today - start) / 86400000) + 1;
  const total = state.settings.days;
  const end = addDays(start, total - 1);
  if (diff < 1) {
    return {
      started: false,
      finished: false,
      day: 0,
      total,
      title: 'Starts soon',
      dates: `${formatDate(state.settings.startDate)} – ${formatDate(toKey(end))}`
    };
  }
  return {
    started: true,
    finished: diff > total,
    day: Math.min(diff, total),
    total,
    title: diff > total ? `Day ${total}+` : `Day ${diff}`,
    dates: `${formatDate(state.settings.startDate)} – ${formatDate(toKey(end))}`
  };
}

function completedKeys() {
  const keys = [];
  for (const [key, entry] of Object.entries(state.entries)) {
    if (goodThingsOf(entry).length >= 3) keys.push(key);
  }
  return keys.sort();
}

function challengeCompletedKeys() {
  const start = state.settings.startDate;
  const end = toKey(addDays(startOfDay(fromKey(state.settings.startDate)), state.settings.days - 1));
  return completedKeys().filter((key) => key >= start && key <= end);
}

function streakCount() {
  const done = new Set(completedKeys());
  let cursor = startOfDay(new Date());
  if (!done.has(toKey(cursor))) cursor = addDays(cursor, -1);
  let streak = 0;
  while (done.has(toKey(cursor))) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

function totalGoodThings() {
  return Object.values(state.entries).reduce((sum, entry) => sum + goodThingsOf(entry).length, 0);
}

function lastChallengeCompletedBeforeToday() {
  const today = todayKey();
  const keys = challengeCompletedKeys().filter((key) => key < today);
  return keys.length ? keys[keys.length - 1] : null;
}

function renderRecovery() {
  const card = $('recoveryCard');
  const today = todayKey();
  const entry = getEntry(today);
  const doneToday = goodThingsOf(entry).length >= 3;
  const info = challengeInfo();

  if (recoveryDismissed || viewDate !== todayKey() || doneToday || !info.started || info.finished) {
    card.classList.add('hidden');
    return;
  }

  const previous = lastChallengeCompletedBeforeToday();
  let missed = 0;
  if (previous) {
    missed = Math.max(0, daysBetweenKeys(previous, today) - 1);
  } else {
    missed = Math.max(0, info.day - 1);
  }

  const openGap = previousLastOpenedAt
    ? Math.max(0, Math.floor((Date.now() - new Date(previousLastOpenedAt).getTime()) / 86400000))
    : 0;

  let title = 'Welcome back';
  let text = '';
  if (missed >= 2) {
    title = 'Restart without shame';
    text = `You missed ${missed} day${missed === 1 ? '' : 's'} of the 3-good-things practice. Returning is the win — today can be smaller.`;
  } else if (openGap >= 2) {
    title = 'Welcome back';
    text = `You have not opened the app in ${openGap} days. No shame spiral — pick one tiny step today.`;
  } else if (!previous && info.day >= 3) {
    title = 'Start small today';
    text = 'No completed 3-good-things days are saved yet. One good thing still counts as a return.';
  } else {
    card.classList.add('hidden');
    return;
  }

  $('recoveryTitle').textContent = title;
  $('recoveryText').textContent = text;
  card.classList.remove('hidden');
}

function weekGoodEntries(weekKey) {
  const start = fromKey(weekKey);
  const rows = [];
  for (let i = 0; i < 7; i += 1) {
    const key = toKey(addDays(start, i));
    const entry = getEntry(key);
    if (goodThingsOf(entry).length) rows.push({ key, entry });
  }
  return rows;
}

function currentWeekKey() {
  return mondayKey(new Date());
}

function updateWeeklyBadge() {
  const review = state.reviews[currentWeekKey()] || {};
  const badge = $('weeklyBadge');
  if ((review.surprising || '').trim()) {
    badge.textContent = 'Marked';
    badge.classList.add('good');
  } else {
    badge.textContent = 'Due';
    badge.classList.remove('good');
  }
}

function setReview(weekKey, text) {
  state.reviews[weekKey] = { ...(state.reviews[weekKey] || {}), surprising: text };
  save();
}

function renderWeeklyToday() {
  const weekKey = currentWeekKey();
  const start = fromKey(weekKey);
  const end = addDays(start, 6);
  $('weeklyRange').textContent = `Week of ${formatDate(weekKey)} – ${formatDate(toKey(end))}`;

  const review = state.reviews[weekKey] || {};
  const note = review.surprising || '';
  if ($('weeklyNote').value !== note) $('weeklyNote').value = note;
  updateWeeklyBadge();

  const rows = weekGoodEntries(weekKey);
  const wrap = $('weeklyEntries');
  if (!rows.length) {
    wrap.innerHTML = '<p class="empty">No good things saved this week yet.</p>';
    return;
  }
  wrap.innerHTML = rows.map(({ key, entry }) => {
    const things = goodThingsOf(entry).map((thing, index) => `${index + 1}. ${escapeHtml(thing)}`).join('<br/>');
    return `<div class="list-item"><strong>${escapeHtml(formatDate(key))}</strong><p>${things}</p></div>`;
  }).join('');
}

function fillSelect(select, values, selected) {
  const options = [];
  for (const value of values) options.push(value);
  if (selected && !options.includes(selected)) options.unshift(selected);
  select.innerHTML = '';
  for (const value of options) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    select.appendChild(option);
  }
  select.value = selected || values[0] || '';
}

function setStatus(id, message, kind = '') {
  const el = $(id);
  el.textContent = message;
  el.className = `status ${kind}`.trim();
}

function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove('show'), 1800);
}

function readGoodInputsRaw() {
  return Array.from(document.querySelectorAll('#goodThingsInputs input')).map((input) => input.value);
}

function refreshAfterGoodThings() {
  renderRecovery();
  renderStats();
  renderCalendar();
  renderGoodHistory();
  renderWeeklyToday();
}

function autosaveGoodThings() {
  const key = viewDate;
  const raw = readGoodInputsRaw().slice(0, 3);
  const entry = ensureEntry(key);
  entry.goodThings = raw;
  entry.ordinary = $('ordinaryCheck').checked;
  pruneEntryIfEmpty(key);
  save();
  refreshAfterGoodThings();
  const count = goodThingsOf(state.entries[key]).length;
  if (!count) setStatus('goodThingsStatus', '', '');
  else if (count >= 3) setStatus('goodThingsStatus', 'Saved automatically — 3/3. Nicely done.', 'ok');
  else setStatus('goodThingsStatus', `Saved automatically — ${count}/3 so far.`, '');
}

function buildGoodInputs() {
  const wrap = $('goodThingsInputs');
  wrap.innerHTML = '';
  for (let i = 0; i < 3; i += 1) {
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 140;
    input.placeholder = `Good thing ${i + 1}`;
    input.dataset.index = String(i);
    input.addEventListener('input', () => {
      if (!ensureDaySynced()) return;
      autosaveGoodThings();
    });
    wrap.appendChild(input);
  }
}

function buildStepChecks() {
  const wrap = $('stepChecks');
  wrap.innerHTML = '';
  for (const def of STEP_DEFS) {
    const label = document.createElement('label');
    label.className = 'check-row';
    label.innerHTML = `
      <input type="checkbox" data-step="${def.key}" />
      <span>
        <strong></strong>
        <small></small>
      </span>
    `;
    label.querySelector('strong').textContent = def.label;
    label.querySelector('small').textContent = def.hint;
    const input = label.querySelector('input');
    input.addEventListener('change', () => {
      if (!ensureDaySynced()) return;
      const entry = ensureEntry(viewDate);
      entry.steps[def.key] = input.checked;
      save();
      label.classList.toggle('done', input.checked);
      showToast(input.checked ? 'Step checked off' : 'Step unchecked');
    });
    wrap.appendChild(label);
  }
}

function renderHeader() {
  $('todayLabel').textContent = new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric'
  });
}

function renderToday() {
  renderDayPager();
  const info = challengeInfo();
  const streak = streakCount();
  $('challengeDay').textContent = info.title;
  $('challengeDates').textContent = info.dates;
  $('streak').textContent = `Streak: ${streak} day${streak === 1 ? '' : 's'}`;

  const completed = challengeCompletedKeys().length;
  const pct = info.total ? Math.min(100, Math.round((completed / info.total) * 100)) : 0;
  $('progressFill').style.width = `${pct}%`;
  $('progressText').textContent = info.finished
    ? `${completed}/${info.total} days with 3 good things. Challenge complete — keep the values practice going.`
    : `${completed}/${info.total} days with 3 good things saved.`;

  renderRecovery();

  const key = viewDate;
  const entry = getEntry(key) || normalizeEntry({});
  const inputs = document.querySelectorAll('#goodThingsInputs input');
  inputs.forEach((input, index) => {
    const value = entry.goodThings[index] || '';
    if (input.value !== value) input.value = value;
  });
  $('ordinaryCheck').checked = Boolean(entry.ordinary);

  document.querySelectorAll('#stepChecks input[data-step]').forEach((input) => {
    const step = input.dataset.step;
    input.checked = Boolean(entry.steps[step]);
    input.closest('.check-row').classList.toggle('done', input.checked);
  });

  renderWeeklyToday();
}

function renderDiary() {
  const entry = getEntry(diaryDate) || normalizeEntry({});
  const diary = entry.diary || {};
  const selectedValue = diary.value || state.plan.chosenValue;
  fillSelect($('diaryValue'), state.plan.values, selectedValue);
  $('diaryValue').value = selectedValue;
  $('diaryDate').value = diaryDate;
  if ($('diaryGoal').value !== (diary.goal || '')) $('diaryGoal').value = diary.goal || '';
  if ($('diaryAction').value !== (diary.action || '')) $('diaryAction').value = diary.action || '';
  if ($('diaryNext').value !== (diary.nextStep || '')) $('diaryNext').value = diary.nextStep || '';
  renderDiaryList();
}

function diaryItems(limit = 7) {
  const items = Object.entries(state.entries)
    .filter(([, entry]) => hasDiaryContent(entry))
    .sort(([a], [b]) => b.localeCompare(a));
  return limit ? items.slice(0, limit) : items;
}

function diaryItemHtml(key, entry) {
  const diary = entry.diary;
  return `
    <div class="list-item">
      <strong>${escapeHtml(formatDate(key))}</strong>
      <p><strong>Value:</strong> ${escapeHtml(diary.value || '—')}<br/>
      <strong>Goal:</strong> ${escapeHtml(diary.goal || '—')}<br/>
      <strong>Did:</strong> ${escapeHtml(diary.action || '—')}<br/>
      <strong>Next:</strong> ${escapeHtml(diary.nextStep || '—')}</p>
    </div>
  `;
}

function renderDiaryList() {
  const items = diaryItems(7);
  const wrap = $('diaryList');
  if (!items.length) {
    wrap.innerHTML = '<p class="empty">No diary entries yet. Pick a date and save your first value-based action.</p>';
    return;
  }
  wrap.innerHTML = items.map(([key, entry]) => diaryItemHtml(key, entry)).join('');
}

function renderDiaryHistory() {
  const items = diaryItems(0);
  const wrap = $('diaryHistoryList');
  if (!items.length) {
    wrap.innerHTML = '<p class="empty">No diary entries saved yet for this site.</p>';
    return;
  }
  wrap.innerHTML = items.map(([key, entry]) => diaryItemHtml(key, entry)).join('');
}

function renderValueList() {
  $('valueList').innerHTML = state.plan.values.map((value) => {
    const chosen = value === state.plan.chosenValue ? '<span class="badge">Chosen</span>' : '';
    return `<li class="${value === state.plan.chosenValue ? 'chosen' : ''}"><span>${escapeHtml(value)}</span>${chosen}</li>`;
  }).join('');
}

function renderValues() {
  renderValueList();
  fillSelect($('chosenValue'), state.plan.values, state.plan.chosenValue);
  if ($('goalText').value !== (state.plan.goal || '')) $('goalText').value = state.plan.goal || '';
  const steps = Array.isArray(state.plan.actionSteps) ? state.plan.actionSteps : [];
  const stepsText = steps.join('\n');
  if ($('actionSteps').value !== stepsText) $('actionSteps').value = stepsText;
}

function renderSettings() {
  $('startDate').value = state.settings.startDate || DEFAULT_STATE.settings.startDate;
  $('challengeDays').value = String(state.settings.days || DEFAULT_STATE.settings.days);
  $('reminderTime').value = state.settings.reminderTime || DEFAULT_STATE.settings.reminderTime;
}

function renderStats() {
  $('statGood').textContent = String(totalGoodThings());
  $('statDays').textContent = String(completedKeys().length);
  $('statStreak').textContent = String(streakCount());
  const info = challengeInfo();
  $('statChallenge').textContent = info.started ? info.title.replace('Day ', '') : '—';
}

function renderCalendar() {
  const cursor = new Date(calCursor.getFullYear(), calCursor.getMonth(), 1);
  $('monthLabel').textContent = cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const today = todayKey();

  const wrap = $('calendar');
  wrap.innerHTML = '';

  for (const dow of ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']) {
    const el = document.createElement('div');
    el.className = 'cal-dow';
    el.textContent = dow;
    wrap.appendChild(el);
  }

  for (let i = 0; i < offset; i += 1) {
    const blank = document.createElement('div');
    blank.className = 'day blank';
    wrap.appendChild(blank);
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = new Date(year, month, day);
    const key = toKey(date);
    const entry = getEntry(key);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'day';
    if (key === today) btn.classList.add('today');

    let goodCount = 0;
    let hasDiary = false;
    if (entry) {
      goodCount = goodThingsOf(entry).length;
      hasDiary = hasDiaryContent(entry);
    }
    if (goodCount > 0) btn.classList.add('has-good');
    if (goodCount >= 3) btn.classList.add('full');
    if (hasDiary) btn.classList.add('has-diary');

    btn.textContent = String(day);
    const dots = document.createElement('span');
    dots.className = 'dots';
    for (let i = 0; i < Math.min(goodCount, 3); i += 1) dots.appendChild(document.createElement('i'));
    btn.appendChild(dots);
    btn.title = `${formatDate(key)} — ${goodCount} good thing${goodCount === 1 ? '' : 's'}${hasDiary ? ', diary saved' : ''}`;
    btn.addEventListener('click', () => {
      diaryDate = key;
      $('diaryDate').value = key;
      renderDiary();
      switchTab('diary');
    });
    wrap.appendChild(btn);
  }
}

function renderGoodHistory() {
  const items = Object.entries(state.entries)
    .filter(([, entry]) => goodThingsOf(entry).length)
    .sort(([a], [b]) => b.localeCompare(a))
    .slice(0, 60);
  const wrap = $('goodHistoryList');
  if (!items.length) {
    wrap.innerHTML = '<p class="empty">No good-things entries saved yet for this site.</p>';
    return;
  }
  wrap.innerHTML = items.map(([key, entry]) => {
    const things = goodThingsOf(entry).map((thing, index) => `${index + 1}. ${escapeHtml(thing)}`).join('<br/>');
    const ordinary = entry.ordinary ? '<br/><em>Included a small/ordinary thing.</em>' : '';
    return `<div class="list-item"><strong>${escapeHtml(formatDate(key))}</strong><p>${things}${ordinary}</p></div>`;
  }).join('');
}

function renderReviewHistory() {
  const items = Object.entries(state.reviews)
    .filter(([, review]) => review && review.surprising)
    .sort(([a], [b]) => b.localeCompare(a));
  const wrap = $('reviewHistoryList');
  if (!items.length) {
    wrap.innerHTML = '<p class="empty">No weekly reviews saved yet for this site.</p>';
    return;
  }
  wrap.innerHTML = items.map(([key, review]) => `
    <div class="list-item">
      <strong>Week of ${escapeHtml(formatDate(key))}</strong>
      <p>${escapeHtml(review.surprising)}</p>
    </div>
  `).join('');
}

function renderAvoidHistory() {
  const items = Object.entries(state.avoidance)
    .sort(([a], [b]) => b.localeCompare(a));
  const wrap = $('avoidHistoryList');
  if (!items.length) {
    wrap.innerHTML = '<p class="empty">No avoid-avoiding check-ins saved yet for this site.</p>';
    return;
  }
  wrap.innerHTML = items.map(([key, item]) => {
    const reasons = item.reasons ? `<br/><strong>Reasons:</strong> ${escapeHtml(item.reasons)}` : '';
    const plan = item.plan ? `<br/><strong>Plan:</strong> ${escapeHtml(item.plan)}` : '';
    return `
      <div class="list-item">
        <strong>${escapeHtml(formatDate(key))}</strong>
        <p>Avoidance: ${item.past}/100 → ${item.now}/100${reasons}${plan}</p>
      </div>
    `;
  }).join('');
}

function renderHistory() {
  renderGoodHistory();
  renderDiaryHistory();
  renderReviewHistory();
  renderAvoidHistory();
}

function renderReview() {
  $('reviewWeek').value = reviewWeek;
  const review = state.reviews[reviewWeek] || {};
  $('reviewNote').value = review.surprising || '';

  const start = fromKey(reviewWeek);
  const wrap = $('reviewEntries');
  const rows = [];
  for (let i = 0; i < 7; i += 1) {
    const key = toKey(addDays(start, i));
    const entry = getEntry(key);
    const list = goodThingsOf(entry);
    if (!list.length) continue;
    rows.push({ key, entry, list });
  }

  if (!rows.length) {
    wrap.innerHTML = '<p class="empty">No good things saved for this week yet.</p>';
    return;
  }

  wrap.innerHTML = rows.map(({ key, entry, list }) => {
    const things = list.map((thing, index) => `${index + 1}. ${escapeHtml(thing)}`).join('<br/>');
    const ordinary = entry.ordinary ? '<br/><em>Included a small/ordinary thing.</em>' : '';
    return `<div class="list-item"><strong>${escapeHtml(formatDate(key))}</strong><p>${things}${ordinary}</p></div>`;
  }).join('');
}

function renderAvoid() {
  $('avoidDate').value = avoidDate;
  const item = state.avoidance[avoidDate] || normalizeAvoidance({});
  $('avoidPast').value = String(item.past);
  $('avoidNow').value = String(item.now);
  $('avoidPastOut').value = String(item.past);
  $('avoidNowOut').value = String(item.now);
  $('avoidReasons').value = item.reasons;
  $('avoidPlan').value = item.plan;
}

function downloadTextFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function buildTherapistSummary(sinceKey = summarySince || state.settings.startDate || todayKey()) {
  const today = todayKey();
  const info = challengeInfo();
  const rangeEntries = Object.entries(state.entries)
    .filter(([key]) => key >= sinceKey && key <= today)
    .sort(([a], [b]) => a.localeCompare(b));
  const withGood = rangeEntries.filter(([, entry]) => goodThingsOf(entry).length);
  const completed = withGood.filter(([, entry]) => goodThingsOf(entry).length >= 3);
  const totalGood = rangeEntries.reduce((sum, [, entry]) => sum + goodThingsOf(entry).length, 0);

  const lines = [
    'Values & Priorities Homework — therapist / accountability summary',
    `Generated: ${new Date().toLocaleString()}`,
    `Period: ${formatDate(sinceKey)} to ${formatDate(today)}`,
    `Challenge: ${info.dates} (${info.title})`,
    `Days with 3 good things in this period: ${completed.length}`,
    `Days with any good things saved: ${withGood.length}`,
    `Total good things logged: ${totalGood}`,
    `Current streak: ${streakCount()} day${streakCount() === 1 ? '' : 's'}`,
    '',
    'Good things by day:'
  ];

  if (!withGood.length) {
    lines.push('- None saved yet.');
  } else {
    withGood.forEach(([key, entry]) => {
      const things = goodThingsOf(entry).map((thing, index) => `${index + 1}) ${thing}`).join('; ');
      const ordinary = entry.ordinary ? ' (included a small/ordinary thing)' : '';
      lines.push(`- ${formatDate(key)}: ${things}${ordinary}`);
    });
  }

  lines.push('', 'Diary entries:');
  const diaries = rangeEntries.filter(([, entry]) => hasDiaryContent(entry));
  if (!diaries.length) {
    lines.push('- None saved yet.');
  } else {
    diaries.forEach(([key, entry]) => {
      lines.push(`- ${formatDate(key)} | value: ${entry.diary.value || '—'} | goal: ${entry.diary.goal || '—'} | did: ${entry.diary.action || '—'} | next: ${entry.diary.nextStep || '—'}`);
    });
  }

  lines.push('', 'Weekly reviews:');
  const reviews = Object.entries(state.reviews)
    .filter(([key]) => key >= sinceKey && key <= today)
    .sort(([a], [b]) => a.localeCompare(b));
  if (!reviews.length) {
    lines.push('- None saved yet.');
  } else {
    reviews.forEach(([key, review]) => {
      lines.push(`- Week of ${formatDate(key)}: ${review.surprising || '(no note)'}`);
    });
  }

  lines.push('', 'Avoid-avoiding check-ins:');
  const avoids = Object.entries(state.avoidance)
    .filter(([key]) => key >= sinceKey && key <= today)
    .sort(([a], [b]) => b.localeCompare(a));
  if (!avoids.length) {
    lines.push('- None saved yet.');
  } else {
    avoids.slice(0, 5).forEach(([key, item]) => {
      const reasons = item.reasons ? ` | reasons: ${item.reasons}` : '';
      const plan = item.plan ? ` | plan: ${item.plan}` : '';
      lines.push(`- ${formatDate(key)}: past ${item.past}/100 → now ${item.now}/100${reasons}${plan}`);
    });
  }

  return lines.join('\n');
}

function renderSummary() {
  $('summarySince').value = summarySince || state.settings.startDate || todayKey();
  $('summaryText').value = buildTherapistSummary();
}

function icsLocalDateTime(key, time) {
  const [year, month, day] = key.split('-');
  const [hour, minute] = (time || '20:30').split(':');
  return `${year}${month}${day}T${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}00`;
}

function icsAddMinutes(time, minutes) {
  const [hour, minute] = (time || '20:30').split(':').map(Number);
  const total = (hour * 60 + minute + minutes) % 1440;
  const nextHour = String(Math.floor(total / 60)).padStart(2, '0');
  const nextMinute = String(total % 60).padStart(2, '0');
  return `${nextHour}:${nextMinute}`;
}

function escapeIcs(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

function exportReminder() {
  const start = state.settings.startDate || todayKey();
  const days = state.settings.days || 28;
  const time = state.settings.reminderTime || '20:30';
  const endKey = toKey(addDays(startOfDay(fromKey(start)), days - 1));
  const dtStamp = `${new Date().toISOString().replace(/[-:]/g, '').split('.')[0]}Z`;
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Values Homework//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:values-homework-${start}-${days}@local`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${icsLocalDateTime(start, time)}`,
    `DTEND:${icsLocalDateTime(start, icsAddMinutes(time, 15))}`,
    `RRULE:FREQ=DAILY;COUNT=${days}`,
    `SUMMARY:${escapeIcs('3 good things — Values Homework')}`,
    `DESCRIPTION:${escapeIcs(state.plan.goal || 'Write down 3 good things you noticed today, including one small or ordinary thing.')}`,
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');

  downloadTextFile(`values-reminder-${start}.ics`, ics, 'text/calendar');
  setStatus('reminderStatus', `Daily reminder exported for ${formatDate(start)} through ${formatDate(endKey)}.`, 'ok');
  showToast('Reminder exported');
}

function renderProgress() {
  renderStats();
  renderCalendar();
  renderReview();
  renderAvoid();
  renderSummary();
}

function renderAll() {
  renderHeader();
  renderToday();
  renderDiary();
  renderValues();
  renderSettings();
  renderProgress();
  renderHistory();
  renderedDayKey = todayKey();
}

function clearStatusMessages() {
  for (const id of ['goodThingsStatus', 'weeklyStatus', 'diaryStatus', 'planStatus', 'settingsStatus', 'reminderStatus', 'summaryStatus', 'avoidStatus']) {
    setStatus(id, '', '');
  }
}

function checkDayRollover() {
  const today = todayKey();
  if (!renderedDayKey) {
    renderedDayKey = today;
    return false;
  }
  if (today === renderedDayKey) return false;

  const oldDay = renderedDayKey;
  const oldWeekKey = mondayKey(fromKey(oldDay));
  const newWeekKey = currentWeekKey();

  // Date pickers that were following "today" move to the new day.
  if (diaryDate === oldDay) diaryDate = today;
  if (avoidDate === oldDay) avoidDate = today;
  if (viewDate === oldDay) viewDate = today;
  if (reviewWeek === oldWeekKey) reviewWeek = newWeekKey;
  const oldDate = fromKey(oldDay);
  if (calCursor.getFullYear() === oldDate.getFullYear() && calCursor.getMonth() === oldDate.getMonth()) {
    calCursor = new Date();
  }

  recoveryDismissed = false;
  previousLastOpenedAt = state.meta && state.meta.lastOpenedAt ? state.meta.lastOpenedAt : null;
  state.meta = state.meta || {};
  state.meta.lastOpenedAt = new Date().toISOString();
  save();

  $('diaryDate').value = diaryDate;
  $('avoidDate').value = avoidDate;
  clearStatusMessages();
  renderAll();
  const niceDate = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  showToast(`New day — switched to ${niceDate}`);
  return true;
}

function ensureDaySynced() {
  if (renderedDayKey !== todayKey()) {
    checkDayRollover();
    return false;
  }
  return true;
}

function earliestViewableDay() {
  const today = todayKey();
  const dates = [today, state.settings.startDate, ...Object.keys(state.entries)].filter(Boolean).sort();
  return dates[0] || today;
}

function setViewDate(key) {
  const today = todayKey();
  const earliest = earliestViewableDay();
  viewDate = key > today ? today : (key < earliest ? earliest : key);
  setStatus('goodThingsStatus', '', '');
  renderToday();
}

function dayHasContent(key) {
  const entry = state.entries[key];
  return Boolean((entry && !entryIsEmpty(entry)) || state.avoidance[key]);
}

function clearDayData(key) {
  delete state.entries[key];
  delete state.avoidance[key];
}

function renderDayPager() {
  const today = todayKey();
  const earliest = earliestViewableDay();
  const yesterdayKey = toKey(addDays(fromKey(today), -1));
  let title = 'Today';
  if (viewDate === yesterdayKey) title = 'Yesterday';
  else if (viewDate !== today) title = fromKey(viewDate).toLocaleDateString(undefined, { weekday: 'long' });
  $('viewDayTitle').textContent = title;
  $('viewDayDate').textContent = formatDate(viewDate);
  $('prevDay').disabled = viewDate <= earliest;
  $('nextDay').disabled = viewDate >= today;
  $('jumpToday').classList.toggle('hidden', viewDate === today);
  $('viewDayNotice').classList.toggle('hidden', viewDate === today);
  $('practiceTitle').textContent = viewDate === today ? "Tonight's practice" : `Good things for ${formatDate(viewDate)}`;

  const hasContent = dayHasContent(viewDate);
  const prevKey = toKey(addDays(fromKey(viewDate), -1));
  const moveBtn = $('moveDayBack');
  moveBtn.textContent = `Move to ${formatDate(prevKey)}`;
  moveBtn.disabled = !(hasContent && prevKey >= earliest);
  moveBtn.classList.toggle('hidden', prevKey < earliest);
  $('clearDay').disabled = !hasContent;
}

function scheduleDayChecks() {
  const armMidnightTimer = () => {
    const now = new Date();
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
    window.setTimeout(() => {
      checkDayRollover();
      armMidnightTimer();
    }, Math.max(1000, nextMidnight - now));
  };
  armMidnightTimer();
  window.setInterval(checkDayRollover, 60000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkDayRollover();
  });
  window.addEventListener('focus', checkDayRollover);
  window.addEventListener('pageshow', checkDayRollover);
}

function switchTab(name) {
  document.querySelectorAll('.tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.tab === name));
  document.querySelectorAll('.tab-panel').forEach((panel) => panel.classList.toggle('active', panel.id === `tab-${name}`));
  if (name === 'today') renderToday();
  else if (name === 'diary') renderDiary();
  else if (name === 'values') renderValues();
  else if (name === 'progress') renderProgress();
  else if (name === 'history') renderHistory();
}

function autosaveDiary() {
  const existing = getEntry(diaryDate);
  const goal = $('diaryGoal').value.trim();
  const action = $('diaryAction').value.trim();
  const nextStep = $('diaryNext').value.trim();
  const hasText = Boolean(goal || action || nextStep);
  if (!existing && !hasText) return;
  const entry = ensureEntry(diaryDate);
  entry.diary = {
    value: hasText ? $('diaryValue').value : '',
    goal,
    action,
    nextStep
  };
  pruneEntryIfEmpty(diaryDate);
  save();
  renderDiaryList();
  renderDiaryHistory();
  renderCalendar();
  setStatus('diaryStatus', hasText ? 'Saved automatically.' : '', '');
}

function savePlanFields() {
  state.plan.chosenValue = $('chosenValue').value;
  state.plan.goal = $('goalText').value.trim();
  state.plan.actionSteps = $('actionSteps').value.split('\n').map((line) => line.trim()).filter(Boolean);
  save();
}

function saveSettingsFields({ announce = false } = {}) {
  const startValue = $('startDate').value;
  if (!startValue) {
    if (announce) setStatus('settingsStatus', 'Pick a start date first.', 'err');
    return;
  }
  const days = Number($('challengeDays').value);
  state.settings.startDate = startValue;
  state.settings.days = Number.isFinite(days) ? Math.min(90, Math.max(7, Math.round(days))) : DEFAULT_STATE.settings.days;
  state.settings.reminderTime = $('reminderTime').value || DEFAULT_STATE.settings.reminderTime;
  summarySince = state.settings.startDate;
  save();
  renderAll();
  setStatus('settingsStatus', announce ? 'Challenge settings saved.' : 'Saved automatically.', announce ? 'ok' : '');
  if (announce) showToast('Challenge settings saved');
}

function saveAvoidFields() {
  const item = normalizeAvoidance({
    past: Number($('avoidPast').value),
    now: Number($('avoidNow').value),
    reasons: $('avoidReasons').value.trim(),
    plan: $('avoidPlan').value.trim()
  });
  if (!item.past && !item.now && !item.reasons && !item.plan) {
    delete state.avoidance[avoidDate];
  } else {
    state.avoidance[avoidDate] = item;
  }
  save();
  renderAvoidHistory();
}

function bindEvents() {
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  });

  $('installBtn').addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    $('installBtn').classList.add('hidden');
  });

  $('prevDay').addEventListener('click', () => {
    if (!ensureDaySynced()) return;
    setViewDate(toKey(addDays(fromKey(viewDate), -1)));
  });

  $('nextDay').addEventListener('click', () => {
    if (!ensureDaySynced()) return;
    setViewDate(toKey(addDays(fromKey(viewDate), 1)));
  });

  $('jumpToday').addEventListener('click', () => {
    if (!ensureDaySynced()) return;
    setViewDate(todayKey());
  });

  $('moveDayBack').addEventListener('click', () => {
    if (!ensureDaySynced()) return;
    const sourceKey = viewDate;
    const prevKey = toKey(addDays(fromKey(sourceKey), -1));
    if (!dayHasContent(sourceKey) || prevKey < earliestViewableDay()) return;
    const message = dayHasContent(prevKey)
      ? `Move everything saved on ${formatDate(sourceKey)} to ${formatDate(prevKey)}? This replaces what is saved on ${formatDate(prevKey)}, and ${formatDate(sourceKey)} will be empty.`
      : `Move everything saved on ${formatDate(sourceKey)} to ${formatDate(prevKey)}? ${formatDate(sourceKey)} will be empty.`;
    if (!window.confirm(message)) return;
    if (state.entries[sourceKey]) {
      state.entries[prevKey] = normalizeEntry(state.entries[sourceKey]);
    } else {
      delete state.entries[prevKey];
    }
    if (state.avoidance[sourceKey]) {
      state.avoidance[prevKey] = normalizeAvoidance(state.avoidance[sourceKey]);
    } else {
      delete state.avoidance[prevKey];
    }
    delete state.entries[sourceKey];
    delete state.avoidance[sourceKey];
    viewDate = prevKey;
    save();
    clearStatusMessages();
    renderAll();
    showToast(`Moved to ${formatDate(prevKey)} — ${formatDate(sourceKey)} is empty`);
  });

  $('clearDay').addEventListener('click', () => {
    if (!ensureDaySynced()) return;
    const key = viewDate;
    if (!dayHasContent(key)) return;
    if (!window.confirm(`Clear everything saved on ${formatDate(key)}? This cannot be undone.`)) return;
    clearDayData(key);
    save();
    clearStatusMessages();
    renderAll();
    showToast(`${formatDate(key)} cleared`);
  });

  $('ordinaryCheck').addEventListener('change', () => {
    if (!ensureDaySynced()) return;
    autosaveGoodThings();
  });

  $('saveGoodThings').addEventListener('click', () => {
    if (!ensureDaySynced()) return;
    const values = readGoodInputsRaw()
      .map((value) => value.trim())
      .filter(Boolean)
      .slice(0, 3);
    if (!values.length) {
      setStatus('goodThingsStatus', 'Write at least one good thing first.', 'err');
      return;
    }
    const entry = ensureEntry(viewDate);
    entry.goodThings = values;
    entry.ordinary = $('ordinaryCheck').checked;
    save();
    renderToday();
    renderStats();
    renderCalendar();
    renderGoodHistory();
    setStatus('goodThingsStatus', values.length === 3 ? 'Saved 3 good things. Nicely done.' : `Saved ${values.length}/3 — aim for 3 tonight.`, values.length === 3 ? 'ok' : '');
    showToast('Good things saved');
  });

  $('weeklyNote').addEventListener('input', () => {
    if (!ensureDaySynced()) return;
    const weekKey = currentWeekKey();
    const text = $('weeklyNote').value;
    setReview(weekKey, text);
    updateWeeklyBadge();
    renderReviewHistory();
    if (reviewWeek === weekKey && $('reviewNote').value !== text) $('reviewNote').value = text;
    setStatus('weeklyStatus', text.trim() ? 'Saved automatically.' : '', '');
  });

  $('saveWeeklyNote').addEventListener('click', () => {
    if (!ensureDaySynced()) return;
    const weekKey = currentWeekKey();
    const text = $('weeklyNote').value.trim();
    if (!text) {
      setStatus('weeklyStatus', 'Write the one that surprised you most first.', 'err');
      return;
    }
    setReview(weekKey, text);
    renderWeeklyToday();
    renderReview();
    renderReviewHistory();
    setStatus('weeklyStatus', 'Weekly pick marked.', 'ok');
    showToast('Weekly pick marked');
  });

  $('restartPractice').addEventListener('click', () => {
    const input = document.querySelector('#goodThingsInputs input');
    if (input) {
      input.placeholder = 'Start small — one good thing is enough today';
      input.focus();
    }
    recoveryDismissed = true;
    $('recoveryCard').classList.add('hidden');
  });

  $('dismissRecovery').addEventListener('click', () => {
    recoveryDismissed = true;
    $('recoveryCard').classList.add('hidden');
  });

  const shiftDiaryDate = (delta) => {
    diaryDate = toKey(addDays(fromKey(diaryDate), delta));
    $('diaryDate').value = diaryDate;
    renderDiary();
    setStatus('diaryStatus', '', '');
  };

  $('prevDate').addEventListener('click', () => shiftDiaryDate(-1));

  $('nextDate').addEventListener('click', () => shiftDiaryDate(1));

  $('diaryDate').addEventListener('change', () => {
    diaryDate = $('diaryDate').value || todayKey();
    renderDiary();
    setStatus('diaryStatus', '', '');
  });

  for (const id of ['diaryGoal', 'diaryAction', 'diaryNext']) {
    $(id).addEventListener('input', autosaveDiary);
  }
  $('diaryValue').addEventListener('change', autosaveDiary);

  $('saveDiary').addEventListener('click', () => {
    const goal = $('diaryGoal').value.trim();
    const action = $('diaryAction').value.trim();
    const nextStep = $('diaryNext').value.trim();
    if (!goal && !action && !nextStep) {
      setStatus('diaryStatus', 'Write at least one diary field first.', 'err');
      return;
    }
    const entry = ensureEntry(diaryDate);
    entry.diary = {
      value: $('diaryValue').value,
      goal,
      action,
      nextStep
    };
    save();
    renderDiary();
    renderDiaryHistory();
    renderCalendar();
    setStatus('diaryStatus', 'Diary entry saved.', 'ok');
    showToast('Diary entry saved');
  });

  $('chosenValue').addEventListener('change', () => {
    savePlanFields();
    renderValueList();
    renderDiary();
    setStatus('planStatus', 'Saved automatically.', '');
  });

  for (const id of ['goalText', 'actionSteps']) {
    $(id).addEventListener('input', () => {
      savePlanFields();
      renderValueList();
      setStatus('planStatus', 'Saved automatically.', '');
    });
  }

  $('savePlan').addEventListener('click', () => {
    savePlanFields();
    renderValues();
    renderDiary();
    setStatus('planStatus', 'Plan saved.', 'ok');
    showToast('Plan saved');
  });

  for (const id of ['startDate', 'challengeDays', 'reminderTime']) {
    $(id).addEventListener('change', () => saveSettingsFields());
  }

  $('saveSettings').addEventListener('click', () => saveSettingsFields({ announce: true }));

  $('exportReminder').addEventListener('click', exportReminder);

  $('exportBackup').addEventListener('click', exportBackup);
  $('copyBackup').addEventListener('click', copyBackup);
  $('connectDataFile').addEventListener('click', connectExistingFile);
  $('createDataFile').addEventListener('click', createDataFile);

  $('importFile').addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!window.confirm('Replace all data on this device with this backup?')) return;
      importBackupData(parsed);
    } catch {
      setStatus('backupStatus', 'Could not read that backup file.', 'err');
    } finally {
      event.target.value = '';
    }
  });

  $('importBackup').addEventListener('click', () => {
    const text = $('importText').value.trim();
    if (!text) {
      setStatus('backupStatus', 'Paste backup JSON first.', 'err');
      return;
    }
    try {
      const parsed = JSON.parse(text);
      if (!window.confirm('Replace all data on this device with this backup?')) return;
      importBackupData(parsed);
      $('importText').value = '';
    } catch {
      setStatus('backupStatus', 'That backup JSON could not be read.', 'err');
    }
  });

  $('prevMonth').addEventListener('click', () => {
    calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() - 1, 1);
    renderCalendar();
  });

  $('nextMonth').addEventListener('click', () => {
    calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() + 1, 1);
    renderCalendar();
  });

  $('reviewWeek').addEventListener('change', () => {
    reviewWeek = $('reviewWeek').value || mondayKey(new Date());
    renderReview();
    setStatus('reviewStatus', '', '');
  });

  $('reviewNote').addEventListener('input', () => {
    const text = $('reviewNote').value;
    setReview(reviewWeek, text);
    renderReviewHistory();
    if (reviewWeek === currentWeekKey()) {
      updateWeeklyBadge();
      if ($('weeklyNote').value !== text) $('weeklyNote').value = text;
    }
    setStatus('reviewStatus', text.trim() ? 'Saved automatically.' : '', '');
  });

  $('saveReview').addEventListener('click', () => {
    const text = $('reviewNote').value.trim();
    setReview(reviewWeek, text);
    renderReview();
    renderReviewHistory();
    if (reviewWeek === currentWeekKey()) renderWeeklyToday();
    setStatus('reviewStatus', text ? 'Weekly review saved.' : 'Weekly review cleared.', text ? 'ok' : '');
    if (text) showToast('Review saved');
  });

  $('summarySince').addEventListener('change', () => {
    summarySince = $('summarySince').value || summarySince;
  });

  $('generateSummary').addEventListener('click', () => {
    $('summaryText').value = buildTherapistSummary();
    setStatus('summaryStatus', 'Summary generated.', 'ok');
    showToast('Summary generated');
  });

  $('copySummary').addEventListener('click', async () => {
    const text = $('summaryText').value.trim() || buildTherapistSummary();
    try {
      await navigator.clipboard.writeText(text);
      setStatus('summaryStatus', 'Summary copied to clipboard.', 'ok');
      showToast('Summary copied');
    } catch {
      setStatus('summaryStatus', 'Clipboard is unavailable here — use Download .txt instead.', 'err');
    }
  });

  $('emailSummary').addEventListener('click', () => {
    const text = $('summaryText').value.trim() || buildTherapistSummary();
    const subject = encodeURIComponent('Values homework summary');
    const body = encodeURIComponent(text);
    window.location.href = `mailto:?subject=${subject}&body=${body}`;
    setStatus('summaryStatus', 'Opening email draft…', '');
  });

  $('downloadSummary').addEventListener('click', () => {
    const text = $('summaryText').value.trim() || buildTherapistSummary();
    downloadTextFile(`values-summary-${todayKey()}.txt`, text, 'text/plain');
    setStatus('summaryStatus', 'Summary downloaded.', 'ok');
    showToast('Summary downloaded');
  });

  $('avoidDate').addEventListener('change', () => {
    avoidDate = $('avoidDate').value || todayKey();
    renderAvoid();
    setStatus('avoidStatus', '', '');
  });

  $('avoidPast').addEventListener('input', () => {
    $('avoidPastOut').value = $('avoidPast').value;
  });

  $('avoidNow').addEventListener('input', () => {
    $('avoidNowOut').value = $('avoidNow').value;
  });

  for (const id of ['avoidPast', 'avoidNow']) {
    $(id).addEventListener('change', () => {
      saveAvoidFields();
      setStatus('avoidStatus', 'Saved automatically.', '');
    });
  }

  for (const id of ['avoidReasons', 'avoidPlan']) {
    $(id).addEventListener('input', () => {
      saveAvoidFields();
      setStatus('avoidStatus', 'Saved automatically.', '');
    });
  }

  $('saveAvoid').addEventListener('click', () => {
    saveAvoidFields();
    renderAvoid();
    setStatus('avoidStatus', 'Avoid-avoiding check-in saved.', 'ok');
    showToast('Check-in saved');
  });
}

async function init() {
  loadState();
  await restoreFileHandle();
  previousLastOpenedAt = state.meta && state.meta.lastOpenedAt ? state.meta.lastOpenedAt : null;
  state.meta = state.meta || {};
  state.meta.lastOpenedAt = new Date().toISOString();
  save();
  diaryDate = todayKey();
  avoidDate = todayKey();
  viewDate = todayKey();
  reviewWeek = mondayKey(new Date());
  calCursor = new Date();
  summarySince = state.settings.startDate || DEFAULT_STATE.settings.startDate;
  recoveryDismissed = false;
  $('diaryDate').value = diaryDate;
  $('avoidDate').value = avoidDate;
  buildGoodInputs();
  buildStepChecks();
  bindEvents();
  renderAll();
  scheduleDayChecks();

  if (dataFileHandle) {
    setStatus('fileStatus', 'Data file connected. Entries save to that file.', 'ok');
  } else if (pendingFileHandle) {
    setStatus('fileStatus', 'A data file was used before, but the browser needs permission again. Click "Connect data file" and pick the same file.', '');
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    $('installBtn').classList.remove('hidden');
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('service-worker.js').catch(() => {});
    });
  }
}

init().catch((error) => {
  console.error(error);
});
