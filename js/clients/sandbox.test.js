// ============================================
// The sandbox proof: the clients list and the Lead-o-Tron cannot mix.
//
// These tests read the real source files (no stand-ins) and check, statically:
//   1. imports: js/clients/ takes only auth, drive, sync and utils from js/crm/,
//      and js/crm/ imports nothing from js/clients/;
//   2. storage keys: everything the clients code touches is leadOTronClients_*,
//      and neither side names the other's keys;
//   4. network: no fetch, XHR, beacon, socket, event stream or import() here;
//   5. clients.html's own, tighter Content-Security-Policy and its scripts;
//   6. no client data in a URL;
//   7. no HTML-string sinks; tel:/mailto: links built only by telHref/mailtoHref;
//   8. the demo set is fictional characters with 555-01xx phones and
//      @example.com emails, and no name appears anywhere else in the feature;
//   9. the service worker precaches the page and every clients module.
// Rule 3 (the wrong-file guard, both ways) is behaviour, so it lives in
// js/clients/store.test.js and js/crm/store.test.js.
// ============================================

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import vm from 'node:vm';
import { parse as parseJS } from 'acorn';
import { parse as parseHTML } from 'parse5';
import { demoEnvelope } from './demo-data.js';
import { isBooked, isFollowUpDue } from './store.js';
import { monthsSince } from './dates.js';

const ROOT = new URL('../../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, ROOT), 'utf8');
const jsIn = (dir) => readdirSync(new URL(dir, ROOT)).filter((f) => f.endsWith('.js')).map((f) => dir + f).sort();
const isTest = (f) => /\.test\.js$/.test(f);

const CLIENT_FILES = jsIn('js/clients/');
const CLIENT_RUNTIME = CLIENT_FILES.filter((f) => !isTest(f));
const VENUE_FILES = jsIn('js/crm/');
const ALLOWED_FROM_CRM = ['js/crm/auth.js', 'js/crm/drive.js', 'js/crm/sync.js', 'js/crm/utils.js'];
const PREFIX = 'leadOTronClients_';
// Built by joining so this file does not itself "mention" the venue keys.
const VENUE_KEYS = [['leadOTron', '_crmData'], ['leadOTron', '_driveFileId'], ['leadOTron', 'Config']].map((p) => p.join(''));

const astCache = new Map();
function ast(rel) {
  if (!astCache.has(rel)) astCache.set(rel, parseJS(read(rel), { ecmaVersion: 'latest', sourceType: 'module' }));
  return astCache.get(rel);
}

// Visit every node; fn(node, parent).
function walk(node, fn, parent = null) {
  if (!node || typeof node.type !== 'string') return;
  fn(node, parent);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'parent') continue;
    if (Array.isArray(value)) value.forEach((child) => walk(child, fn, node));
    else if (value && typeof value.type === 'string') walk(value, fn, node);
  }
}
const nodes = (rel, pred) => { const out = []; walk(ast(rel), (n, p) => { if (pred(n, p)) out.push({ node: n, parent: p }); }); return out; };

