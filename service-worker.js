/* GEMEL INVEST CRM — Service Worker
   GI-PERF 2026-07-31 (שלב א'.7)

   קודם: SW ריק ללא fetch handler. כל טעינה הורידה מחדש מהרשת את app.js (4MB),
   app.css (1.4MB) והתמונות. עכשיו הנכסים הסטטיים מוגשים מהדיסק.

   כללי ברזל:
   1. אך ורק same-origin GET. קריאות ל-Supabase הן cross-origin ולעולם לא נוגעים
      בהן — נתוני לקוחות חייבים להגיע טריים מהשרת, תמיד.
   2. ניווט (HTML) הוא network-first. אחרת משתמש נתקע על index.html ישן ולא
      מקבל גרסאות חדשות לעולם.
   3. נכסים עם ‎?v=‎ הם cache-first — כתובת ה-URL משתנה בכל דיפלוי, אז אין סכנת
      התיישנות.
   4. כל השאר: stale-while-revalidate — מגיש מיד מהמטמון, מרענן ברקע.

   לאיפוס ידני: כפתור "החל עדכון" במערכת כבר מוחק את כל המטמונים ומבטל רישום SW.
*/

const CACHE_VERSION = "gi-v12-20261007-lead-dup-v1-cust-sign-v12-kpi-co-v1-cf-ui-v1-prior-decl-v1-np-buy-v1-tier2-rls-v1-session-email-v1-restore-login-v1-rls-save-v1-har-manual-v1-health-man-v1-np-plan-v1-prow-rtl-v1-sum-tot-v1-multi-ins-v1-grand-stick-v1-sum-chrome-v1-grand-crm-v1-floor-pop-v3-ops-fill-v1-mirror-rep-v1-switch-keep-v2-cf-row-v1-read-v1-daily-pol-v1-cf-slim-v1-logout-fast-v1-cf-head-v1-cover-gap-v1-cf-pill-v1-mc-prem-v1-mc-cover-dup-v1-sign-link-v1-disc-txt-v1-health-save-v1-health-open-v1-health-open-v2-health-keep-v1-premia-each-v1-cf-head-lock-v1-mc-surg-il-v1-mc-prem-beside-v1-phx-risk-buy-v1-login-mfa-v1-net-stable-v1-lead-prem-v1-clal-risk-age-v1-migdal-risk-age-v1-sim-age-open-v1-branch-split-v1-pdf-logo-v1-mc-offer-disc-v1-mc-plan-v1-mc-tour-v1-mc-cancel-v1-mc-tour-style-v1-mc-ready-v1-mc-book-v1-mc-plan2-v1-mc-reasons-all-v1-mc-last-clean-v1-onyx-logo-v1-icon-lg-v1-onyx-login-crm-v1-splash-ready-v1-onyx-mark-v1-onyx-center-v1-mc-search-all-v1-ops-book-v1-half-year-v1-phx-prod-v1-phx-open-v1-menora-prod-v1-prod-paint-v1-prod-card-v1-elem-search-v1-doc-sharp-v2-meta-secret-v1-pin-session-v1-pin-server-v1-archive-pin-v1-mfa-session-v1-no-derive-v1-mfa-patch-v1-prod-archive-v1-sched-row-v1-ayalon-prod-v1-lead-card-v3-harel-prod-v1-harel-save-v1-prod-wait-v1-ver-pop-v2-elem-pool-v1-lead-recv-v1-prop-name-v1-lead-session-v1-cf-ins-rtl-v1-svc-cube-v1-users-direct-v1-ops-style-v1-side-logo-blue-v1-btn-tone-v1-prop-save-honest-v1-set-save-v1-ver-save-v1-elem-mirror-all-v1-route-audit-v1-ver-poll-v1-ver-poll-only-v1-ver-chan-v1-elem-mirror-peer-v1-elem-sys-logo-v1-live-timer-vis-v1-set-save-only-v1-set-save-back-v1-branch-own-v1-branch-list-v1-meta-fn-v1-quote-desk-v1-mosaic-wake-v1-lead-meter-v2-prod-facts-v1-prod-offer-v1-prod-row-v1-card-gender-v1-ben-cover-v1-ben-amt-v1-payer-acc-v1-prod-space-v1-cf-polish-v1-pre-move-v1-top-search-fast-v1-cust-fit-v1-smoke-family-v1-closed-keep-v1-meetings-v20-lead-read-v1-report-open-v13-no-cvv-v1-lead-desc-v1-dash-bundle-v1-mc-find-v1-prop-net-v1-sales-day-v1-login-same-v1-chat-party-v3-meet-assign-v1-seed-keep-v1-release-stamp-v2-cust-sess-v1-sales-screen-rpc-v1-apex-legacy-v1";const RUNTIME_CACHE = `gi-runtime-${CACHE_VERSION}`;
// סיומות שמותר להגיש מהמטמון.
// GI-LEADNOTIFY 2026-08-02: נוספו סיומות אודיו. קודם קבצי ההתראה
// (lead-chime / lead-new-announcement / chat-message-chime) ירדו מחדש מהרשת
// בכל טעינת עמוד, ואם הרשת הייתה איטית ברגע שהליד נכנס — הצלצול התעכב או נכשל.
const STATIC_EXT = /\.(?:css|js|png|jpg|jpeg|gif|webp|svg|ico|woff2?|ttf|eot|pdf|mp3|m4a|aac|wav|ogg|oga|weba|wasm)$/i;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // מוחק מטמונים של גרסאות קודמות.
    try {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k !== RUNTIME_CACHE).map((k) => caches.delete(k))
      );
    } catch (_e) {}
    try {
      const cache = await caches.open(RUNTIME_CACHE);
      const reqs = await cache.keys();
      await Promise.all(reqs.filter((req) => {
        const path = new URL(req.url).pathname;
        return /\/(?:app\.js|gi-cancel-forms\.js|gi-sign\.js|gi-sign\.css|index\.html)$/.test(path);
      }).map((req) => cache.delete(req)));
    } catch (_e) {}
    await self.clients.claim();
  })());
});

