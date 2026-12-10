/*
 * Lead-o-Tron v2 — Service Worker
 * ================================
 * This file is the reason the CRM works with no signal in a card-shop
 * basement or a farmers-market field. A service worker is a little script
 * the browser keeps running in the background, between you and the network.
 * It can answer "give me crm.html" out of a local cache instead of waiting
 * on bars you don't have.
 *
 * No Workbox, no build step, no framework. Just the raw Cache + Fetch APIs
 * so you can read every line and fork it. Steal this site.
 *
 * Mental model of the three lifecycle events below:
 *   install  -> grab a copy of every file the app shell needs ("precache")
 *   activate -> throw away caches from older versions, take control of tabs
 *   fetch    -> decide, per request, whether to answer from cache or network
 */

// Asset updates normally land on their own: same-origin JS/CSS use
// stale-while-revalidate below, so a changed file is refreshed on the load after
// it ships (users are at most one load behind), and navigations are network-first
// so crm.html is never stale online. Bump this VERSION to FORCE an immediate full
// purge of the old cache on activate (e.g. for a breaking app-shell change).
const VERSION = 'lot-v2.0.4';
const CACHE_NAME = VERSION; // one cache per version keeps cleanup trivial.

// The app shell: everything the CRM needs to boot offline. Every one of these
// is essential — install is atomic (see below), so either the whole shell
// caches or none of it does. The js/crm/* list must match app.js's static
// import graph, or a cold offline first-load will fail to resolve a module.
const PRECACHE_URLS = [
  'crm.html',
  'css/main.css',
  'css/crm.css',
  'manifest.webmanifest',
  'js/components.js',
  'js/main.js',
  'js/vendor/anime.esm.min.js',
  'components/header.html',
  'components/footer.html',
  'images/favicon-32.png',
  'images/logo.png',
  // The CRM engine, plain ES modules. Keep in sync with the imports in app.js.
  'js/crm/app.js',
  'js/crm/store.js',
  'js/crm/sync.js',
  'js/crm/auth.js',
  'js/crm/drive.js',
  'js/crm/render.js',
  'js/crm/motion.js',
  'js/crm/route.js',
  'js/crm/route-finder.js',
  'js/crm/geocoding.js',
  'js/crm/demo-data.js',
  'js/crm/constants.js',
  'js/crm/utils.js',
  'js/crm/data-normalizer.js',
  'js/crm/email-lead-parser.js',
  // The clients list (clients.html), a separate page that shares this worker.
  // Files only: the worker caches code, never anyone's data. Keep in sync with
  // the imports in js/clients/app.js (it also uses auth, drive, sync and utils
  // from js/crm/, all listed above).
  'clients.html',
  'css/clients.css',
  'js/clients/app.js',
  'js/clients/store.js',
  'js/clients/render.js',
  'js/clients/csv.js',
  'js/clients/dates.js',
  'js/clients/demo-data.js',
];

// --- INSTALL: precache the app shell, atomically -----------------------------
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cacheExisted = (await caches.keys()).includes(CACHE_NAME);
    const cache = await caches.open(CACHE_NAME);
    try {
      // cache.addAll() is atomic: every URL must fetch successfully or
      // nothing is committed to this cache. That's exactly what we want for
      // an app-shell install — a half-cached CRM (missing a module the JS
      // import graph needs) is worse than no offline support at all, so we
      // let one missing/renamed file fail the whole install rather than
      // silently limping onward.
      await cache.addAll(PRECACHE_URLS);
    } catch (err) {
      // Remove only a newly-created empty cache. An atomic addAll failure
      // leaves existing entries untouched, including a same-version retry.
      if (!cacheExisted) await caches.delete(CACHE_NAME);
      // Re-throw so this event.waitUntil promise rejects: the browser treats
      // that as install failure, meaning we never reach skipWaiting() below
      // and this worker never gets to activate (so it can never purge the
      // previous healthy cache either).
      throw err;
    }
    // Only now that every essential file is safely cached do we skip the
    // "waiting" phase. skipWaiting() means this freshly installed worker
    // doesn't sit behind the old one — it activates as soon as it's ready,
    // instead of waiting for every old tab to close first.
    await self.skipWaiting();
  })());
});

// --- ACTIVATE: clean up old versions ---------------------------------------
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Delete every cache that isn't the current version. We match on the
    // 'lot-v' prefix so we only ever clean up our own caches, never some
    // other tool's that might share this origin.
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith('lot-v') && key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    );
    // Take control of any already-open tabs right now, instead of waiting for
    // them to be closed and reopened. This only changes who answers requests
    // those tabs make from this point forward (fetch/navigate) — it does NOT
    // reload the tab or hot-swap any JS already sitting in memory. A page
    // that was open before this activated keeps running its already-loaded
    // code until the user actually navigates or refreshes.
    await self.clients.claim();
  })());
});