function importsOf(rel) {
  return nodes(rel, (n) => ['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(n.type) && n.source)
    .map(({ node }) => ({ dynamic: node.type === 'ImportExpression', spec: node.source.type === 'Literal' ? node.source.value : null }));
}
const resolve = (from, spec) => posix.normalize(posix.join(posix.dirname(from), spec));

function importGraph(entry) {
  const seen = new Set();
  const visit = (rel) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    for (const { spec } of importsOf(rel)) if (spec && spec.startsWith('.')) visit(resolve(rel, spec));
  };
  visit(entry);
  return seen;
}

const propName = (m) => (m?.type !== 'MemberExpression' ? null : m.computed ? (m.property.type === 'Literal' ? m.property.value : null) : m.property.name);
const stringsIn = (rel) => nodes(rel, (n) => (n.type === 'Literal' && typeof n.value === 'string') || n.type === 'TemplateElement')
  .map(({ node }) => (node.type === 'Literal' ? node.value : node.value.cooked));

// ── Rule 1: imports ───────────────────────────────────────────────
test('rule 1: js/clients imports from js/crm only auth, drive, sync and utils', () => {
  for (const rel of CLIENT_FILES) {
    for (const { dynamic, spec } of importsOf(rel)) {
      assert.equal(dynamic, false, `${rel}: no import()`);
      assert.ok(spec, `${rel}: import sources are plain strings`);
      if (!spec.startsWith('.')) {
        assert.ok(isTest(rel) && (spec.startsWith('node:') || ['acorn', 'parse5'].includes(spec)), `${rel}: bare import ${spec}`);
        continue;
      }
      const target = resolve(rel, spec);
      assert.ok(target.startsWith('js/clients/') || ALLOWED_FROM_CRM.includes(target), `${rel} may not import ${target}`);
    }
  }
});

test('rule 1: the whole clients import graph reaches no other venue module', () => {
  const graph = importGraph('js/clients/app.js');
  const crm = [...graph].filter((f) => f.startsWith('js/crm/')).sort();
  assert.deepEqual(crm, ALLOWED_FROM_CRM);
  for (const banned of ['store', 'render', 'demo-data', 'route', 'route-finder', 'geocoding', 'email-lead-parser', 'data-normalizer', 'constants', 'motion']) {
    assert.ok(!graph.has(`js/crm/${banned}.js`), `clients must never load js/crm/${banned}.js`);
  }
});

test('rule 1: js/crm imports nothing from js/clients', () => {
  for (const rel of VENUE_FILES) {
    for (const { spec } of importsOf(rel)) {
      assert.ok(!spec || !resolve(rel, spec).startsWith('js/clients/'), `${rel} imports ${spec}`);
      assert.ok(!spec || !spec.includes('clients'), `${rel} imports ${spec}`);
    }
  }
  assert.doesNotMatch(read('crm.html'), /js\/clients\//, 'crm.html loads no clients code');
});

// ── Rule 2: storage keys ──────────────────────────────────────────
test('rule 2: every storage key in the clients code starts with leadOTronClients_', () => {
  // Every top-level string constant, so an identifier argument can be resolved.
  const constants = new Map();
  for (const rel of CLIENT_RUNTIME) {
    for (const { node } of nodes(rel, (n) => n.type === 'VariableDeclarator' && n.init?.type === 'Literal' && typeof n.init.value === 'string')) {
      constants.set(node.id.name, node.init.value);
    }
  }
  let calls = 0;
  for (const rel of CLIENT_RUNTIME) {
    for (const { node } of nodes(rel, (n) => n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && ['getItem', 'setItem', 'removeItem'].includes(propName(n.callee)))) {
      const arg = node.arguments[0];
      const key = arg?.type === 'Literal' ? arg.value : arg?.type === 'Identifier' ? constants.get(arg.name) : undefined;
      assert.equal(typeof key, 'string', `${rel}: a storage key must be a string constant`);
      assert.ok(key.startsWith(PREFIX), `${rel}: storage key ${key}`);
      calls++;
    }
    for (const s of stringsIn(rel)) if (/^leadOTron/.test(s)) assert.ok(s.startsWith(PREFIX), `${rel}: ${s}`);
  }
  assert.ok(calls >= 3, 'the store really does use storage');
  // The Drive file-id key handed to the shared sync engine.
  const syncCall = nodes('js/clients/app.js', (n) => n.type === 'CallExpression' && n.callee.name === 'createSync')[0].node;
  const keyProp = syncCall.arguments[0].properties.find((p) => p.key.name === 'fileIdKey');
  assert.ok(keyProp, 'app.js passes its own fileIdKey to createSync');
  assert.ok(constants.get(keyProp.value.name).startsWith(PREFIX));
  // Only the store reaches for browser storage directly.
  for (const rel of CLIENT_RUNTIME.filter((f) => f !== 'js/clients/store.js')) {
    assert.equal(nodes(rel, (n) => n.type === 'Identifier' && ['localStorage', 'sessionStorage', 'indexedDB'].includes(n.name)).length, 0, rel);
  }
});

test('rule 2: neither side names the other side\'s keys', () => {
  for (const rel of VENUE_FILES) assert.ok(!read(rel).includes(PREFIX), `${rel} mentions ${PREFIX}`);
  for (const rel of [...CLIENT_FILES, 'clients.html']) {
    for (const key of VENUE_KEYS) assert.ok(!read(rel).includes(key), `${rel} mentions ${key}`);
  }
});

// ── Rule 4: network ───────────────────────────────────────────────
test('rule 4: no network calls of its own anywhere in js/clients', () => {
  const banned = new Set(['fetch', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'EventSource', 'Image', 'open']);
  for (const rel of CLIENT_FILES) {
    assert.equal(nodes(rel, (n) => n.type === 'ImportExpression').length, 0, `${rel}: import()`);
    const hits = nodes(rel, (n, p) =>
      (n.type === 'Identifier' && banned.has(n.name) && !(p?.type === 'Property' && p.key === n && !p.computed) && !(p?.type === 'MemberExpression' && p.property === n && !p.computed))
      || (n.type === 'MemberExpression' && banned.has(propName(n)) && !(propName(n) === 'open' && n.object.type === 'Identifier' && n.object.name !== 'window'))
      // A string naming one could reach it as window['fetch']; this file's own
      // list of banned names above is the only place such strings may sit.
      || (rel !== 'js/clients/sandbox.test.js' && n.type === 'Literal' && ['fetch', 'sendBeacon', 'XMLHttpRequest', 'WebSocket', 'EventSource'].includes(n.value)));
    assert.deepEqual(hits.map(({ node }) => node.name || propName(node) || node.value), [], rel);
    // No assignment that could make the browser load a URL (img.src, form.action, ...).
    const loads = nodes(rel, (n) => n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && ['src', 'action', 'formAction', 'srcset', 'location'].includes(propName(n.left)));
    assert.equal(loads.length, 0, rel);
  }
});

// ── Rule 5: the page ──────────────────────────────────────────────
function htmlNodes(html, pred) {
  const out = [];
  const visit = (n) => { if (pred(n)) out.push(n); (n.childNodes || []).forEach(visit); if (n.content) visit(n.content); };
  visit(parseHTML(html));
  return out;
}
const attr = (n, name) => n.attrs?.find((a) => a.name === name)?.value;
function cspOf(html) {
  const meta = htmlNodes(html, (n) => n.tagName === 'meta' && attr(n, 'http-equiv')?.toLowerCase() === 'content-security-policy');
  assert.equal(meta.length, 1, 'exactly one CSP meta');
  return Object.fromEntries(attr(meta[0], 'content').split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([k, ...v]) => [k, v]));
}

test('rule 5: clients.html carries its own, tighter Content-Security-Policy', () => {
  const csp = cspOf(read('clients.html'));
  const venue = cspOf(read('crm.html'));
  assert.deepEqual(csp, {
    'default-src': ["'self'"],
    'script-src': ["'self'", 'https://accounts.google.com', 'https://apis.google.com', 'https://www.gstatic.com'],
    'connect-src': ["'self'", 'https://www.googleapis.com', 'https://oauth2.googleapis.com', 'https://accounts.google.com', 'https://www.gstatic.com'],
    'frame-src': ['https://accounts.google.com'],
    'img-src': ["'self'", 'data:'],
    'style-src': venue['style-src'],
    'font-src': venue['font-src'],
    'manifest-src': ["'self'"],
    'worker-src': ["'self'"],
    'base-uri': ["'self'"],
    'object-src': ["'none'"],
    'form-action': ["'none'"],
  });
  for (const [k, v] of Object.entries(csp)) {
    if (venue[k]) assert.ok(v.every((src) => venue[k].includes(src)), `${k} is no wider than crm.html's`);
  }
  assert.ok(!csp['connect-src'].some((s) => /nominatim|workers\.dev/.test(s)), 'no map service, no changelog worker');
  assert.ok(!csp['img-src'].includes('https:'));
});

test('rule 5: only the Google sign-in script and js/clients/app.js run on the page', () => {
  const html = read('clients.html');
  const scripts = htmlNodes(html, (n) => n.tagName === 'script').map((n) => ({ src: attr(n, 'src'), type: attr(n, 'type') || '', inline: (n.childNodes || []).map((c) => c.value || '').join('').trim() }));
  assert.deepEqual(scripts, [
    { src: 'https://accounts.google.com/gsi/client', type: '', inline: '' },
    { src: 'js/clients/app.js', type: 'module', inline: '' },
  ]);
  assert.doesNotMatch(html, /js\/components\.js|js\/main\.js|header-placeholder|footer-placeholder/);
  const robots = htmlNodes(html, (n) => n.tagName === 'meta' && attr(n, 'name') === 'robots');
  assert.equal(robots.length, 1);
  assert.equal(attr(robots[0], 'content'), 'noindex');
  assert.doesNotMatch(read('sitemap.xml'), /clients/);
  // The link back to the venue page, a plain link with no data.
  assert.ok(htmlNodes(html, (n) => n.tagName === 'a' && attr(n, 'href') === 'crm.html').length >= 1);
  assert.ok(htmlNodes(read('crm.html'), (n) => n.tagName === 'a' && attr(n, 'href') === 'clients.html').length === 1);
});

test('the Venues / Clients switch is the same control, in the same place, on both pages', () => {
  const switchOf = (rel) => {
    const [hero] = htmlNodes(read(rel), (n) => (attr(n, 'class') || '').split(' ').includes('crm-hero'));
    const first = (n) => n.childNodes.find((c) => c.tagName);
    const nav = first(first(hero));
    assert.equal(attr(nav, 'class'), 'crm-modes', `${rel}: first thing in the hero`);
    return nav.childNodes.filter((c) => c.tagName === 'a').map((a) => [attr(a, 'href'), attr(a, 'aria-current') || '']);
  };
  assert.deepEqual(switchOf('crm.html'), [['crm.html', 'page'], ['clients.html', '']]);
  assert.deepEqual(switchOf('clients.html'), [['crm.html', ''], ['clients.html', 'page']]);
});

// ── Rule 6: no client data in a URL ───────────────────────────────
test('rule 6: the clients code never writes to the URL, and the page links carry no query or hash', () => {
  for (const rel of CLIENT_RUNTIME) {
    const hits = nodes(rel, (n) => (n.type === 'MemberExpression' && ['hash', 'search', 'pushState', 'replaceState', 'assign', 'replace'].includes(propName(n)) && n.object.type === 'Identifier' && ['location', 'history', 'window'].includes(n.object.name))
      || (n.type === 'Identifier' && n.name === 'URLSearchParams')
      || (n.type === 'MemberExpression' && n.object.type === 'Identifier' && n.object.name === 'location'));
    assert.deepEqual(hits.map(({ node }) => propName(node) || node.name), [], rel);
  }
  for (const a of htmlNodes(read('clients.html'), (n) => ['a', 'link'].includes(n.tagName) && attr(n, 'href'))) {
    const href = attr(a, 'href');
    if (/^https:/.test(href)) continue; // stylesheets on the font CDNs
    assert.doesNotMatch(href, /[?#]/, href);
  }
});

// ── Rule 7: rendering ─────────────────────────────────────────────
test('rule 7: no HTML-string sinks anywhere in js/clients', () => {
  const sinks = new Set(['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'write', 'writeln', 'createContextualFragment', 'srcdoc', 'DOMParser', 'parseFromString']);
  for (const rel of CLIENT_RUNTIME) {
    const hits = nodes(rel, (n) => (n.type === 'MemberExpression' && sinks.has(propName(n))) || (n.type === 'Identifier' && sinks.has(n.name)));
    assert.deepEqual(hits.map(({ node }) => propName(node) || node.name), [], rel);
    assert.doesNotMatch(read(rel), /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, rel);
  }
});

test('rule 7: tel: and mailto: links come only from telHref and mailtoHref', () => {
  const owners = { 'tel:': 'telHref', 'mailto:': 'mailtoHref' };
  for (const rel of CLIENT_RUNTIME) {
    for (const { node } of nodes(rel, (n) => n.type === 'FunctionDeclaration')) {
      const inside = new Set();
      walk(node.body, (n) => { if (n.type === 'Literal' && typeof n.value === 'string') inside.add(n.value); });
      for (const [scheme, owner] of Object.entries(owners)) {
        if ([...inside].some((s) => s.toLowerCase().startsWith(scheme))) assert.equal(`${rel}:${node.id.name}`, `js/clients/store.js:${owner}`);
      }
    }
    const loose = stringsIn(rel).filter((s) => /^(tel|mailto|javascript|data|https?):/i.test(s));
    assert.deepEqual(loose, rel === 'js/clients/store.js' ? ['tel:', 'mailto:'] : [], rel);
  }
  // Every href the renderer sets is a direct telHref(...) / mailtoHref(...) call.
  const linkCall = (n) => n?.type === 'CallExpression' && ['telHref', 'mailtoHref'].includes(n.callee.name);
  const setHref = nodes('js/clients/render.js', (n) => n.type === 'CallExpression' && propName(n.callee) === 'setAttribute' && n.arguments[0]?.value === 'href');
  assert.ok(setHref.length >= 2);
  for (const { node } of setHref) {
    const v = node.arguments[1];
    assert.ok(linkCall(v) || (v.type === 'ConditionalExpression' && linkCall(v.consequent) && linkCall(v.alternate)), 'href from telHref/mailtoHref only');
  }
  // The one other href: the JSON download, a blob: URL from URL.createObjectURL.
  for (const rel of CLIENT_RUNTIME) {
    for (const { node } of nodes(rel, (n) => n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && propName(n.left) === 'href')) {
      assert.equal(rel, 'js/clients/app.js');
      const decl = nodes(rel, (n) => n.type === 'VariableDeclarator' && n.id.name === node.right.name)[0].node;
      assert.equal(propName(decl.init.callee), 'createObjectURL');
    }
  }
});

// ── Rule 8: the demo set ──────────────────────────────────────────
const DEMO_NAMES = ['Bruce Wayne', 'Leslie Knope', 'Ron Swanson', 'Ellen Ripley', 'Samwise Gamgee', 'Hank Hill', 'Marge Simpson', 'Shrek', 'Vegeta', 'Dana Scully'];

test('rule 8: the demo is the ten fictional characters, 555-01xx phones and @example.com emails', () => {
  const demo = demoEnvelope(new Date(2026, 11, 10, 12));
  assert.equal(demo.kind, 'clients');
  assert.deepEqual(demo.clients.map((c) => c.name).sort(), DEMO_NAMES.slice().sort());
  for (const c of demo.clients) {
    assert.match(c.phone, /^\(770\) 555-01\d\d$/, c.name);
    assert.match(c.email, /^[a-z.]+@example\.com$/, c.name);
    const text = [c.notes, c.where, ...c.attempts.map((a) => a.note)].join(' ');
    assert.doesNotMatch(text, /\d{3}[-. )]\d{3,4}|@(?!example\.com)/, `${c.name}: no other phone or email hides in the text`);
    assert.doesNotMatch(text, /pain|injur|surgery|pregnan|medicat|diagnos|sciatica|arthritis|migraine|chronic/i, `${c.name}: no health details`);
  }
  // A spread of states: one booked, one do-not-contact, one follow-up due, one
  // never seen, several long gone.
  const day = '2026-12-10';
  const count = (pred) => demo.clients.filter(pred).length;
  assert.equal(count((c) => isBooked(c)), 1);
  assert.equal(count((c) => c.doNotContact), 1);
  assert.equal(count((c) => isFollowUpDue(c, day)), 1);
  assert.equal(count((c) => !c.lastSeen), 1);
  assert.ok(count((c) => monthsSince(c.lastSeen, day) >= 6) >= 4);
});

test('rule 8: no person\'s name appears anywhere else in the feature', () => {
  const others = [...CLIENT_RUNTIME.filter((f) => f !== 'js/clients/demo-data.js'), 'clients.html', 'css/clients.css', 'js/crm/drive.js', 'js/crm/sync.js', 'sw.js'];
  for (const rel of others) {
    const text = read(rel);
    for (const name of DEMO_NAMES) assert.ok(!text.includes(name), `${rel} mentions ${name}`);
  }
});

// ── Rule 9: the service worker ────────────────────────────────────
test('rule 9: sw.js precaches the page, its stylesheet and every clients module, and caches no data', () => {
  const sw = read('sw.js');
  const { VERSION, PRECACHE_URLS } = vm.runInNewContext(sw + '\n;({ VERSION, PRECACHE_URLS })', { self: { addEventListener() {} } });
  assert.match(VERSION, /^lot-v\d+\.\d+\.\d+$/);
  assert.notEqual(VERSION, 'lot-v2.0.3', 'the version was bumped when the clients list shipped');
  for (const file of ['clients.html', 'css/clients.css', ...CLIENT_RUNTIME]) assert.ok(PRECACHE_URLS.includes(file), `${file} must be precached`);
  for (const file of importGraph('js/clients/app.js')) assert.ok(PRECACHE_URLS.includes(file), `${file} (imported by the clients page) must be precached`);
  assert.ok(!PRECACHE_URLS.some((u) => isTest(u)), 'tests are never precached');
  assert.doesNotMatch(sw, /localStorage|sessionStorage|indexedDB|leadOTron/, 'the worker never touches stored data');
});