/** האם מותר לשמור את התגובה במטמון. */
function isCacheableResponse(res) {
  // opaque (type "opaque") = cross-origin ללא CORS — לא ניתן לאמת, לא שומרים.
  return !!res && res.status === 200 && res.type === "basic";
}

/** הדומיין החדש מגיש את המערכת מהשורש. אפליקציה ישנה נפתחת אל /gemel-invest/. */
function apexHost(hostname) {
  return hostname === "onyxcrm.co.il" || hostname === "www.onyxcrm.co.il";
}

function legacyApexUrl(url) {
  if (!apexHost(url.hostname)) return "";
  if (url.pathname !== "/gemel-invest" && url.pathname.indexOf("/gemel-invest/") !== 0) return "";
  var next = new URL(url.href);
  var rest = url.pathname.replace(/^\/gemel-invest/, "") || "/";
  next.pathname = rest.charAt(0) === "/" ? rest : "/" + rest;
  return next.toString();
}

function isRedirectResponse(res) {
  return !!res && (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400));
}

/** ניווט: קודם רשת, ואם אין — מטמון. שומר על עדכניות ומאפשר עבודה במצב לא מקוון.
    הפניה לדומיין אחר מוחזרת לדפדפן. אם ה-SW עוקב אחריה בעצמו, החלון נשאר לבן. */
async function handleNavigate(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  const moved = legacyApexUrl(new URL(request.url));
  if (moved) return Response.redirect(moved, 302);
  try {
    let fresh;
    try {
      // cache:"reload" מכריח פנייה לשרת ומדלג על מטמון ה-HTTP של הדפדפן.
      // redirect:"manual" משאיר הפניה חיצונית לדפדפן, בלי לבלוע אותה.
      fresh = await fetch(new Request(request.url, {
        cache: "reload",
        credentials: "same-origin",
        redirect: "manual"
      }));
    } catch (_reloadErr) {
      fresh = await fetch(request);
    }
    if (isRedirectResponse(fresh)) return fresh;
    if (isCacheableResponse(fresh)) {
      cache.put(request, fresh.clone()).catch(() => {});
    }
    return fresh;
  } catch (_e) {
    const cached = await cache.match(request);
    if (cached) return cached;
    var plasmaNav = false;
    try {
      var navPath = new URL(request.url).pathname;
      plasmaNav = /\/plasma\.html$/.test(navPath) || /\/model\.html$/.test(navPath);
    } catch (_path) {}
    if (plasmaNav) throw _e;
    const shell = await cache.match("./index.html");
    if (shell) return shell;
    throw _e;
  }
}

