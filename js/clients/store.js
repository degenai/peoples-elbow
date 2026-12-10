// ============================================
// Client Follow-Ups: store.js, the ONE source of truth for the clients list.
//
// A sibling of the Lead-o-Tron's store, built the same way and kept apart from
// it on purpose:
//  - its own storage keys, every one starting with 'leadOTronClients_';
//  - its own envelope, { kind: 'clients', schemaVersion: 1, clients, activityLog },
//    and it refuses any file that is not that kind (a venue file is turned away
//    whole, nothing changes), so venue data can never be merged in here;
//  - getters return clones; only this module writes state or storage;
//  - every ingress (load, JSON import, Drive merge) is normalised to a fixed
//    list of fields, so a stray column or field is dropped, never stored.
//
// Demo data (fictional characters) is shown only to a first-time visitor. It is
// never written to storage, never exported and never uploaded: edits to it stay
// in memory, and the first real add, import or sign-in replaces it with an empty
// real list.
//
// No DOM here, so `node --test` runs it.
// ============================================

import { generateId } from '../crm/utils.js';
import { demoEnvelope } from './demo-data.js';
import { isYmd, localYmd, monthsSince } from './dates.js';

const STORAGE_KEY = 'leadOTronClients_data';
const RECOVERY_KEY = 'leadOTronClients_recovery';
const HAD_DATA_KEY = 'leadOTronClients_hadRealData';
export const DRIVE_FILE_ID_KEY = 'leadOTronClients_driveFileId';
export const DRIVE_FILENAME = 'peoples-elbow-clients.json';

const KIND = 'clients';
const LOG_CAP = 100;
const WRONG_FILE = 'That is not a clients file (it may be a venue file). Nothing was changed.';

// The outcomes, in the order the Log a call sheet shows them, with their words.
export const OUTCOMES = {
  'no-answer': 'No answer',
  'voicemail': 'Left voicemail',
  'emailed': 'Emailed',
  'booked': 'Booked',
  'call-back': 'Call back later',
  'not-now': 'Not now',
  'wrong-number': 'Wrong number',
};
// Outcomes where he actually reached the person.
const REACHED = new Set(['booked', 'call-back', 'not-now']);

const nowISO = () => new Date().toISOString();
const clone = (x) => (typeof structuredClone === 'function' ? structuredClone(x) : JSON.parse(JSON.stringify(x)));
const emptyEnvelope = () => ({ kind: KIND, schemaVersion: 1, clients: [], activityLog: [] });
const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const stamp = (iso) => Date.parse(iso || '') || 0;

export function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}

// ── phone / email helpers (pure) ──────────────────────────────────
// Digits only, a leading US 1 dropped, so "(770) 555-0101" and "+1 770 555 0101" match.
export function phoneDigits(phone) {
  const d = String(phone ?? '').replace(/\D/g, '');
  return d.length === 11 && d[0] === '1' ? d.slice(1) : d;
}

// A tel: link built from digits and a leading + only. Nothing else gets through.
export function telHref(phone) {
  const raw = String(phone ?? '').trim();
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 7) return '';
  return 'tel:' + (raw.startsWith('+') ? '+' : '') + digits;
}

export function mailtoHref(email) {
  const e = String(email ?? '').trim();
  return /^[^\s@]+@[^\s@]+$/.test(e) ? 'mailto:' + encodeURIComponent(e) : '';
}

const nameKey = (name) => str(name).replace(/\s+/g, ' ').toLowerCase();

// ── derived facts (read time only, never stored) ──────────────────
// Attempts sorted newest first by their logged time.
export function attemptsNewestFirst(client) {
  return (client.attempts || []).slice().sort((a, b) => stamp(b.date) - stamp(a.date));
}

export function lastAttempt(client) {
  return attemptsNewestFirst(client)[0] || null;
}

// A follow-up is due when the latest attempt that set one has a date on or
// before today and nothing happened since: no later attempt, and no visit
// recorded on or after the day that follow-up was set.
export function isFollowUpDue(client, today) {
  const attempts = attemptsNewestFirst(client);
  const setter = attempts.find((a) => a.followUp);
  if (!setter || setter.followUp > today) return false;
  if (attempts[0] !== setter) return false;
  return !(client.lastSeen && client.lastSeen >= localYmd(new Date(setter.date)));
}

