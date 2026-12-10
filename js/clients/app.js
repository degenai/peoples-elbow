// ============================================
// Client Follow-Ups: app.js (entry point)
//
// The clients list is a sandboxed sibling of the Lead-o-Tron (crm.html). It
// borrows exactly four shared pieces from js/crm/: auth.js (Google sign-in),
// drive.js (built here for its OWN file, peoples-elbow-clients.json), sync.js
// (given its OWN file-id key) and utils.js (ids). It never imports the venue
// store, renderer, demo data, route planner, geocoder or email parser, and the
// venue code never imports anything from here. Its storage keys all start with
// 'leadOTronClients_'. No client data ever goes into a URL: views are sheets,
// not hashes, and nothing is put in a query string.
//
// Local-first like the Lead-o-Tron: every change is saved in this browser at
// once; Google Drive is an optional backup behind the sign-in button.
// ============================================

import { createAuth } from '../crm/auth.js';
import { createDrive } from '../crm/drive.js';
import { createSync } from '../crm/sync.js';
import { createStore, filterClients, sortClients, OUTCOMES, DRIVE_FILE_ID_KEY, DRIVE_FILENAME } from './store.js';
import { parseCsv, detectMapping, readRows } from './csv.js';
import { localYmd, addDays, isYmd } from './dates.js';
import * as view from './render.js';

// The site's public browser OAuth client id (not a secret), same as the venue page.
const CLIENT_ID = '350811251793-a740bu9llt1pf4ecaqfkiapl11entqrm.apps.googleusercontent.com';
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const PREVIEW_ROWS = 5;

const byId = (id) => document.getElementById(id);
const today = () => localYmd();

// ── the core trio ───────────────────────────────────────────────
const store = createStore();

const auth = createAuth({
  clientId: CLIENT_ID,
  // Signing in clears the example data first, so the fictional set can never be
  // pushed to Drive; connect() then merges the real Drive file in (never overwrites).
  onToken: () => {
    if (store.isDemo()) store.clearDemo();
    sync.connect();
    reflectAuthUI();
  },
  onExpired: () => {
    view.setSyncStatus('local-only');
    reflectAuthUI();
    toast('Drive sign-in expired. Tap "Sign in to back up" to resume.', 'info');
  },
  onError: (type) => {
    reflectAuthUI();
    toast(type === 'popup_closed' || type === 'popup_failed_to_open'
      ? 'The sign-in window was blocked or closed. Try again.'
      : 'Could not sign in to Google. The list still works on this device.', 'error');
  },
});

const sync = createSync({
  store,
  auth,
  drive: createDrive(DRIVE_FILENAME),
  fileIdKey: DRIVE_FILE_ID_KEY,
  onStatus: (s) => view.setSyncStatus(s),
});

// ── the list ────────────────────────────────────────────────────
function controls() {
  return {
    show: document.querySelector('input[name="filter-show"]:checked')?.value || 'all',
    notSeen: parseInt(byId('filter-notseen').value, 10) || 0,
    query: byId('search-input').value,
    sort: byId('sort-select').value,
  };
}

const SHOW_WORDS = { 'not-reached': 'not reached yet', due: 'follow-up due', booked: 'booked', dnc: 'do not contact' };
// The filters sit in a closed box on a phone, so its summary says which are on.
function filterSummary(c) {
  const parts = [SHOW_WORDS[c.show], c.notSeen > 0 ? `not seen in ${c.notSeen}+ months` : ''].filter(Boolean);
  return parts.length ? `Filters: ${parts.join(', ')}` : 'Filters: showing everyone';
}

const SORT_NOTES = {
  longest: 'Longest since seen first. Clients with no visit on record go last.',
  recent: 'Most recently seen first. Clients with no visit on record go last.',
  name: 'By name, A to Z.',
};

function refresh() {
  const c = controls();
  const all = store.getClients();
  const day = today();
  const visible = sortClients(filterClients(all, c, day), c.sort);
  const filtered = c.show !== 'all' || c.notSeen > 0 || !!c.query.trim();
  view.renderList(visible, { total: all.length, today: day, demo: store.isDemo(), filtered });
  view.fillWhereOptions(all);
  byId('sort-note').textContent = SORT_NOTES[c.sort] || SORT_NOTES.longest;
  byId('filter-summary').textContent = filterSummary(c);
  byId('demo-banner').classList.toggle('hidden', !store.isDemo());
  if (currentDetailId && !byId('client-sheet').hidden) {
    const fresh = store.getClient(currentDetailId);
    if (fresh) view.renderDetail(fresh, day);
  }
}

