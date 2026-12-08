// Работа без интернета (service worker).
// При первом запуске с интернетом сохраняет в память телефона всё приложение и все истории с картинками.
// Дальше:
//   код и тексты (html, js, css, json, txt) – сначала из сети (свежая версия), без сети – из памяти;
//   картинки, звуки, видео – тоже сначала из сети (чтобы новые картинки было видно сразу), без сети – из памяти.
// Приложение при каждом запуске просит «sync»: докачать картинки новых историй, которых ещё нет в памяти.

const CACHE = 'perepiski-v2'; // v2 (23.11.2026): старая память со старыми картинками стирается при обновлении
const NET_TIMEOUT = 3000; // картинки: если сеть тянет дольше 3 секунд – показываем из памяти, а сеть обновит память в фоне
// Тексты историй и код (story.txt, js, css, json, html) при интернете ждём дольше: иначе на медленной сети
// телефон показывал старую версию серии (без новых переходов) и старый прогресс (24.11.2026)
// 08.12.2026: 15 секунд на каждый файл при «еле живом» интернете давали минуты белого экрана на iPhone –
// теперь ждём 6 секунд, а если сеть не успела – следующие 30 секунд тексты сразу из памяти (сеть обновит их в фоне).
const TEXT_TIMEOUT = 6000;
let textSlowUntil = 0;
// Если сеть только что не ответила (нет интернета или он еле живой) – следующие 30 секунд сразу берём из памяти,
// чтобы приложение открывалось мгновенно, а не ждало сеть на каждом файле. Сеть при этом всё равно пробуем в фоне.
let netBadUntil = 0;
// Сеть ответила ошибкой (нет связи вообще) – тогда и тексты 30 секунд сразу берём из памяти. Медленная сеть сюда не считается.
let netErrorUntil = 0;
const netLooksBad = () => (self.navigator && self.navigator.onLine === false) || Date.now() < netBadUntil;

const SHELL = [
  './', 'index.html', 'manifest.json', 'css/app.css',
  'js/app.js', 'js/chat.js', 'js/engine.js', 'js/fx.js', 'js/i18n.js', 'js/images.js', 'js/intro.js', 'js/library.js', 'js/notes.js',
  'js/parser.js', 'js/settings.js', 'js/sounds.js', 'js/storage.js', 'js/themes.js', 'js/ui.js', 'js/updates.js',
  'lang/ru.js', 'vendor/powerglitch/powerglitch.esm.js',
  'fonts/playfair-cyrillic.woff2', 'fonts/playfair-latin.woff2', 'fonts/oswald-cyrillic.woff2', 'fonts/oswald-latin.woff2',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'sounds/notify.mp3', 'sounds/send.mp3', 'sounds/push.mp3', 'sounds/typing.mp3', 'sounds/reaction.mp3', 'sounds/vibration.mp3', 'sounds/heart.mp3',
  'sounds/knock.mp3', 'sounds/creak.mp3', 'sounds/steps.mp3', 'sounds/static.mp3', 'sounds/drone.mp3', 'sounds/hit.mp3', 'sounds/final.mp3', 'sounds/bell.mp3',
  'sounds/steps-quiet.mp3', 'sounds/steps-street.mp3', 'sounds/steps-slow.mp3', 'sounds/heart-fast.mp3', 'sounds/heart-slow.mp3', 'sounds/knock-window.mp3', 'sounds/knock-slow.mp3', 'sounds/creak-floor.mp3', 'sounds/creak-window.mp3', 'sounds/creak-branches.mp3', 'sounds/crash.mp3', 'sounds/horn.mp3', 'sounds/camera.mp3', 'sounds/laugh.mp3', 'sounds/whisper.mp3', 'sounds/bus.mp3', 'sounds/wind.mp3', 'sounds/switch.mp3', 'sounds/scrape.mp3', 'sounds/knock-two.mp3', 'sounds/knock-two-slow.mp3', 'sounds/dishes.mp3', 'sounds/chain.mp3', 'sounds/steps-stairs.mp3', 'sounds/key.mp3', 'sounds/match.mp3', 'sounds/pour.mp3',
  'sounds-phone/heart.mp3', 'sounds-phone/heart-fast.mp3', 'sounds-phone/heart-slow.mp3', 'sounds-phone/knock.mp3', 'sounds-phone/knock-slow.mp3', 'sounds-phone/knock-two.mp3', 'sounds-phone/knock-two-slow.mp3', 'sounds-phone/knock-window.mp3', 'sounds-phone/steps.mp3', 'sounds-phone/steps-quiet.mp3', 'sounds-phone/steps-slow.mp3', 'sounds-phone/drone.mp3', 'sounds-phone/bus.mp3', 'sounds-phone/vibration.mp3', 'sounds-phone/whisper.mp3',
  // свой набор звуков «Платы в новогоднюю ночь» – чтобы и он работал без интернета (08.12.2026)
  'sounds-plata/blizzard.mp3', 'sounds-plata/burning-paper.mp3', 'sounds-plata/clock.mp3', 'sounds-plata/cold-drone.mp3', 'sounds-plata/dog-growl.mp3', 'sounds-plata/doorbell.mp3', 'sounds-plata/final.mp3', 'sounds-plata/fireworks.mp3', 'sounds-plata/frozen-door.mp3', 'sounds-plata/heart.mp3', 'sounds-plata/hit.mp3', 'sounds-plata/ice.mp3', 'sounds-plata/kids-laugh.mp3', 'sounds-plata/knock-glass.mp3', 'sounds-plata/music-box.mp3', 'sounds-plata/sleigh-bells.mp3', 'sounds-plata/snow-steps.mp3', 'sounds-plata/static.mp3', 'sounds-plata/whisper.mp3', 'sounds-plata/phone/cold-drone.mp3', 'sounds-plata/phone/frozen-door.mp3', 'sounds-plata/phone/heart.mp3', 'sounds-plata/phone/hit.mp3', 'sounds-plata/phone/knock-glass.mp3', 'sounds-plata/phone/snow-steps.mp3',
];

