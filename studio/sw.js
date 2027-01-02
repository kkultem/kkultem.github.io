/* 만능실장 서비스 워커 (scope: /studio/)
 * 안전한 네트워크 우선(Network-First) 전략만 사용한다.
 *  - 같은 출처의 GET 요청만 다룬다 (외부 API·CDN·POST·/api/ 는 그대로 통과)
 *  - 네트워크가 되면 항상 최신 응답을 쓰고, 성공한 200 응답만 캐시에 복사해 둔다
 *  - 오프라인일 때만 캐시 → 없으면 조용히 오프라인 응답
 *  - 설치 즉시 활성화(skipWaiting) · 이전 캐시는 activate 에서 정리
 *  - 페이지 동작이나 로그인 토큰·폼 제출에는 관여하지 않는다
 */
var CACHE_NAME = 'kkultem-studio-v3';
var CORE_ASSETS = ['/studio/', '/studio/index.html', '/studio/icon-32.png', '/studio/icon-180.png', '/studio/icon-192.png', '/studio/icon-512.png'];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(function (cache) {
        return cache.addAll(CORE_ASSETS).catch(function () { /* 일부 실패해도 설치는 계속 */ });
      })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (k) {
          return k.indexOf('kkultem-studio-') === 0 && k !== CACHE_NAME;
        }).map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (!req || req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf('/api/') === 0) return;

  event.respondWith(
    fetch(req)
      .then(function (res) {
        if (res && res.status === 200 && res.type === 'basic') {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function (cache) { return cache.put(req, copy); }).catch(function () {});
        }
        return res;
      })
      .catch(function () {
        return caches.match(req).then(function (hit) {
          if (hit) return hit;
          if (req.mode === 'navigate') {
            return caches.match('/studio/index.html').then(function (page) {
              if (page) return page;
              return new Response('<h1>Offline</h1><p>만능실장 — 인터넷에 연결한 뒤 다시 열어 주세요.</p>', {
                status: 503,
                headers: { 'Content-Type': 'text/html; charset=utf-8' }
              });
            });
          }
          return new Response('', { status: 503, statusText: 'Offline' });
        });
      })
  );
});

/* 답변 알림 클릭 → 열려 있는 스튜디오 탭을 포커스하고 상담 창을 연다 (탭이 없으면 스튜디오를 연다) */
self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c.url && c.url.indexOf('/studio/') !== -1) {
          if (c.postMessage) c.postMessage({ type: 'kkultem-chat-open' });
          if (c.focus) return c.focus();
          return;
        }
      }
      return self.clients.openWindow('/studio/#feedback');
    })
  );
});