// Booked: the last attempt booked them and they have not come in since.
export function isBooked(client) {
  const last = lastAttempt(client);
  if (!last || last.outcome !== 'booked') return false;
  return !client.lastSeen || client.lastSeen < localYmd(new Date(last.date));
}

export function isReached(client) {
  return (client.attempts || []).some((a) => REACHED.has(a.outcome));
}

// ── filtering + sorting (pure; app.js reads the controls and calls these) ─
// show: 'all' | 'not-reached' | 'due' | 'booked' | 'dnc'. Do-not-contact clients
// appear only under 'dnc'. notSeen: 0 (any) or a month count; a client with no
// visit on record counts as not seen.
export function filterClients(clients, { show = 'all', notSeen = 0, query = '' } = {}, today = localYmd()) {
  const q = query.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, '');
  const matches = (c) => [c.name, c.phone, c.email, c.where, c.notes].some((v) => String(v || '').toLowerCase().includes(q))
    || (qDigits.length >= 3 && phoneDigits(c.phone).includes(qDigits));
  return clients.filter((c) => {
    if ((show === 'dnc') !== !!c.doNotContact) return false;
    if (show === 'not-reached' && isReached(c)) return false;
    if (show === 'due' && !isFollowUpDue(c, today)) return false;
    if (show === 'booked' && !isBooked(c)) return false;
    const months = monthsSince(c.lastSeen, today);
    if (notSeen > 0 && months !== null && months < notSeen) return false;
    return !q || matches(c);
  });
}

// sort: 'longest' (default: longest since seen first, no visit on record last),
// 'recent' (most recently seen first, no visit on record last) or 'name'.
export function sortClients(clients, sort = 'longest') {
  const byName = (a, b) => a.name.localeCompare(b.name);
  const seen = (dir) => (a, b) => {
    if (!a.lastSeen || !b.lastSeen) return (!a.lastSeen) - (!b.lastSeen) || byName(a, b);
    return dir * a.lastSeen.localeCompare(b.lastSeen) || byName(a, b);
  };
  const cmp = sort === 'name' ? byName : seen(sort === 'recent' ? -1 : 1);
  return clients.slice().sort(cmp);
}

// ── normalisation (every ingress) ─────────────────────────────────
// The wrong-file guard: only a clients envelope gets in. A venue file (leads)
// or anything else is refused whole.
export function isClientsEnvelope(obj) {
  return !!obj && typeof obj === 'object' && obj.kind === KIND && Array.isArray(obj.clients) && !Array.isArray(obj.leads);
}

const isoOr = (v, fallback) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : fallback);

function normalizeAttempt(a) {
  if (!a || typeof a !== 'object' || !Object.hasOwn(OUTCOMES, a.outcome)) return null;
  const date = isoOr(a.date, '');
  if (!date) return null;
  return { id: str(a.id) || generateId(), date, outcome: a.outcome, note: str(a.note), followUp: isYmd(a.followUp) ? a.followUp : '' };
}

// Union by id; the first copy of an id wins (callers pass the preferred side first).
const unionById = (...lists) => [...lists.flat().filter(Boolean)
  .reduce((m, x) => (m.has(x.id) ? m : m.set(x.id, x)), new Map()).values()];

function normalizeClient(c) {
  if (!c || typeof c !== 'object') return null;
  const createdAt = isoOr(c.createdAt, '');
  return {
    id: str(c.id) || generateId(),
    name: str(c.name).replace(/\s+/g, ' ') || 'No name',
    phone: str(c.phone),
    email: str(c.email),
    lastSeen: isYmd(c.lastSeen) ? c.lastSeen : '',
    where: str(c.where),
    notes: str(c.notes),
    doNotContact: c.doNotContact === true,
    attempts: unionById((Array.isArray(c.attempts) ? c.attempts : []).map(normalizeAttempt)),
    createdAt,
    updatedAt: isoOr(c.updatedAt, createdAt),
  };
}