// --- FETCH: decide how to answer each request ------------------------------
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Only ever touch GET. POST/PUT to Drive etc. must hit the network raw.
  if (request.method !== 'GET') return;

  // HANDS OFF cross-origin. Google sign-in, the Drive/Sheets APIs, and the
  // Nominatim geocoder all do their own auth, CORS, and caching — if we
  // intercept them we'll break OAuth redirects and CORS preflights. By simply
  // returning (not calling respondWith), the browser handles these normally.
  // This guard also covers accounts.google.com and *.googleapis.com because
  // they are, by definition, a different origin than peoples-elbow.com.
  if (url.origin !== self.location.origin) return;

  // From here down everything is same-origin.

  // Navigations (the user opening/refreshing the app) get network-first so an
  // online user always sees the latest crm.html, but we fall back to the
  // cached copy the instant the network fails — that's the "opens with no
  // signal" promise.
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
    return;
  }

  // Everything else same-origin (CSS, JS modules, images): cache-first with a
  // background revalidate ("stale-while-revalidate"). The page paints instantly
  // from cache; meanwhile we quietly fetch a fresh copy for next time.
  //
  // That background fetch+put isn't covered by respondWith (which may already
  // have resolved with the cached copy before the network even answers), so
  // it needs its own lifetime. We register it with event.waitUntil() right
  // here, synchronously, in the same turn the fetch event fires — not later,
  // after some `await caches.open(...)` — so the browser can't decide the
  // event is "done" and tear the worker down mid-revalidate.
  event.respondWith(staleWhileRevalidate(request, event));
});

// Network-first: try the network, fall back to cache, then to a cached
// crm.html as a last resort so a cold offline launch still shows the app.
async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const fresh = await fetch(request);
    // Only stash real, healthy 200 responses. A transient 5xx, or a live
    // 401/403 from an auth check, must never overwrite the last known-good
    // cached copy — otherwise a later offline load would resurrect the
    // failure instead of the working app. This request's own live response
    // is still returned below either way; we're only guarding what we cache.
    if (fresh && fresh.ok) {
      // Awaited here (not fire-and-forget) so this write's promise is owned
      // by the respondWith chain the caller hands to event.respondWith(),
      // which keeps it alive for the life of the fetch event.
      try {
        await cache.put(request, fresh.clone());
      } catch (err) {
        // Cache write failed (quota, etc). That must not turn into an
        // unhandled rejection, and must not discard an otherwise-good
        // network response — the user still gets `fresh` below.
        console.warn('[sw] cache.put failed for navigation (quota?):', err);
      }
    }
    return fresh;
  } catch (err) {
    // Actual network failure (offline, DNS, etc) — not a live HTTP error
    // status, which resolves fetch() normally and is handled above.
    const cached = await cache.match(request);
    if (cached) return cached;
    // This worker is root-scoped (it governs the whole site), so only fall back
    // to the CRM shell for the CRM itself — never serve crm.html in place of the
    // homepage or another page when offline. Other pages get the browser's own
    // offline page (Response.error()). The query-param case for crm.html (which
    // we didn't cache verbatim) still lands on the bare precached shell.
    const path = new URL(request.url).pathname;
    if (path === '/crm.html' || path.endsWith('/crm.html')) {
      return (await cache.match('crm.html')) || Response.error();
    }
    return Response.error();
  }
}

// Stale-while-revalidate: answer from cache immediately if we have it, and
// kick off a network refresh in the background regardless. If we have no
// cached copy, we await the network instead.
async function staleWhileRevalidate(request, event) {
  // Kick off (and register) the background revalidation FIRST, before any
  // `await`, so event.waitUntil() is called synchronously within this fetch
  // event's turn — required for the browser to keep the worker alive for it,
  // and required so this promise (fetch + cache.put) is never detached.
  const networkFetch = fetch(request)
    .then(async (response) => {
      // Only cache real, complete, healthy responses. Opaque/error responses
      // get skipped so we never poison the cache with a broken file.
      if (response && response.ok) {
        try {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
        } catch (err) {
          // Quota or other cache failure: don't let it become an unhandled
          // rejection, and don't discard the otherwise-valid network
          // response we're about to hand back below.
          console.warn('[sw] cache.put failed for asset (quota?):', err);
        }
      }
      return response;
    })
    .catch(() => undefined); // offline/network failure: swallow so cached copy can win.

  event.waitUntil(networkFetch);

  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);

  // Cached copy first (fast), otherwise wait on the network.
  return cached || (await networkFetch) || Response.error();
}