const isText = (url) => url.pathname.endsWith('/') || /\.(html|js|mjs|css|json|txt)$/i.test(url.pathname);

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // по одному файлу, чтобы полоска загрузки в приложении показывала «N из M»
    let done = 0;
    report('shell', 0, SHELL.length);
    for (const u of SHELL) {
      const r = await fetch(new Request(u, { cache: 'reload' }));
      if (!r.ok) throw new Error('Не скачался ' + u);
      await cache.put(u, r);
      report('shell', ++done, SHELL.length);
    }
    try { await syncStories([]); } catch (err) { report('done', 0, 0, true); }
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'sync') e.waitUntil(syncStories(e.data.skip || []).catch(() => {}));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  // Видео перематывается кусками (Range): такие запросы – в сеть, без сети – целиком из памяти
  if (req.headers.has('range')) {
    e.respondWith(fetch(req).catch(() => fromCache(req)));
    return;
  }
  // Картинки, звуки, шрифты – сразу из памяти, а сеть тихо обновляет память в фоне (Виталик 08.12.2026: «фото долго грузятся»:
  // раньше каждое фото сначала ждало сеть до 3 секунд). Тексты и страницы – как раньше, сначала из сети.
  if (req.mode !== 'navigate' && !isText(url)) { e.respondWith(cacheFirst(e, req)); return; }
  // тексты – сначала из сети (если она есть и отвечает быстро), без сети – из памяти
  e.respondWith(networkFirst(e, req));
});

// Страница приложения – корень сайта или index.html. Другие страницы (например zvuk.html) хранятся под своим адресом,
// иначе они записались бы в память на место самого приложения и без интернета открывались бы вместо него (06.12.2026)
function isAppPage(req) {
  if (req.mode !== 'navigate') return false;
  const p = new URL(req.url).pathname, base = new URL(self.registration.scope).pathname;
  return p === base || p === base + 'index.html';
}

async function fromCache(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreSearch: true, ignoreVary: true });
  if (hit) return hit;
  if (req.mode === 'navigate') {
    const page = await cache.match(new URL('index.html', self.registration.scope).href, { ignoreVary: true });
    if (page) return page;
  }
  return Response.error();
}