function normalizeLog(log) {
  const seen = new Set();
  return (Array.isArray(log) ? log : [])
    .filter((e) => e && typeof e.message === 'string' && typeof e.timestamp === 'string')
    .map((e) => ({ timestamp: e.timestamp, message: e.message }))
    .filter((e) => { const k = `${e.timestamp}|${e.message}`; return !seen.has(k) && seen.add(k); })
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, LOG_CAP);
}

// Last write wins per client on updatedAt; attempts are unioned by id either way.
function mergeClient(local, remote) {
  const winner = stamp(remote.updatedAt) >= stamp(local.updatedAt) ? remote : local;
  return { ...clone(winner), attempts: unionById(winner.attempts, winner === remote ? local.attempts : remote.attempts) };
}

function mergeLists(local, remote) {
  const byId = new Map(local.map((c) => [c.id, c]));
  let added = 0;
  let updated = 0;
  for (const r of remote) {
    const l = byId.get(r.id);
    if (!l) { byId.set(r.id, clone(r)); added++; continue; }
    const merged = mergeClient(l, r);
    if (JSON.stringify(merged) !== JSON.stringify(l)) updated++;
    byId.set(r.id, merged);
  }
  return { clients: [...byId.values()], added, updated };
}

export function normalizeEnvelope(obj) {
  if (!isClientsEnvelope(obj)) return { ok: false, error: WRONG_FILE };
  const clients = [...obj.clients.map(normalizeClient).filter(Boolean)
    .reduce((m, c) => m.set(c.id, m.has(c.id) ? mergeClient(m.get(c.id), c) : c), new Map()).values()];
  return { ok: true, data: { kind: KIND, schemaVersion: 1, clients, activityLog: normalizeLog(obj.activityLog) } };
}

