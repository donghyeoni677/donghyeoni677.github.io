/* 전자공학 로그 — 테마 토글 · 카테고리 필터 · KaTeX 수식 렌더링 */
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

  /* ───────────────────────── 부트 ───────────────────────── */
  function boot() {
    initThemeToggle();
    initCategoryFilter();
    renderMath();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  /* ───────────────────────── 4. Service Worker (오프라인 캐시) ───────────────────────── */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      try {
        navigator.serviceWorker.register('/sw.js').catch(function () {
          // 등록 실패(미지원 브라우저·file:// 등)는 조용히 무시
        });
      } catch (e) {}
    });
  }
})();