// Сначала сеть (с проверкой свежести, чтобы не ждать 10 минут кэша GitHub), без сети – память
function networkFirst(e, req) {
  const cacheKey = isAppPage(req) ? new URL('index.html', self.registration.scope).href : req.url;
  const net = fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(async (res) => {
    netBadUntil = 0;
    netErrorUntil = 0;
    textSlowUntil = 0;
    if (res.ok) {
      const cache = await caches.open(CACHE);
      await cache.put(cacheKey, res.clone());
    }
    return res;
  }, (err) => { netBadUntil = Date.now() + 30000; netErrorUntil = Date.now() + 30000; throw err; });
  e.waitUntil(net.then(() => {}, () => {}));
  const url = new URL(req.url);
  const text = req.mode === 'navigate' || isText(url);
  // для текстов «сеть медленная» не повод брать старое из памяти – только «нет интернета» или ошибка сети
  const bad = text ? ((self.navigator && self.navigator.onLine === false) || Date.now() < netErrorUntil || Date.now() < textSlowUntil) : netLooksBad();
  return new Promise((resolve) => {
    let done = false;
    const fallback = async () => {
      if (done) return;
      const cache = await caches.open(CACHE);
      const hit = await cache.match(cacheKey, { ignoreSearch: true, ignoreVary: true });
      if (hit && !done) { done = true; resolve(hit); }
      return !!hit;
    };
    const timer = setTimeout(() => { netBadUntil = Date.now() + 30000; if (text && !bad) textSlowUntil = Date.now() + 30000; fallback(); }, bad ? 0 : (text ? TEXT_TIMEOUT : NET_TIMEOUT));
    net.then((res) => {
      if (done) return;
      if (res.ok) { done = true; clearTimeout(timer); resolve(res); return; }
      fallback().then((ok) => { if (!ok && !done) { done = true; resolve(res); } });
    }, () => {
      clearTimeout(timer);
      fallback().then((ok) => { if (!ok && !done) { done = true; resolve(Response.error()); } });
    });
  });
}

// Сначала память, в фоне обновляем из сети; если в памяти нет – из сети и сохраняем
async function cacheFirst(e, req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreSearch: true, ignoreVary: true });
  const net = fetch(req).then(async (res) => {
    if (res.ok && res.status === 200) await cache.put(req, res.clone());
    return res;
  });
  if (hit) {
    e.waitUntil(net.then(() => {}, () => {}));
    return hit;
  }
  return net.catch(() => Response.error());
}

// Докачать всё для историй: stories/index.json → каждая папка → story.txt, assets.json и все картинки из assets.json.
// Уже сохранённые картинки не качаем заново (их обновляет cacheFirst, когда они видны). skip – удалённые истории.
// Сообщить открытому приложению, сколько уже загружено (полоска внизу списка историй)
async function report(stage, done, total, offline = false) {
  try {
    for (const c of await self.clients.matchAll({ includeUncontrolled: true, type: 'window' })) c.postMessage({ type: 'progress', stage, done, total, offline });
  } catch (err) { /* нет окон */ }
}

async function syncStories(skip) {
  const cache = await caches.open(CACHE);
  const base = self.registration.scope;
  const skipSet = new Set(skip);
  const folders = ['demo'];
  try {
    const res = await fetch(new URL('stories/index.json', base).href, { cache: 'no-cache' });
    if (res.ok) {
      await cache.put(new URL('stories/index.json', base).href, res.clone());
      for (const s of await res.json()) if (!skipSet.has(s.id)) folders.push('stories/' + s.folder);
    }
  } catch (err) { report('done', 0, 0, true); return; }
  if (skipSet.has('demo')) folders.shift();

  // всего: тексты историй (по 2 файла на папку) + картинки + файлы приложения, которых ещё нет в памяти
  let done = 0, total = folders.length * 2;
  report('sync', 0, total);
  const files = new Set();
  for (const f of folders) {
    const dir = new URL(f + '/', base);
    for (const name of ['story.txt', 'assets.json']) {
      try {
        const u = new URL(name, dir).href;
        const r = await fetch(u, { cache: 'no-cache' });
        if (r.ok) {
          await cache.put(u, r.clone());
          if (name === 'assets.json') for (const v of Object.values(await r.json())) files.add(new URL(v, dir).href);
        }
      } catch (err) { /* дальше */ }
      report('sync', ++done, total);
    }
  }
  for (const u of SHELL) files.add(new URL(u, base).href);
  total += files.size;
  let failed = 0;
  for (const u of files) {
    if (!(await cache.match(u, { ignoreVary: true }))) {
      try {
        const r = await fetch(u);
        if (r.ok && r.status === 200) await cache.put(u, r); else failed++;
      } catch (err) { failed++; /* без сети – в другой раз */ }
    }
    done++;
    if (done % 4 === 0 || done === total) report('sync', done, total);
  }
  report('done', done, total, failed > 0 && failed === files.size);
}
