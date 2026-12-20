// 앱 파일만 네트워크 우선으로 캐시합니다. 다른 출처(api.github.com 등)는 건드리지 않습니다.
const CACHE = 'ledger-v3';
const OCR_CACHE = 'ledger-ocr-v2'; // 영수증 인식 엔진·모델 (같은 주소의 /ocr). 처음 쓸 때 한 번 받고, 이후에는 오프라인에서도 씁니다.
const FILES = ['./', './index.html', './manifest.json', './icon-180.png', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== OCR_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // api.github.com 등은 그대로 통과
  if (url.pathname.includes('/ocr/')) { // 인식 엔진 파일은 바뀌지 않으므로 캐시 우선
    e.respondWith(
      caches.open(OCR_CACHE).then((c) =>
        c.match(req).then((hit) => hit || fetch(req).then((res) => { if (res && res.ok && res.status === 200) c.put(req, res.clone()); return res; }))
      )
    );
    return;
  }
  e.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: true }).then(
          (hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error())
        )
      )
  );
});
