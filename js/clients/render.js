// ============================================
// Client Follow-Ups: render.js
//
// The only module that puts client data on screen, and it does it one way:
// clone a <template> from clients.html, fill it with textContent / .value /
// setAttribute. No HTML strings, ever, so a name or a note can never become
// markup. Links: a tel: href is digits and + only (telHref), a mailto: href is
// encodeURIComponent of the address (mailtoHref).
//
// A pure view: no state, no store calls, no event wiring (app.js owns those).
// Status always reads in words, with an icon; colour is never the only signal.
// ============================================

import { OUTCOMES, telHref, mailtoHref, lastAttempt, attemptsNewestFirst, isFollowUpDue, isBooked } from './store.js';
import { lastSeenText, agoText, localYmd, shortDate } from './dates.js';
import { deviceWord } from '../crm/utils.js';

const byId = (id) => document.getElementById(id);
const clone = (id) => byId(id).content.firstElementChild.cloneNode(true);
const field = (root, name) => root.querySelector(`[data-field="${name}"]`);
const setText = (el, value) => { if (el) el.textContent = value ?? ''; };

// "Left voicemail, 3 days ago"
export function attemptText(attempt, today) {
  if (!attempt) return 'Not called yet';
  return `${OUTCOMES[attempt.outcome] || 'Called'}, ${agoText(localYmd(new Date(attempt.date)), today)}`;
}

const TAGS = {
  due: { icon: 'fa-bell', text: 'Follow-up due' },
  booked: { icon: 'fa-calendar-check', text: 'Booked' },
  dnc: { icon: 'fa-ban', text: 'Do not contact' },
};

function tagsFor(client, today) {
  return [
    client.doNotContact && 'dnc',
    isBooked(client) && 'booked',
    !client.doNotContact && isFollowUpDue(client, today) && 'due',
  ].filter(Boolean);
}

function fillTags(container, client, today) {
  container.textContent = '';
  for (const key of tagsFor(client, today)) {
    const tag = clone('tag-template');
    tag.classList.add(`cl-tag--${key}`);
    tag.querySelector('i').classList.add('fas', TAGS[key].icon);
    setText(field(tag, 'text'), TAGS[key].text);
    container.appendChild(tag);
  }
  container.hidden = !container.childElementCount;
}

// Call link: only with a usable phone, never for do-not-contact.
function fillCall(link, client) {
  const callable = !client.doNotContact && !!telHref(client.phone);
  link.hidden = !callable;
  if (callable) {
    link.setAttribute('href', telHref(client.phone));
    link.setAttribute('aria-label', `Call ${client.name}`);
  } else {
    link.removeAttribute('href');
  }
}

export function renderList(clients, { total = clients.length, today = localYmd(), demo = false, filtered = false } = {}) {
  const list = byId('client-list');
  list.textContent = '';
  for (const c of clients) {
    const li = clone('client-row-template');
    li.dataset.id = c.id;
    setText(field(li, 'name'), c.name);
    setText(field(li, 'seen'), lastSeenText(c.lastSeen, today));
    setText(field(li, 'last'), attemptText(lastAttempt(c), today));
    fillTags(field(li, 'tags'), c, today);
    fillCall(field(li, 'call'), c);
    list.appendChild(li);
  }
  const count = clients.length === total ? `${total} client${total === 1 ? '' : 's'}` : `${clients.length} of ${total} clients`;
  setText(byId('client-count'), count);
  byId('empty-state').classList.toggle('hidden', clients.length > 0);
  setText(byId('empty-text'), total === 0 && !demo ? 'No clients yet. Add one, or import a spreadsheet.' : filtered ? 'No clients match these filters.' : 'No clients yet.');
}

export function renderDetail(client, today = localYmd()) {
  setText(byId('client-sheet-title'), client.name);
  setText(byId('detail-seen'), `${lastSeenText(client.lastSeen, today)}. ${attemptText(lastAttempt(client), today)}.`);
  fillTags(byId('detail-tags'), client, today);
  fillCall(byId('detail-call'), client);

  // kind: 'tel' or 'mailto' makes a link (only when the value is usable and the
  // client may be contacted); anything else is plain text.
  const valueOrDash = (id, text, kind = '') => {
    const slot = byId(id);
    slot.textContent = '';
    slot.classList.toggle('crm-detail-value--empty', !text);
    const linkable = !client.doNotContact && (kind === 'tel' ? !!telHref(text) : kind === 'mailto' && !!mailtoHref(text));
    if (!text || !linkable) { slot.textContent = text || 'Not recorded'; return; }
    const a = document.createElement('a');
    a.className = 'crm-detail-link';
    a.setAttribute('href', kind === 'tel' ? telHref(text) : mailtoHref(text));
    a.textContent = text;
    slot.appendChild(a);
  };
  valueOrDash('detail-phone', client.phone, 'tel');
  valueOrDash('detail-email', client.email, 'mailto');
  valueOrDash('detail-where', client.where);
  valueOrDash('detail-notes', client.notes);

  const attempts = attemptsNewestFirst(client);
  setText(byId('detail-attempts-heading'), `Calls (${attempts.length})`);
  const list = byId('detail-attempts');
  list.textContent = '';
  for (const a of attempts) {
    const li = clone('attempt-template');
    const when = new Date(a.date);
    setText(field(li, 'head'), `${OUTCOMES[a.outcome]}, ${shortDate(localYmd(when))} (${agoText(localYmd(when), today)})`);
    setText(field(li, 'followup'), a.followUp ? `Follow up on ${shortDate(a.followUp)}` : '');
    setText(field(li, 'note'), a.note);
    field(li, 'followup').hidden = !a.followUp;
    field(li, 'note').hidden = !a.note;
    list.appendChild(li);
  }
  byId('detail-no-attempts').hidden = attempts.length > 0;
}

