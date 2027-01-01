/* 수학, 전자공학 그리고 일상 — 테마 토글 · 카테고리 필터 · KaTeX 수식 렌더링 · 유튜브/스포티파이 임베드 */
(function () {
  'use strict';

  /* ───────────────────────── 1. 다크모드 토글 ───────────────────────── */
  function initThemeToggle() {
    var btn = document.getElementById('theme-toggle');
    if (!btn) return;

    function currentTheme() {
      return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    }

    function updateButton() {
      var isDark = currentTheme() === 'dark';
      btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
      btn.setAttribute('aria-label', isDark ? '라이트모드로 전환' : '다크모드로 전환');
      btn.setAttribute('title', isDark ? '라이트모드로 전환' : '다크모드로 전환');
    }

    updateButton();

    btn.addEventListener('click', function () {
      var next = currentTheme() === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try { localStorage.setItem('theme', next); } catch (e) {}
      updateButton();
    });
  }

  /* ─────────────────── 1.5 상단 리드 중복 정리 (하이루 글 등) ─────────────────── */
  // 자동 요약(description)이 본문 첫머리와 거의 같은 말이면 상세 화면에서 숨긴다.
  // 홈 카드의 미리보기는 description을 그대로 쓰므로 영향받지 않는다.
  var LEAD_DEDUPE_MIN = 8;
  var LEAD_DEDUPE_PROBE = 24;
  function stripForMatch(s) {
    return String(s == null ? '' : s).replace(/\s+/g, '').toLowerCase();
  }
  function leadOverlapsBody(leadText, bodyText) {
    var lead = stripForMatch(leadText);
    var body = stripForMatch(bodyText).slice(0, 600);
    if (!lead || !body) return false;
    var probe = lead.slice(0, LEAD_DEDUPE_PROBE);
    if (probe.length < LEAD_DEDUPE_MIN) return body.indexOf(lead) !== -1;
    return body.indexOf(probe) !== -1;
  }
  function initLeadDedupe() {
    var lead = document.querySelector('.post-lead');
    var body = document.querySelector('.post-content');
    if (!lead || !body) return;
    if (leadOverlapsBody(lead.textContent, body.textContent)) lead.hidden = true;
  }

  /* ───────────────────────── 2. 카테고리 필터 ───────────────────────── */
  function initCategoryFilter() {
    var buttons = Array.prototype.slice.call(document.querySelectorAll('.filter-btn'));
    var cards = Array.prototype.slice.call(document.querySelectorAll('.post-card'));
    var emptyState = document.getElementById('empty-state');
    if (!buttons.length || !cards.length) return;

    function applyFilter(value) {
      var visible = 0;

      buttons.forEach(function (b) {
        var active = b.getAttribute('data-filter') === value;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });

      cards.forEach(function (card) {
        var match = value === 'all' || card.getAttribute('data-category') === value;
        card.hidden = !match;
        card.classList.toggle('is-hidden', !match);
        if (match) visible += 1;
      });

      if (emptyState) emptyState.hidden = visible !== 0;

      // 주소에 필터 상태를 남겨 새로고침·공유해도 유지되게
      if (value === 'all') {
        history.replaceState(null, '', window.location.pathname);
      } else {
        history.replaceState(null, '', window.location.pathname + '?category=' + encodeURIComponent(value));
      }
    }

    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        applyFilter(btn.getAttribute('data-filter'));
      });
    });

    // 첫 로드 시 ?category= 값이 있으면 적용
    try {
      var params = new URLSearchParams(window.location.search);
      var initial = params.get('category');
      if (initial) {
        var exists = buttons.some(function (b) { return b.getAttribute('data-filter') === initial; });
        if (exists) applyFilter(initial);
      }
    } catch (e) {}
  }

  /* ───────────────────────── 3. KaTeX 수식 렌더링 ───────────────────────── */
  function renderMath() {
    if (typeof window.renderMathInElement !== 'function') {
      // CDN 로드 실패 시 조용히 넘어감 (본문은 그대로 보임)
      return;
    }

    // /write/ 글쓰기 화면은 write.js가 미리보기 영역만 골라 렌더링한다.
    if (document.getElementById('write-app')) return;

    // kramdown의 mathjax 엔진이 <script type="math/tex"> 형태로 출력하는 경우를
    // \( ... \) / \[ ... \] 텍스트로 바꿔 KaTeX가 인식하게 함
    Array.prototype.forEach.call(
      document.querySelectorAll('script[type^="math/tex"]'),
      function (el) {
        var display = (el.getAttribute('type') || '').indexOf('mode=display') !== -1;
        var span = document.createElement('span');
        span.className = display ? 'math-display-source' : 'math-inline-source';
        span.textContent = (display ? '\\[' : '\\(') + el.textContent + (display ? '\\]' : '\\)');
        el.parentNode.replaceChild(span, el);
      }
    );

    window.renderMathInElement(document.body, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '\\[', right: '\\]', display: true },
        { left: '\\(', right: '\\)', display: false },
        { left: '$', right: '$', display: false }
      ],
      throwOnError: false,
      strict: 'ignore',
      processEscapes: true,
      ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'option']
    });
  }

  /* ───────────────────────── 4. 유튜브·스포티파이 자동 임베드 ───────────────────────── */
  // 본문에 링크 한 줄만 단독으로 있으면(마크다운이 <p><a> 또는 <p>텍스트</p>로
  // 렌더한 경우) 반응형 플레이어로 바꾼다. 문장 중간에 섞인 링크는 그대로 둔다.
  // 보안: 모든 ID를 엄격한 정규식으로 검증하고, iframe src는 고정된 임베드
  // 도메인 + 검증된 ID로만 조립한다. 외부 스크립트는 추가하지 않는다.
  var EMBED_YT_ID = /^[A-Za-z0-9_-]+$/;
  var EMBED_SP_ID = /^[A-Za-z0-9]+$/;
  var EMBED_YT_BASE = 'https://www.youtube-nocookie.com/embed/';
  var EMBED_SP_BASE = 'https://open.spotify.com/embed/';
  var EMBED_YT_ALLOW = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
  var EMBED_SP_ALLOW = 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture';

  function parseQueryString(query) {
    var out = {};
    if (!query) return out;
    query.split('&').forEach(function (pair) {
      if (!pair) return;
      var eq = pair.indexOf('=');
      var key = eq === -1 ? pair : pair.slice(0, eq);
      var val = eq === -1 ? '' : pair.slice(eq + 1);
      try { key = decodeURIComponent(key.replace(/\+/g, ' ')); } catch (e) { return; }
      try { val = decodeURIComponent(val.replace(/\+/g, ' ')); } catch (e) { return; }
      if (!Object.prototype.hasOwnProperty.call(out, key)) out[key] = val;
    });
    return out;
  }

  // ?start=90 또는 ?t=90 — 단순 정수 초만 허용
  function parseStartSeconds(params) {
    var raw = params.start;
    if (raw === undefined || raw === '') raw = params.t;
    if (typeof raw !== 'string' || !/^\d{1,6}$/.test(raw)) return null;
    var sec = parseInt(raw, 10);
    return sec > 0 ? sec : null;
  }

  function buildYouTubeEmbed(videoId, params, listId) {
    var qs = [];
    if (listId && EMBED_YT_ID.test(listId)) qs.push('list=' + listId);
    var start = parseStartSeconds(params);
    if (start) qs.push('start=' + start);
    return EMBED_YT_BASE + videoId + (qs.length ? '?' + qs.join('&') : '');
  }

  function youtubeEmbed(src) {
    return { provider: 'youtube', src: src, title: 'YouTube 동영상 플레이어' };
  }

  function parseYouTubeUrl(raw) {
    var m = /^https?:\/\/([^\/?#]+)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i.exec(raw);
    if (!m) return null;
    var host = m[1].toLowerCase().replace(/:\d+$/, '');
    var path = m[2] || '';
    var params = parseQueryString(m[3] || '');
    var hit;

    // youtu.be/ID
    if (host === 'youtu.be' || host === 'www.youtu.be') {
      hit = /^\/([^\/]+)\/?$/.exec(path);
      if (!hit || !EMBED_YT_ID.test(hit[1])) return null;
      return youtubeEmbed(buildYouTubeEmbed(hit[1], params, ''));
    }

    if (
      host !== 'youtube.com' && host !== 'www.youtube.com' && host !== 'm.youtube.com' &&
      host !== 'music.youtube.com' && host !== 'youtube-nocookie.com' &&
      host !== 'www.youtube-nocookie.com'
    ) return null;

    // youtube.com/watch?v=ID (&list=PL...)
    if (/^\/watch\/?$/i.test(path)) {
      var v = params.v || '';
      if (!v || !EMBED_YT_ID.test(v)) return null;
      var list = params.list && EMBED_YT_ID.test(params.list) ? params.list : '';
      return youtubeEmbed(buildYouTubeEmbed(v, params, list));
    }

    // youtube.com/playlist?list=PL...
    if (/^\/playlist\/?$/i.test(path)) {
      var pl = params.list || '';
      if (!pl || !EMBED_YT_ID.test(pl)) return null;
      return youtubeEmbed(EMBED_YT_BASE + 'videoseries?list=' + pl);
    }

    // youtube.com/shorts/ID, /embed/ID, /live/ID, /embed/videoseries?list=PL...
    hit = /^\/(?:shorts|embed|live)\/([^\/]+)\/?$/i.exec(path);
    if (hit) {
      if (hit[1] === 'videoseries') {
        var pl2 = params.list || '';
        if (!pl2 || !EMBED_YT_ID.test(pl2)) return null;
        return youtubeEmbed(EMBED_YT_BASE + 'videoseries?list=' + pl2);
      }
      if (!EMBED_YT_ID.test(hit[1])) return null;
      var list2 = params.list && EMBED_YT_ID.test(params.list) ? params.list : '';
      return youtubeEmbed(buildYouTubeEmbed(hit[1], params, list2));
    }

    return null;
  }

  function parseSpotifyUrl(raw) {
    var m = /^https?:\/\/open\.spotify\.com(\/[^?#]*)?(?:\?[^#]*)?(?:#.*)?$/i.exec(raw);
    if (!m) return null;
    var path = m[1] || '';
    // 선택적 /intl-ko/ 같은 지역 prefix, ?si=... 쿼리는 무시
    var hit = /^(?:\/intl-[A-Za-z]{2,5})?\/(track|album|playlist|episode|show)\/([A-Za-z0-9]+)\/?$/i.exec(path);
    if (!hit || !EMBED_SP_ID.test(hit[2])) return null;
    var type = hit[1].toLowerCase();
    var id = hit[2];
    var height = (type === 'track' || type === 'episode') ? 152 : 352;
    return {
      provider: 'spotify',
      src: EMBED_SP_BASE + type + '/' + id + '?utm_source=generator&theme=0',
      height: height,
      title: 'Spotify 플레이어'
    };
  }

  function parseEmbedUrl(raw) {
    var url = typeof raw === 'string' ? raw.trim() : '';
    if (!url || url.length > 2048) return null;
    return parseYouTubeUrl(url) || parseSpotifyUrl(url);
  }

  // 문단 전체가 링크 하나뿐일 때만 URL 문자열을 돌려준다.
  function findStandaloneUrl(paragraph) {
    var significant = [];
    for (var i = 0; i < paragraph.childNodes.length; i++) {
      var node = paragraph.childNodes[i];
      if (node.nodeType === 3) {
        if (node.nodeValue && node.nodeValue.trim() !== '') significant.push(node);
      } else if (node.nodeType === 1) {
        significant.push(node);
      }
    }
    if (significant.length !== 1) return '';

    var only = significant[0];
    if (only.nodeType === 3) {
      var text = (only.nodeValue || '').trim();
      if (!text || /\s/.test(text)) return '';
      return parseEmbedUrl(text) ? text : '';
    }
    if (only.tagName && only.tagName.toUpperCase() === 'A') {
      var href = (only.getAttribute('href') || '').trim();
      var label = (only.textContent || '').trim();
      // 자동 링크(<a href="URL">URL</a>)처럼 주소 자체가 글자일 때만
      if (!href || label !== href) return '';
      return parseEmbedUrl(href) ? href : '';
    }
    return '';
  }

  function createEmbedElement(embed) {
    var wrap = document.createElement('div');
    wrap.className = 'embed-player ' + (embed.provider === 'youtube' ? 'embed-youtube' : 'embed-spotify');

    var iframe = document.createElement('iframe');
    iframe.setAttribute('src', embed.src);
    iframe.setAttribute('title', embed.title);
    iframe.setAttribute('loading', 'lazy');
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    iframe.setAttribute('allowfullscreen', '');
    if (embed.provider === 'youtube') {
      iframe.setAttribute('allow', EMBED_YT_ALLOW);
    } else {
      iframe.setAttribute('allow', EMBED_SP_ALLOW);
      iframe.style.setProperty('--embed-height', embed.height + 'px');
    }
    wrap.appendChild(iframe);
    return wrap;
  }

  function renderEmbeds(target) {
    var root = target || document.querySelector('.post-content');
    if (!root) return;
    var paragraphs = root.querySelectorAll('p');
    Array.prototype.forEach.call(paragraphs, function (p) {
      var url = findStandaloneUrl(p);
      if (!url) return;
      var embed = parseEmbedUrl(url);
      if (!embed || !p.parentNode) return;
      p.parentNode.replaceChild(createEmbedElement(embed), p);
    });
  }

  /* ───────────────────────── 부트 ───────────────────────── */
  function boot() {
    initThemeToggle();
    initCategoryFilter();
    initLeadDedupe();
    renderEmbeds();
    renderMath();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }

  /* ───────────────────────── 5. Service Worker (오프라인 캐시) ───────────────────────── */
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      try {
        navigator.serviceWorker.register('/sw.js').catch(function () {
          // 등록 실패(미지원 브라우저·file:// 등)는 조용히 무시
        });
      } catch (e) {}
    });
  }

  /* /write/ 미리보기 등 다른 스크립트에서 임베드 로직을 재사용할 수 있게 노출 */
  if (typeof window !== 'undefined') {
    window.MathLogEmbeds = {
      parseEmbedUrl: parseEmbedUrl,
      findStandaloneUrl: findStandaloneUrl,
      createEmbedElement: createEmbedElement,
      renderEmbeds: renderEmbeds
    };
  }

  /* 로컬 Node/QuickJS 단위 테스트에서만 파서를 내보냄 (브라우저 전역 오염 없음) */
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      parseEmbedUrl: parseEmbedUrl,
      findStandaloneUrl: findStandaloneUrl,
      createEmbedElement: createEmbedElement,
      renderEmbeds: renderEmbeds,
      leadOverlapsBody: leadOverlapsBody
    };
  }
})();