// ── toasts (never alert()) ──────────────────────────────────────
let toastBox = null;
function toast(message, kind = 'info') {
  if (!toastBox) {
    toastBox = document.createElement('div');
    toastBox.className = 'crm-toast-container';
    toastBox.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastBox);
  }
  const t = document.createElement('div');
  t.className = `crm-toast crm-toast--${kind}`;
  t.textContent = message;
  toastBox.appendChild(t);
  requestAnimationFrame(() => t.classList.add('crm-toast--in'));
  setTimeout(() => { t.classList.remove('crm-toast--in'); setTimeout(() => t.remove(), 300); }, 3600);
}

// ── sheets: open/close, focus trap, Escape, backdrop ───────────
const sheetStack = [];

function openSheet(id, opener) {
  const sheet = byId(id);
  const existing = sheetStack.findIndex((s) => s.id === id);
  if (existing !== -1) {
    if (!sheet.hidden) return;
    sheetStack.splice(existing, 1);
  }
  sheet.hidden = false;
  sheetStack.push({ id, opener: opener || document.activeElement });
  document.body.classList.add('crm-modal-open');
  const first = focusables(sheet)[0];
  if (first) first.focus();
}

function closeSheet(id) {
  const top = id || topSheet();
  const sheet = top && byId(top);
  if (!sheet) return;
  sheet.hidden = true;
  const idx = sheetStack.findIndex((s) => s.id === top);
  const entry = idx === -1 ? null : sheetStack.splice(idx, 1)[0];
  if (entry?.opener?.isConnected && typeof entry.opener.focus === 'function') entry.opener.focus();
  if (!sheetStack.length) document.body.classList.remove('crm-modal-open');
  if (top === 'csv-sheet') forgetCsv();
}

const topSheet = () => (sheetStack.length ? sheetStack[sheetStack.length - 1].id : null);

function focusables(root) {
  return [...root.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])')]
    .filter((el) => el.offsetParent !== null);
}

document.addEventListener('keydown', (e) => {
  const id = topSheet();
  if (!id) return;
  if (e.key === 'Escape') { e.preventDefault(); closeSheet(id); return; }
  if (e.key !== 'Tab') return;
  const items = focusables(byId(id));
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

document.addEventListener('click', (e) => {
  const closer = e.target.closest('[data-close]');
  const sheet = closer ? closer.closest('.crm-sheet') : (e.target.classList?.contains('crm-sheet') ? e.target : null);
  if (sheet && sheet.id !== 'confirm-sheet') closeSheet(sheet.id);
});

// In-page confirm for deletes. Resolves true (OK) or false (Cancel, Esc, backdrop).
function confirmAction(message, okText = 'Delete') {
  return new Promise((resolve) => {
    const sheet = byId('confirm-sheet');
    byId('confirm-message').textContent = message;
    byId('confirm-ok').textContent = okText;
    const finish = (result) => {
      byId('confirm-ok').removeEventListener('click', onOk);
      sheet.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey, true);
      closeSheet('confirm-sheet');
      resolve(result);
    };
    const onOk = () => finish(true);
    const onClick = (e) => { if (e.target.closest('[data-close]') || e.target === sheet) finish(false); };
    const onKey = (e) => { if (e.key === 'Escape' && topSheet() === 'confirm-sheet') { e.preventDefault(); e.stopPropagation(); finish(false); } };
    byId('confirm-ok').addEventListener('click', onOk);
    sheet.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey, true);
    openSheet('confirm-sheet');
  });
}

// ── after a call: tap Call, come back, the Log a call sheet opens (once) ──
let pendingCall = null; // { id, away, at }
function rememberCall(id) { pendingCall = { id, away: false, at: Date.now() }; }

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    if (pendingCall) pendingCall.away = true;
    sync.flushNow();
    return;
  }
  auth.checkExpiry();
  const call = pendingCall;
  if (!call || !call.away) return;
  pendingCall = null;
  if (Date.now() - call.at < 3 * 3600 * 1000 && store.getClient(call.id)) openCall(call.id);
});
window.addEventListener('pagehide', () => sync.flushNow());