export function fillForm(client) {
  byId('client-form').reset();
  setText(byId('form-title'), client ? 'Edit client' : 'New client');
  byId('form-client-id').value = client ? client.id : '';
  byId('field-name').value = client ? client.name : '';
  byId('field-phone').value = client ? client.phone : '';
  byId('field-email').value = client ? client.email : '';
  byId('field-lastseen').value = client ? client.lastSeen : '';
  byId('field-where').value = client ? client.where : '';
  byId('field-notes').value = client ? client.notes : '';
  byId('field-dnc').checked = !!(client && client.doNotContact);
}

export function readForm() {
  const val = (id) => byId(id).value.trim();
  return {
    name: val('field-name'),
    phone: val('field-phone'),
    email: val('field-email'),
    lastSeen: val('field-lastseen'),
    where: val('field-where'),
    notes: val('field-notes'),
    doNotContact: byId('field-dnc').checked,
  };
}

// The "where" datalist offers every value already used.
export function fillWhereOptions(clients) {
  const list = byId('where-options');
  list.textContent = '';
  const values = [...new Set(clients.map((c) => c.where).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  for (const v of values) {
    const opt = document.createElement('option');
    opt.value = v;
    list.appendChild(opt);
  }
}

export function renderActivity(log) {
  const list = byId('activity-list');
  list.textContent = '';
  if (!log.length) {
    const li = clone('activity-template');
    setText(field(li, 'message'), 'Nothing logged yet.');
    list.appendChild(li);
    return;
  }
  for (const entry of log) {
    const li = clone('activity-template');
    const when = new Date(entry.timestamp);
    setText(field(li, 'time'), Number.isNaN(when.getTime()) ? '' : when.toLocaleString());
    setText(field(li, 'message'), entry.message);
    list.appendChild(li);
  }
}

// ── spreadsheet import sheet ──
// headers: the file's header row. Each mapping select gets "(not used)" plus one
// option per column, labelled with the header text (textContent, never markup).
export function fillMapping(headers, mapping) {
  for (const select of document.querySelectorAll('#csv-sheet select[data-map]')) {
    select.textContent = '';
    const none = document.createElement('option');
    none.value = '-1';
    none.textContent = '(not used)';
    select.appendChild(none);
    headers.forEach((h, i) => {
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = h || `Column ${i + 1}`;
      select.appendChild(opt);
    });
    select.value = String(mapping[select.dataset.map] ?? -1);
  }
}

export function readMapping() {
  const selects = [...document.querySelectorAll('#csv-sheet select[data-map]')];
  return Object.fromEntries(selects.map((s) => [s.dataset.map, parseInt(s.value, 10)]));
}

export function renderPreview(rows, { total, fileName }) {
  setText(byId('csv-summary'), `${fileName}: ${total} row${total === 1 ? '' : 's'} after the header.`);
  const list = byId('csv-preview');
  list.textContent = '';
  for (const r of rows) {
    const li = clone('preview-template');
    setText(field(li, 'name'), r.name || 'No name: this row will be skipped');
    setText(field(li, 'phone'), `Phone: ${r.phone || 'none'}`);
    setText(field(li, 'email'), `Email: ${r.email || 'none'}`);
    const date = r.lastSeen ? shortDate(r.lastSeen) : r.dateText ? `could not read "${r.dateText}"` : 'none';
    setText(field(li, 'date'), `Last visit: ${date}`);
    list.appendChild(li);
  }
}

// ── sync status pill: words first, the class only adds contrast ──
const SYNC = {
  'local-only': [`Saved on this ${deviceWord()}`, 'cl-status--local'],
  'pending': ['Saving to Drive', 'cl-status--pending'],
  'synced': ['Backed up to Drive', 'cl-status--synced'],
  'error': ['Backup paused, saved here', 'cl-status--error'],
};

export function setSyncStatus(status) {
  const el = byId('drive-status');
  const [text, cls] = SYNC[status] || SYNC['local-only'];
  setText(el, text);
  el.classList.remove(...Object.values(SYNC).map((s) => s[1]));
  el.classList.add(cls);
}