// ── the store ─────────────────────────────────────────────────────
export function createStore({ storage } = {}) {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : memoryStorage());
  let state = emptyEnvelope();
  let demo = false;
  const subs = new Set();

  const snapshot = () => clone(state);
  function emit() { const snap = snapshot(); subs.forEach((fn) => { try { fn(snap, demo); } catch (e) { console.error(e); } }); }

  // Demo state is never persisted: a demo edit stays in memory and the demo
  // flag stays up, so fictional people can never be saved, exported or synced.
  function commit() {
    if (!demo) {
      try {
        store.setItem(HAD_DATA_KEY, '1');
        store.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch (e) { console.error('Client Follow-Ups: could not save to this device', e); }
    }
    emit();
  }

  function ensureReal() { if (demo) { state = emptyEnvelope(); demo = false; } }
  const find = (id) => state.clients.find((c) => c.id === id) || null;

  function init() {
    const raw = store.getItem(STORAGE_KEY);
    if (raw) {
      let parsed = null;
      try { parsed = normalizeEnvelope(JSON.parse(raw)); } catch { parsed = null; }
      if (parsed && parsed.ok) { state = parsed.data; demo = false; emit(); return; }
      // Unreadable or the wrong kind: back it up before anything else happens.
      try { store.setItem(RECOVERY_KEY, raw); } catch { /* ignore */ }
      console.error('Client Follow-Ups: saved data was unreadable; a copy was kept for recovery');
    }
    if (store.getItem(HAD_DATA_KEY) === '1') { state = emptyEnvelope(); demo = false; commit(); return; }
    state = normalizeEnvelope(demoEnvelope()).data;
    demo = true;
    emit();
  }

  // ── reads ──
  const getState = () => snapshot();
  const getClients = () => clone(state.clients);
  const getClient = (id) => { const c = find(id); return c ? clone(c) : null; };
  const getActivityLog = () => clone(state.activityLog);
  const isDemo = () => demo;
  const recoveredBlob = () => store.getItem(RECOVERY_KEY);

  // ── client mutations ──
  const EDITABLE = ['name', 'phone', 'email', 'lastSeen', 'where', 'notes', 'doNotContact'];
  const pick = (input) => Object.fromEntries(EDITABLE.filter((k) => k in (input || {})).map((k) => [k, input[k]]));

  function createClient(input = {}) {
    if (!str(input.name)) return null;
    ensureReal();
    const t = nowISO();
    const c = normalizeClient({ ...pick(input), id: generateId(), attempts: [], createdAt: t, updatedAt: t });
    state.clients.push(c);
    commit();
    return getClient(c.id);
  }

  function updateClient(id, patch = {}) {
    const c = find(id);
    if (!c) return null;
    const fields = pick(patch);
    if ('name' in fields && !str(fields.name)) delete fields.name;
    Object.assign(c, normalizeClient({ ...c, ...fields, updatedAt: nowISO() }), { id });
    commit();
    return getClient(id);
  }

  function markSeen(id, ymd = localYmd()) { return isYmd(ymd) ? updateClient(id, { lastSeen: ymd }) : null; }

  function deleteClient(id) {
    const before = state.clients.length;
    state.clients = state.clients.filter((c) => c.id !== id);
    if (state.clients.length === before) return false;
    commit();
    return true;
  }

  function addAttempt(clientId, attempt = {}) {
    const c = find(clientId);
    const a = normalizeAttempt({ id: generateId(), date: attempt.date || nowISO(), outcome: attempt.outcome, note: attempt.note, followUp: attempt.followUp });
    if (!c || !a) return null;
    c.attempts.push(a);
    c.updatedAt = nowISO();
    commit();
    return getClient(clientId);
  }

  function logActivity(message) {
    if (demo) return;
    state.activityLog = normalizeLog([{ timestamp: nowISO(), message: String(message) }, ...state.activityLog]);
    commit();
  }

  // ── bulk ingress: everything MERGES, nothing replaces ──
  // JSON import (a backup file) and the Drive merge share one rule.
  function importData(obj) {
    const res = normalizeEnvelope(obj);
    if (!res.ok) return res;
    ensureReal();
    const merged = mergeLists(state.clients, res.data.clients);
    state.clients = merged.clients;
    state.activityLog = normalizeLog([...state.activityLog, ...res.data.activityLog]);
    commit();
    return { ok: true, added: merged.added, updated: merged.updated, count: res.data.clients.length };
  }

  function mergeRemote(envelope) {
    const res = importData(envelope);
    return res.ok ? { ok: true } : res;
  }

  // Spreadsheet rows ({ name, phone, email, lastSeen } from csv.js). Match by
  // phone, then email, then name; fill empty fields; move lastSeen only forward;
  // never delete, never overwrite a field that has something in it.
  function mergeImportedRows(rows = []) {
    const usable = rows.filter((r) => r && str(r.name));
    const result = { ok: true, added: 0, updated: 0, skipped: rows.length - usable.length };
    if (!usable.length) return result;
    ensureReal();
    const t = nowISO();
    for (const r of usable) {
      const row = { name: str(r.name), phone: str(r.phone), email: str(r.email), lastSeen: isYmd(r.lastSeen) ? r.lastSeen : '' };
      const match = findMatch(row);
      if (!match) {
        state.clients.push(normalizeClient({ ...row, id: generateId(), attempts: [], createdAt: t, updatedAt: t }));
        result.added++;
        continue;
      }
      let changed = false;
      if (row.lastSeen && row.lastSeen > match.lastSeen) { match.lastSeen = row.lastSeen; changed = true; }
      for (const k of ['phone', 'email']) if (!match[k] && row[k]) { match[k] = row[k]; changed = true; }
      if (changed) { match.updatedAt = t; result.updated++; } else result.skipped++;
    }
    commit();
    return result;
  }

  function findMatch(row) {
    const digits = phoneDigits(row.phone);
    const email = row.email.toLowerCase();
    return (digits && state.clients.find((c) => phoneDigits(c.phone) === digits))
      || (email && state.clients.find((c) => c.email.toLowerCase() === email))
      || state.clients.find((c) => nameKey(c.name) === nameKey(row.name))
      || null;
  }

  // What leaves the store (export, Drive). Demo data is never part of it.
  const exportData = () => (demo ? emptyEnvelope() : snapshot());

  function clearDemo() { state = emptyEnvelope(); demo = false; commit(); }

  function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }

  return {
    init, subscribe,
    getState, getClients, getClient, getActivityLog, isDemo, recoveredBlob,
    createClient, updateClient, markSeen, deleteClient, addAttempt,
    logActivity, importData, mergeRemote, mergeImportedRows, exportData, clearDemo,
  };
}