// ── list interactions (delegated) ───────────────────────────────
byId('client-list').addEventListener('click', (e) => {
  const row = e.target.closest('.cl-row');
  if (!row) return;
  if (e.target.closest('.cl-call')) { rememberCall(row.dataset.id); return; }
  if (e.target.closest('.cl-row-open')) openDetail(row.dataset.id, e.target.closest('.cl-row-open'));
});

// ── detail sheet ────────────────────────────────────────────────
let currentDetailId = null;

function openDetail(id, opener) {
  const client = store.getClient(id);
  if (!client) { toast('That client is no longer on the list.', 'error'); return; }
  currentDetailId = id;
  view.renderDetail(client, today());
  openSheet('client-sheet', opener);
}

byId('detail-call').addEventListener('click', () => { if (currentDetailId) rememberCall(currentDetailId); });

byId('client-sheet').addEventListener('click', async (e) => {
  const action = e.target.closest('[data-action]')?.getAttribute('data-action');
  const id = currentDetailId;
  const client = id && store.getClient(id);
  if (!action || !client) return;
  if (action === 'log-call') openCall(id);
  else if (action === 'seen-today') {
    store.markSeen(id, today());
    store.logActivity(`Marked ${client.name} as seen today`);
    toast(`${client.name}: seen today.`, 'success');
  } else if (action === 'edit-client') {
    closeSheet('client-sheet');
    openForm(store.getClient(id));
  } else if (action === 'delete-client') {
    if (!(await confirmAction(`Delete ${client.name}? This cannot be undone.`))) return;
    store.deleteClient(id);
    store.logActivity(`Deleted client: ${client.name}`);
    closeSheet('client-sheet');
    toast(`Deleted ${client.name}.`, 'info');
  }
});

// ── add / edit ──────────────────────────────────────────────────
function openForm(client) {
  view.fillForm(client || null);
  openSheet('form-sheet');
}

byId('new-client-fab').addEventListener('click', () => openForm(null));
document.addEventListener('click', (e) => { if (e.target.closest('[data-action="new-client"]')) openForm(null); });
byId('field-lastseen-today').addEventListener('click', () => { byId('field-lastseen').value = today(); });

byId('client-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const data = view.readForm();
  if (!data.name) { toast('A client needs a name.', 'error'); byId('field-name').focus(); return; }
  if (data.lastSeen && !isYmd(data.lastSeen)) { toast('That last-seen date is not a real date.', 'error'); return; }
  const editingId = byId('form-client-id').value;
  const saved = editingId ? store.updateClient(editingId, data) : store.createClient(data);
  if (!saved) { toast('Could not save that client.', 'error'); return; }
  store.logActivity(`${editingId ? 'Updated' : 'Added'} client: ${saved.name}`);
  closeSheet('form-sheet');
  toast(`${editingId ? 'Saved' : 'Added'} ${saved.name}.`, 'success');
});

// ── log a call ──────────────────────────────────────────────────
function openCall(id) {
  const client = store.getClient(id);
  if (!client) return;
  byId('call-form').reset();
  byId('call-client-id').value = id;
  byId('call-client-name').textContent = client.name;
  openSheet('call-sheet');
}

byId('call-form').addEventListener('change', (e) => {
  if (e.target.name === 'call-outcome' && e.target.value === 'call-back' && !byId('call-followup').value) {
    byId('call-followup').value = addDays(today(), 7);
  }
});

byId('call-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const outcome = document.querySelector('input[name="call-outcome"]:checked')?.value;
  if (!outcome) { toast('Tap how the call went first.', 'error'); return; }
  const id = byId('call-client-id').value;
  const followUp = byId('call-followup').value;
  const saved = store.addAttempt(id, { outcome, note: byId('call-note').value, followUp: isYmd(followUp) ? followUp : '' });
  if (!saved) { toast('Could not log that call.', 'error'); return; }
  store.logActivity(`Logged a call to ${saved.name}: ${OUTCOMES[outcome]}`);
  closeSheet('call-sheet');
  toast(`Logged: ${OUTCOMES[outcome]}.`, 'success');
});

// ── filters, search, sort ───────────────────────────────────────
let searchTimer = null;
byId('search-input').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(refresh, 200); });
['filter-notseen', 'sort-select'].forEach((id) => byId(id).addEventListener('change', refresh));
document.querySelectorAll('input[name="filter-show"]').forEach((r) => r.addEventListener('change', refresh));