/** נכס מגורסן (‎?v=‎): במטמון רק אחרי משיכה טרייה מהשרת.
   cache:reload מדלג על מטמון HTTP של הדפדפן, אחרת gi-wizard.js/?v=חדש
   יכול לקבל גוף ישן כי השרת מתעלם מ-query. */
async function handleVersioned(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  let fresh;
  try {
    fresh = await fetch(new Request(request.url, {
      cache: "reload",
      credentials: "same-origin",
      redirect: "follow"
    }));
  } catch (_reloadErr) {
    fresh = await fetch(request);
  }
  if (isCacheableResponse(fresh)) {
    cache.put(request, fresh.clone()).catch(() => {});
  }
  return fresh;
}

/** gi-wizard.js תמיד מהרשת — לא מחזירים עותק ישן מה-SW. */
async function handleWizardChunk(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  try {
    let fresh;
    try {
      fresh = await fetch(new Request(request.url, {
        cache: "reload",
        credentials: "same-origin",
        redirect: "follow"
      }));
    } catch (_reloadErr) {
      fresh = await fetch(request);
    }
    if (isCacheableResponse(fresh)) {
      cache.put(request, fresh.clone()).catch(() => {});
    }
    if (fresh) return fresh;
  } catch (_e) {}
  const cached = await cache.match(request);
  if (cached) return cached;
  throw new Error("offline and wizard chunk not cached");
}

/** נכס רגיל: מגיש מיד מהמטמון ומרענן ברקע. */
async function handleStale(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  const cached = await cache.match(request);

  const network = fetch(request)
    .then((res) => {
      if (isCacheableResponse(res)) {
        cache.put(request, res.clone()).catch(() => {});
      }
      return res;
    })
    .catch(() => null);

  if (cached) return cached;

  const fresh = await network;
  if (fresh) return fresh;
  throw new Error("offline and not cached: " + request.url);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;

  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch (_e) {
    return;
  }

  // רק same-origin. חוסם Supabase, CDN ופונטים של גוגל.
  if (url.origin !== self.location.origin) return;

  // http/https בלבד — מסנן chrome-extension וכדומה.
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  // ה-SW עצמו לעולם לא מהמטמון.
  if (url.pathname.endsWith("/service-worker.js")) return;

  // נתיב ישן בדומיין החדש: דף נפתח מהשורש, וקובץ נטען מהשורש.
  var legacyAsset = legacyApexUrl(url);
  if (legacyAsset) {
    if (request.mode === "navigate") {
      event.respondWith(Response.redirect(legacyAsset, 302));
    } else {
      event.respondWith(fetch(legacyAsset));
    }
    return;
  }

  // לינק חתימה /s/TOKEN עובר ל-s.html?t= כדי שהסקריפטים ייטענו מתיקיית הדף.
  if (request.mode === "navigate" && /\/s\/([A-Za-z0-9]{6,16})\/?$/.test(url.pathname)) {
    const token = url.pathname.match(/\/s\/([A-Za-z0-9]{6,16})\/?$/)[1];
    const signUrl = new URL("s.html", url.origin + url.pathname.replace(/\/s\/[^/]+\/?$/, "/"));
    signUrl.searchParams.set("t", token);
    event.respondWith(Response.redirect(signUrl.toString(), 302));
    return;
  }

  // בקשת ניווט — מסמך HTML.
  if (request.mode === "navigate") {
    event.respondWith(handleNavigate(request));
    return;
  }

  // עקיפת מטמון מכוונת (כפתור "החל עדכון" מוסיף ‎?nocache=‎).
  // בקשת reload מהדף עצמו חייבת להגיע לרשת ולרענן את מטמון ה-HTTP.
  // בלי זה לחיצה על עדכן יכולה לקרוא שוב את app.js הישן.
  if (url.searchParams.has("nocache")) return;
  if (request.cache === "reload" || request.cache === "no-store") return;

  if (url.pathname.endsWith("/gi-wizard.js") || url.pathname.endsWith("/gi-production-import.js") || url.pathname.endsWith("/gi-meetings.js") || url.pathname.endsWith("/gi-meetings.css")) {
    event.respondWith(handleWizardChunk(request));
    return;
  }

  if (!STATIC_EXT.test(url.pathname)) return;

  if (url.searchParams.has("v")) {
    event.respondWith(handleVersioned(request));
    return;
  }

  event.respondWith(handleStale(request));
});
