// オフライン対応。オンラインの時は常に最新のファイルを取りに行き、電波がない時は最後に見たものを使う。
const CACHE = 'cleanlog-v5';
const SHELL = [
  './', 'index.html', 'styles.css', 'app.js', 'ads.js', 'appver.js', 'devices.js', 'export.js', 'photos.js',
  'manifest.json', 'help.html', 'privacy.html', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/favicon.svg',
  'icons/favicon.ico',
];
// ネットワークの返事を待つ長さ。電波が弱い会場では返事が来ないまま待ち続けて画面が真っ白になるので、
// これを過ぎたら保存しておいたものを使う（ページだけでなく、見た目や動きのファイルが1つ来ないだけでも真っ白になる）
const NETWORK_TIMEOUT_MS = 4000;
// 地図や画面の部品を配っている外部サービス。これらも最後に見たものを残しておく（地図の画像は残さない）
const LIBRARY_HOSTS = ['https://unpkg.com/', 'https://cdn.jsdelivr.net/', 'https://fonts.googleapis.com/', 'https://fonts.gstatic.com/'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => {}))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const sameOrigin = new URL(request.url).origin === self.location.origin;
  if (!sameOrigin && !LIBRARY_HOSTS.some((host) => request.url.startsWith(host))) return;
  event.respondWith(networkFirst(request));
});

// 同じサイトのファイルは、ブラウザに残った古いものを使わず、必ずサーバーに確かめる
const fromNetwork = (request) =>
  new URL(request.url).origin === self.location.origin ? fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(request);

/** 取得。時間内に返事が無く、保存したものがあれば、それを先に出す（取得は裏で続け、届いたら保存する） */
function fetchWithTimeout(request, cache, ignoreSearch) {
  let timer;
  const network = fromNetwork(request).then((response) => {
    clearTimeout(timer);
    if (response.status === 200) cache.put(request, response.clone()).catch(() => {});
    return response;
  });
  const timeout = new Promise((resolve) => {
    timer = setTimeout(async () => {
      const cached = await cache.match(request, { ignoreSearch });
      if (cached) resolve(cached); // 保存したものがなければ、ネットワークの返事を待ち続ける
    }, NETWORK_TIMEOUT_MS);
  });
  return Promise.race([network, timeout]);
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  const navigate = request.mode === 'navigate';
  try {
    return await fetchWithTimeout(request, cache, navigate);
  } catch (error) {
    const cached = await cache.match(request, { ignoreSearch: navigate });
    if (cached) return cached;
    if (navigate) {
      const shell = await cache.match('index.html');
      if (shell) return shell;
    }
    throw error;
  }
}