// ── files: read in the browser, never uploaded anywhere by this page ──
function readFile(input, onText) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  if (file.size > MAX_FILE_BYTES) { toast('That file is too big (over 5 MB).', 'error'); return; }
  const reader = new FileReader();
  reader.onload = () => onText(String(reader.result || ''), file.name);
  reader.onerror = () => toast('Could not read that file.', 'error');
  reader.readAsText(file);
}

// Spreadsheet (CSV) import: map the columns, preview, then merge.
let csv = null; // { rows, fileName } while the import sheet is open, then forgotten
function forgetCsv() { csv = null; byId('csv-preview').textContent = ''; }

function showPreview() {
  const rows = readRows(csv.rows, view.readMapping());
  view.renderPreview(rows.slice(0, PREVIEW_ROWS), { total: rows.length, fileName: csv.fileName });
}

['csv-btn', 'demo-csv-btn'].forEach((id) => byId(id).addEventListener('click', () => byId('csv-file').click()));
byId('csv-file').addEventListener('change', (e) => readFile(e.target, (text, fileName) => {
  const rows = parseCsv(text);
  if (rows.length < 2) { toast('No rows found under the header row.', 'error'); return; }
  csv = { rows, fileName };
  view.fillMapping(rows[0], detectMapping(rows[0]));
  showPreview();
  openSheet('csv-sheet');
}));
byId('csv-sheet').addEventListener('change', (e) => { if (csv && e.target.matches('select[data-map]')) showPreview(); });

byId('csv-confirm-btn').addEventListener('click', () => {
  if (!csv) return;
  const mapping = view.readMapping();
  if (mapping.name < 0 && mapping.first < 0 && mapping.last < 0) { toast('Pick the column that holds the name.', 'error'); return; }
  const res = store.mergeImportedRows(readRows(csv.rows, mapping));
  const summary = `${res.added} added, ${res.updated} updated, ${res.skipped} skipped`;
  store.logActivity(`Imported a spreadsheet: ${summary}`);
  closeSheet('csv-sheet');
  toast(`Import done: ${summary}.`, 'success');
});

// JSON backup: export downloads the envelope; import MERGES, never replaces.
byId('export-btn').addEventListener('click', () => {
  if (store.isDemo()) { toast('This is example data. There is nothing of yours to export yet.', 'info'); return; }
  const blob = new Blob([JSON.stringify(store.exportData(), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `peoples-elbow-clients-${today()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  toast('Downloaded a backup of your list.', 'success');
});

byId('import-btn').addEventListener('click', () => byId('import-file').click());
byId('import-file').addEventListener('change', (e) => readFile(e.target, (text) => {
  let parsed;
  try { parsed = JSON.parse(text); } catch { toast('That file is not valid JSON.', 'error'); return; }
  const res = store.importData(parsed);
  if (!res.ok) { toast(res.error, 'error'); return; }
  store.logActivity(`Merged a backup file: ${res.added} added, ${res.updated} updated`);
  toast(`Merged: ${res.added} added, ${res.updated} updated.`, 'success');
}));

// ── activity, demo, sign-in ─────────────────────────────────────
byId('activity-btn').addEventListener('click', () => { view.renderActivity(store.getActivityLog()); openSheet('activity-sheet'); });

byId('demo-clear-btn').addEventListener('click', () => {
  store.clearDemo();
  store.logActivity('Started an empty list');
});

// signIn() must run inside the click handler (the iOS popup rule).
byId('sign-in-btn').addEventListener('click', () => auth.signIn());
byId('sign-out-btn').addEventListener('click', () => {
  auth.signOut();
  sync.reset();
  reflectAuthUI();
  toast('Signed out. Your list stays on this device.', 'info');
});

function reflectAuthUI() {
  const authed = auth.isAuthed();
  byId('sign-in-btn').classList.toggle('hidden', authed);
  byId('sign-out-btn').classList.toggle('hidden', !authed);
}

// ── boot ────────────────────────────────────────────────────────
store.subscribe(refresh);
store.init();
reflectAuthUI();
view.setSyncStatus(sync.getStatus());
setInterval(() => auth.checkExpiry(), 60000);
auth.ready(() => {
  reflectAuthUI();
  // A token already in this tab (signed in here or on the venue page) counts as
  // signed in: clear the example data before the first Drive connect.
  if (auth.isAuthed()) {
    if (store.isDemo()) store.clearDemo();
    sync.connect();
  }
});

// Offline support: the same service worker as the venue page (files only, never data).
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker registration failed (the page still works):', err));
  });
}
