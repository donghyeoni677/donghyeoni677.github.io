/* 수학, 전자공학 그리고 일상 — 오프라인 캐시 Service Worker
 *
 * 전략: network-first + 오프라인 시 캐시 폴백
 *   - 온라인이면 항상 네트워크에서 최신본을 받고(글 수정이 즉시 반영),
 *     받은 응답은 캐시에 갱신해 둔다.
 *   - 네트워크가 없을 때만 캐시에 저장된 화면/자원을 돌려준다.
 * 캐시 내용을 바꿀 때는 CACHE 버전만 올리면 된다. (예: 'math-log-v10')
 *
 * KaTeX(CSS·JS·auto-render·폰트)는 저장소에 포함된 로컬 번들(/assets/vendor/katex/)을
 * 설치 시 미리 캐시해 두므로, 한 번 설치된 뒤에는 오프라인에서도 /write/ 미리보기의
 * 수식이 그대로 렌더링된다.
 *
 * CSS·JS는 HTML에서 ?v=<빌드시각> 쿼리스트링을 붙여 요청하므로
 * 같은 파일이라도 배포마다 다른 URL이 된다. 캐시 키는 원래 요청 URL 그대로 쓰고,
 * 오프라인 폴백만 ignoreSearch로 쿼리스트링을 무시해 PRECACHE 항목과 매칭한다.
 */
const CACHE = 'math-log-v18';

const KATEX_FONTS = [
  'KaTeX_AMS-Regular.woff',
  'KaTeX_Caligraphic-Bold.woff',
  'KaTeX_Caligraphic-Regular.woff',
  'KaTeX_Fraktur-Bold.woff',
  'KaTeX_Fraktur-Regular.woff',
  'KaTeX_Main-Bold.woff',
  'KaTeX_Main-BoldItalic.woff',
  'KaTeX_Main-Italic.woff',
  'KaTeX_Main-Regular.woff',
  'KaTeX_Math-BoldItalic.woff',
  'KaTeX_Math-Italic.woff',
  'KaTeX_SansSerif-Bold.woff',
  'KaTeX_SansSerif-Italic.woff',
  'KaTeX_SansSerif-Regular.woff',
  'KaTeX_Script-Regular.woff',
  'KaTeX_Size1-Regular.woff',
  'KaTeX_Size2-Regular.woff',
  'KaTeX_Size3-Regular.woff',
  'KaTeX_Size4-Regular.woff',
  'KaTeX_Typewriter-Regular.woff'
].map(function (name) { return '/assets/vendor/katex/fonts/' + name; });

const PRECACHE = [
  '/',
  '/index.html',
  '/about/',
  '/write/',
  '/assets/css/style.css',
  '/assets/css/syntax.css',
  '/assets/js/main.js',
  '/assets/js/write.js',
  '/assets/vendor/katex/katex.min.css',
  '/assets/vendor/katex/katex.min.js',
  '/assets/vendor/katex/contrib/auto-render.min.js',
  '/assets/images/hero-chalkboard.jpg',
  '/assets/images/icon-192.png',
  '/assets/images/icon-512.png',
  '/assets/images/apple-touch-icon.png',
  '/assets/images/favicon.svg',
  '/manifest.webmanifest',
  '/write/manifest.json',
  '/assets/images/write-icon-192.png',
  '/assets/images/write-icon-512.png',
  '/assets/images/write-apple-180.png',
  '/planner/manifest.json',
  '/assets/images/planner-icon-192.png',
  '/assets/images/planner-icon-512.png',
  '/assets/images/planner-apple-180.png'
].concat(KATEX_FONTS);

/* 설치: 필요한 기본 파일을 미리 캐시해 두고 바로 활성화 */
self.addEventListener('install', function (event) {
  event.waitUntil(
    caches
      .open(CACHE)
      .then(function (cache) {
        // 파일 하나가 실패해도 나머지 설치는 계속 진행
        return Promise.all(
          PRECACHE.map(function (url) {
            // 설치 시에는 HTTP 캐시(max-age=600)에 기대지 않고 새로 받아 둔다.
            return cache.add(new Request(url, { cache: 'no-cache' })).catch(function () {});
          })
        );
      })
      .then(function () {
        return self.skipWaiting();
      })
  );
});

/* 활성화: 예전 버전 캐시 정리 + 바로 페이지 제어 */
self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (keys) {
        return Promise.all(
          keys
            .filter(function (key) {
              return key !== CACHE;
            })
            .map(function (key) {
              return caches.delete(key);
            })
        );
      })
      .then(function () {
        return self.clients.claim();
      })
  );
});

/* 요청 처리: network-first, 실패하면 캐시 폴백 */
self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;

  var url = new URL(request.url);
  // 외부 CDN(KaTeX·폰트 등)은 서비스 워커가 가로채지 않고 브라우저 기본 캐시에 맡긴다.
  if (url.origin !== self.location.origin) return;

  // 페이지 이동(HTML 문서)
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then(function (response) {
          if (response && response.ok) {
            var copy = response.clone();
            caches.open(CACHE).then(function (cache) {
              cache.put(request, copy);
            });
          }
          return response;
        })
        .catch(function () {
          // 오프라인: 요청한 페이지 → (쿼리스트링 무시하고) 캐시 → 홈 순서로 폴백
          return caches.match(request, { ignoreSearch: true }).then(function (hit) {
            return hit || caches.match('/');
          });
        })
    );
    return;
  }

  // 정적 자원(CSS·JS·이미지·아이콘 등)
  // ?v=... 로 URL이 달라도 매번 네트워크에서 최신본을 받고(no-cache),
  // 오프라인이면 ignoreSearch로 PRECACHE의 같은 경로 항목을 돌려준다.
  event.respondWith(
    fetch(request, { cache: 'no-cache' })
      .then(function (response) {
        if (response && response.ok && response.type === 'basic') {
          var copy = response.clone();
          caches.open(CACHE).then(function (cache) {
            cache.put(request, copy);
          });
        }
        return response;
      })
      .catch(function () {
        return caches.match(request, { ignoreSearch: true });
      })
  );
});
