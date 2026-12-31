/* 수학, 전자공학 그리고 일상 — /write/ 오프라인 글쓰기 + GitHub 자동 업로드
 *
 * - 작성 중 내용은 localStorage 'mathlog_draft_v1'에 자동 임시저장 (앱을 닫았다 열어도 복원)
 * - 「게시」한 글은 localStorage 'mathlog_queue_v1' 대기열에 저장하고,
 *   온라인 + GitHub 토큰이 있으면 Contents API로 _posts/{YYYY-MM-DD}-{slug}.md 에 자동 업로드
 * - 삼성노트식 펜 필기(7종 펜·형광펜·지우개, S펜 필압, 팜 리젝션, Undo/Redo)와 사진 첨부:
 *   본문에는 ![손필기](local-img:<id>) / ![사진](local-img:<id>) 표시가 들어가고,
 *   이미지 dataURL은 IndexedDB('mathlog_images_v1')에 보관한다.
 *   게시하면 대기열 항목 attachments에 이미지를 복사해 두고, 업로드 시
 *   assets/images/uploads/{YYYY-MM-DD}-{id}.{ext} 로 먼저 올린 뒤 본문의 local-img:<id>를
 *   /assets/images/uploads/... 공개 경로로 치환해 _posts/*.md를 올린다.
 * - GitHub 토큰은 이 기기 localStorage 'mathlog_gh_token_v1'에만 저장된다.
 *   (코드·저장소·커밋에 절대 넣지 않으며, api.github.com 외 어디로도 전송하지 않는다.)
 */
(function () {
  'use strict';

  var LS_TOKEN = 'mathlog_gh_token_v1';
  var LS_DRAFT = 'mathlog_draft_v1';
  var LS_QUEUE = 'mathlog_queue_v1';

  var REPO_OWNER = 'donghyeoni677';
  var REPO_NAME = 'donghyeoni677.github.io';
  var REPO_BRANCH = 'main';
  var POSTS_DIR = '_posts';
  var SITE_ORIGIN = 'https://electronic-engineering.dev';
  var API_ROOT = 'https://api.github.com/repos/' + REPO_OWNER + '/' + REPO_NAME;

  var hasDom = typeof document !== 'undefined' && typeof window !== 'undefined';

  /* ───────────────────────── 상태 ───────────────────────── */
  var queue = [];
  var editingId = null;
  var confirmDeleteId = null;
  var flushing = false;
  var composing = false;
  var previewTimer = null;
  var draftTimer = null;
  var noticeTimer = null;
  var els = null;

  /* ───────────────────────── 저장소 도우미 ───────────────────────── */
  function readJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ───────────────────────── 로컬 이미지 저장소 (손필기·사진) ─────────────────────────
   * 본문에는 ![설명](local-img:<id>) 표시만 들어가고, 실제 이미지 dataURL은
   * IndexedDB('mathlog_images_v1' / store 'images', 키 id)에 보관한다.
   * IndexedDB를 쓸 수 없는 환경이면 localStorage('mathlog_img_v1:<id>')로 떨어진다.
   * 게시할 때 대기열 항목 attachments([{id,dataUrl,ext}])에 복사해 두고,
   * 업로드가 끝나면 images 자리표시자를 공개 경로로 치환하고 attachments를 비운다.
   */
  var UPLOADS_DIR = 'assets/images/uploads';
  var IDB_NAME = 'mathlog_images_v1';
  var IDB_STORE = 'images';
  var LS_IMG_PREFIX = 'mathlog_img_v1:';
  var LS_SK_PALM = 'mathlog_sketch_palm_v1';
  var SK_PREF = { tool: 'mathlog_sketch_tool', color: 'mathlog_sketch_color', size: 'mathlog_sketch_size:', recent: 'mathlog_sketch_recent' };
  var localImages = {};
  var idbPromise = null;

  function openImageDb() {
    if (idbPromise) return idbPromise;
    idbPromise = new Promise(function (resolve) {
      try {
        if (typeof indexedDB === 'undefined') { resolve(null); return; }
        var req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
        req.onblocked = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
    return idbPromise;
  }

  function idbGetAll() {
    return openImageDb().then(function (db) {
      if (!db) return [];
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(IDB_STORE, 'readonly');
          var req = tx.objectStore(IDB_STORE).getAll();
          req.onsuccess = function () { resolve(req.result || []); };
          req.onerror = function () { resolve([]); };
        } catch (e) { resolve([]); }
      });
    }).catch(function () { return []; });
  }

  function idbPutImage(rec) {
    return openImageDb().then(function (db) {
      if (!db) return false;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(rec);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
          tx.onabort = function () { resolve(false); };
        } catch (e) { resolve(false); }
      });
    }).catch(function () { return false; });
  }

  function lsImageList() {
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(LS_IMG_PREFIX) === 0) out.push({ id: k.slice(LS_IMG_PREFIX.length), dataUrl: localStorage.getItem(k) });
      }
    } catch (e) {}
    return out;
  }

  function loadLocalImages() {
    return idbGetAll().then(function (recs) {
      (recs || []).forEach(function (r) {
        if (r && r.id && typeof r.dataUrl === 'string' && /^data:image\//.test(r.dataUrl)) localImages[r.id] = r.dataUrl;
      });
      lsImageList().forEach(function (r) {
        if (r && r.id && r.dataUrl && /^data:image\//.test(r.dataUrl) && !localImages[r.id]) localImages[r.id] = r.dataUrl;
      });
      // 대기열에 보관된 첨부 이미지도 메모리로 올려 미리보기에서 바로 보이게
      queue.forEach(function (it) {
        if (Array.isArray(it.attachments)) {
          it.attachments.forEach(function (a) {
            if (a && a.id && a.dataUrl && !localImages[a.id]) localImages[a.id] = a.dataUrl;
          });
        }
      });
      return localImages;
    }).catch(function () { return localImages; });
  }

  function storeLocalImage(dataUrl) {
    var id = 's-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    return idbPutImage({ id: id, dataUrl: dataUrl, createdAt: Date.now() }).then(function (ok) {
      if (ok) { localImages[id] = dataUrl; return id; }
      // IndexedDB를 못 쓰면 localStorage에라도 저장
      try {
        localStorage.setItem(LS_IMG_PREFIX + id, dataUrl);
        localImages[id] = dataUrl;
        return id;
      } catch (e) { return null; }
    });
  }

  function getLocalImage(id) { return localImages[id] || null; }

  function collectImageRefs(text) {
    var ids = [], seen = {}, re = /!\[[^\]]*\]\(local-img:([A-Za-z0-9_-]+)\)/g, m;
    while ((m = re.exec(String(text || '')))) {
      if (!seen[m[1]]) { seen[m[1]] = true; ids.push(m[1]); }
    }
    return ids;
  }

  function dataUrlExt(u) {
    var s = String(u || '');
    if (/^data:image\/png/i.test(s)) return 'png';
    if (/^data:image\/webp/i.test(s)) return 'webp';
    if (/^data:image\/jpe?g/i.test(s)) return 'jpg';
    return 'png';
  }

  function dataUrlToBase64(u) {
    var s = String(u || '');
    var i = s.indexOf(',');
    return i >= 0 ? s.slice(i + 1) : '';
  }

  // 본문이 참조하는 local-img:<id>를 대기열 첨부 목록으로 만든다
  function buildAttachments(body, prevList) {
    var prev = {};
    (Array.isArray(prevList) ? prevList : []).forEach(function (a) { if (a && a.id) prev[a.id] = a; });
    var out = [];
    collectImageRefs(body).forEach(function (id) {
      var p = prev[id] || {};
      var data = localImages[id] || p.dataUrl || null;
      var ext = p.ext || dataUrlExt(data || '');
      out.push({ id: id, dataUrl: data, ext: ext });
    });
    return out;
  }

  function prefGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function prefSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  function getToken() {
    try { return (localStorage.getItem(LS_TOKEN) || '').trim(); } catch (e) { return ''; }
  }
  function setToken(t) { try { localStorage.setItem(LS_TOKEN, t); } catch (e) {} }
  function clearToken() { try { localStorage.removeItem(LS_TOKEN); } catch (e) {} }

  function loadQueue() {
    var arr = readJson(LS_QUEUE, []);
    if (!Array.isArray(arr)) arr = [];
    arr = arr.filter(function (it) { return it && typeof it === 'object' && it.id; });
    var changed = false;
    arr.forEach(function (it) {
      // 업로드 도중에 앱이 닫혔다면 다시 대기 상태로 복구
      if (it.status === 'uploading') { it.status = 'queued'; it.recovered = true; changed = true; }
      if (!it.status) { it.status = 'queued'; changed = true; }
      if (typeof it.tags === 'undefined' || it.tags === null) it.tags = [];
      if (typeof it.error === 'undefined') it.error = null;
      if (typeof it.uploadedUrl === 'undefined') it.uploadedUrl = null;
    });
    queue = arr;
    if (changed) saveQueue();
    return queue;
  }
  function saveQueue() { return writeJson(LS_QUEUE, queue); }
  function findQueueItem(id) {
    for (var i = 0; i < queue.length; i++) if (queue[i].id === id) return queue[i];
    return null;
  }
  function makeId() {
    return 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }

  /* ───────────────────────── 날짜 · slug · front matter ───────────────────────── */
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  // 기기 시간대와 무관하게 한국 시간(UTC+9) 기준으로 계산
  function kstDate(input) {
    var d = input instanceof Date ? input : new Date(input);
    if (isNaN(d.getTime())) return null;
    return new Date(d.getTime() + 9 * 3600 * 1000);
  }

  // 'YYYY-MM-DD HH:MM:SS +0900' (블로그 front matter 형식)
  function fmDate(date) {
    var k = kstDate(date);
    if (!k) return '';
    return k.getUTCFullYear() + '-' + pad2(k.getUTCMonth() + 1) + '-' + pad2(k.getUTCDate()) + ' ' +
      pad2(k.getUTCHours()) + ':' + pad2(k.getUTCMinutes()) + ':' + pad2(k.getUTCSeconds()) + ' +0900';
  }

  function ymdOf(dateStr) { return String(dateStr || '').slice(0, 10); }
  function shortDate(dateStr) { return String(dateStr || '').slice(0, 16); }

  function slugify(title) {
    var s = String(title == null ? '' : title);
    try { if (s.normalize) s = s.normalize('NFC'); } catch (e) {}
    s = s.toLowerCase().trim();
    s = s.replace(/['"\u2018\u2019\u201c\u201d`]/g, '');
    // 영문·숫자·한글만 남기고 나머지는 하이픈으로
    s = s.replace(/[^a-z0-9\uac00-\ud7a3]+/g, '-').replace(/^-+|-+$/g, '');
    if (s.length > 50) s = s.slice(0, 50).replace(/-+$/g, '');
    return s || 'post';
  }

  function buildFilename(dateStr, title) {
    return ymdOf(dateStr) + '-' + slugify(title) + '.md';
  }

  function slugFromFilename(filename) {
    return String(filename || '').replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.md$/i, '');
  }

  function postUrlFromFilename(filename) {
    return SITE_ORIGIN + '/posts/' + slugFromFilename(filename) + '/';
  }

  function yamlStr(s) {
    return '"' + String(s == null ? '' : s)
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\r?\n/g, ' ') + '"';
  }

  function yamlTag(s) {
    return /^[\w\uac00-\ud7a3-]+$/.test(s) ? s : yamlStr(s);
  }

  /* ── 글 목록 카드용 요약문 (미니앱과 같은 규칙) ── */
  function texToPlain(tex) {
    var s = String(tex);
    s = s.replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '$1/$2');
    s = s.replace(/\\sqrt\{([^{}]*)\}/g, '√($1)');
    s = s.replace(/\\(int|sum|prod)/g, function (m, w) { return ({ int: '∫', sum: '∑', prod: '∏' })[w]; });
    s = s.replace(/\\pi/g, 'π').replace(/\\infty/g, '∞').replace(/\\alpha/g, 'α').replace(/\\beta/g, 'β').replace(/\\theta/g, 'θ');
    s = s.replace(/\\(sin|cos|tan|log|ln|lim)/g, '$1');
    s = s.replace(/\\[a-zA-Z]+/g, '');
    s = s.replace(/[{}\\^_\s]+/g, ' ').trim();
    return s;
  }

  function makeExcerpt(src) {
    var t = String(src || '');
    t = t.replace(/```[\s\S]*?```/g, ' ');
    t = t.replace(/\$\$[\s\S]*?\$\$/g, ' ');
    t = t.replace(/\$([^\n$]+?)\$/g, function (m, tex) { return texToPlain(tex); });
    t = t.replace(/^#{1,6}\s+/gm, '');
    t = t.replace(/^\s*[-*+]\s+/gm, '');
    t = t.replace(/^\s*\d+[.)]\s+/gm, '');
    t = t.replace(/^\s*>\s?/gm, '');
    t = t.replace(/\*\*([^*]*)\*\*/g, '$1');
    t = t.replace(/`([^`]*)`/g, '$1');
    t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
    t = t.replace(/\[([^\]]*)\]\((?:https?:\/\/)[^)]*\)/g, '$1');
    t = t.replace(/https?:\/\/\S+/g, ' ');
    t = t.replace(/<[^>]*>/g, ' '); // 요약문에는 HTML 태그를 남기지 않는다
    t = t.replace(/\s+/g, ' ').trim();
    if (t.length > 115) t = t.slice(0, 112).replace(/\s+\S*$/, '') + '…';
    return t;
  }

  function parseTags(raw) {
    var out = [];
    String(raw == null ? '' : raw).split(/[,\uff0c]/).forEach(function (t) {
      t = String(t).trim().replace(/^#+/, '').trim();
      if (t && out.indexOf(t) === -1) out.push(t);
    });
    return out;
  }

  // front matter + 본문 전체 .md 문자열
  function buildMarkdown(post) {
    var tags = Array.isArray(post.tags) ? post.tags : [];
    var tagStr = tags.length ? '[' + tags.map(yamlTag).join(', ') + ']' : '[]';
    var dateStr = post.date || fmDate(new Date());
    var fm = [
      '---',
      'layout: post',
      'title: ' + yamlStr(post.title),
      'date: ' + dateStr,
      'category: ' + yamlStr(post.category),
      'description: ' + yamlStr(post.description || makeExcerpt(post.body)),
      'tags: ' + tagStr,
      '---',
      ''
    ].join('\n');
    var body = String(post.body || '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
    return fm + '\n' + body + '\n';
  }

  /* ───────────────────────── Base64 (UTF-8) ───────────────────────── */
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function utf8ToBase64(str) {
    var bin;
    try { bin = unescape(encodeURIComponent(String(str))); } catch (e) { bin = String(str); }
    var out = '';
    for (var i = 0; i < bin.length; i += 3) {
      var c1 = bin.charCodeAt(i);
      var has2 = i + 1 < bin.length, has3 = i + 2 < bin.length;
      var c2 = has2 ? bin.charCodeAt(i + 1) : 0;
      var c3 = has3 ? bin.charCodeAt(i + 2) : 0;
      var e1 = c1 >> 2;
      var e2 = ((c1 & 3) << 4) | (c2 >> 4);
      var e3 = ((c2 & 15) << 2) | (c3 >> 6);
      var e4 = c3 & 63;
      out += B64.charAt(e1) + B64.charAt(e2) +
        (has2 ? B64.charAt(e3) : '=') +
        (has3 ? B64.charAt(e4) : '=');
    }
    return out;
  }

  function base64ToUtf8(b64) {
    try {
      var bin = atob(String(b64 || '').replace(/\s+/g, ''));
      try { return decodeURIComponent(escape(bin)); } catch (e) { return bin; }
    } catch (e) {
      return '';
    }
  }

  /* ───────────────────────── 미리보기용 마크다운 → HTML ───────────────────────── */
  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function safeUrl(u) {
    var s = String(u || '').trim();
    if (/^(https?:\/\/|mailto:|\/|#)/i.test(s)) return true;
    return false;
  }

  function localImageHtml(alt, url, block) {
    var id = String(url || '').replace(/^local-img:/i, '');
    var data = getLocalImage(id);
    var a = escHtml(alt || '손필기');
    if (!data) {
      return block
        ? '<div class="sketch-missing">' + a + ' 이미지를 찾을 수 없어요 <span class="sketch-missing-id">(local-img:' + escHtml(id) + ')</span></div>'
        : '<span class="sketch-missing-inline">(' + a + ' 이미지를 찾을 수 없어요)</span>';
    }
    if (block) {
      return '<figure class="sketch-fig"><img src="' + data + '" alt="' + a + '" loading="lazy"></figure>';
    }
    return '<img class="sketch-inline-img" src="' + data + '" alt="' + a + '" loading="lazy">';
  }

  function inlineMd(text) {
    var tokens = [];
    function stash(html) {
      var key = '\u0000T' + tokens.length + '\u0000';
      tokens.push(html);
      return key;
    }

    var s = String(text == null ? '' : text);

    // 1) 인라인 코드 · 수식 보호
    s = s.replace(/`([^`\n]+)`/g, function (m, code) { return stash('<code>' + escHtml(code) + '</code>'); });
    s = s.replace(/\$\$[^\n]*?\$\$/g, function (m) { return stash(escHtml(m)); });
    s = s.replace(/\$([^\n$]+?)\$/g, function (m) { return stash(escHtml(m)); });

    // 2) 나머지 HTML 이스케이프
    s = escHtml(s);

    // 3) 손필기·사진(local-img:<id>) · 이미지 · 링크
    s = s.replace(/!\[([^\]]*)\]\((local-img:[A-Za-z0-9_-]+)\)/g, function (m, alt, url) {
      return stash(localImageHtml(alt, url, false));
    });
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, alt, url) {
      if (!safeUrl(url)) return m;
      return stash('<img alt="' + alt + '" src="' + url + '" loading="lazy">');
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, label, url) {
      if (!safeUrl(url)) return m;
      var ext = /^https?:/i.test(url) ? ' target="_blank" rel="noopener"' : '';
      return stash('<a href="' + url + '"' + ext + '>' + label + '</a>');
    });

    // 4) 맨 URL 자동 링크 (한 줄에 단독이면 미리보기에서 임베드 플레이어로 바뀜)
    s = s.replace(/(^|[\s(>])(https?:\/\/[^\s<]+)/g, function (m, pre, rawUrl) {
      var trail = '';
      var url = rawUrl;
      var hit = /^(.*?)([.,;:!?]+|\)+)$/.exec(rawUrl);
      if (hit && hit[1]) { url = hit[1]; trail = hit[2]; }
      return pre + stash('<a href="' + url + '" target="_blank" rel="noopener">' + url + '</a>') + trail;
    });

    // 5) 굵게 · 기울임
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

    // 6) 보호 토큰 복원
    s = s.replace(/\u0000T(\d+)\u0000/g, function (m, i) { return tokens[+i]; });
    return s;
  }

  function markdownToHtml(src) {
    var lines = String(src == null ? '' : src).replace(/\r\n?/g, '\n').split('\n');
    var out = [];
    var para = [];
    var i = 0;

    function flushPara() {
      if (!para.length) return;
      var text = para.join('\n');
      if (text.trim()) out.push('<p>' + inlineMd(text).replace(/\n/g, '<br>') + '</p>');
      para = [];
    }

    while (i < lines.length) {
      var line = lines[i];

      if (/^\s*$/.test(line)) { flushPara(); i++; continue; }

      // 코드 블록 ```
      if (/^\s*```/.test(line)) {
        flushPara();
        var code = [];
        i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i++; }
        if (i < lines.length) i++;
        out.push('<pre><code>' + escHtml(code.join('\n')) + '</code></pre>');
        continue;
      }

      // 블록 수식 $$ ... $$ (여러 줄)
      var trimmed = line.trim();
      if (trimmed.indexOf('$$') === 0 && trimmed.slice(2).indexOf('$$') === -1) {
        flushPara();
        var math = [line];
        i++;
        while (i < lines.length) {
          math.push(lines[i]);
          if (lines[i].indexOf('$$') !== -1) { i++; break; }
          i++;
        }
        out.push('<div class="math-block">' + escHtml(math.join('\n')) + '</div>');
        continue;
      }

      // 제목
      var hm = /^(#{1,6})\s+(.*)$/.exec(line);
      if (hm) {
        flushPara();
        var lv = hm[1].length;
        out.push('<h' + lv + '>' + inlineMd(hm[2].replace(/\s+#+\s*$/, '')) + '</h' + lv + '>');
        i++;
        continue;
      }

      // 구분선
      if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
        flushPara();
        out.push('<hr>');
        i++;
        continue;
      }

      // 인용
      if (/^\s*>\s?/.test(line)) {
        flushPara();
        var quote = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          quote.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        out.push('<blockquote><p>' + inlineMd(quote.join('\n')).replace(/\n/g, '<br>') + '</p></blockquote>');
        continue;
      }

      // 순서 없는 목록
      if (/^\s*[-*+]\s+/.test(line)) {
        flushPara();
        var items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*+]\s+/, ''));
          i++;
        }
        out.push('<ul>' + items.map(function (it) { return '<li>' + inlineMd(it) + '</li>'; }).join('') + '</ul>');
        continue;
      }

      // 순서 있는 목록
      if (/^\s*\d+[.)]\s+/.test(line)) {
        flushPara();
        var oitems = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          oitems.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
          i++;
        }
        out.push('<ol>' + oitems.map(function (it) { return '<li>' + inlineMd(it) + '</li>'; }).join('') + '</ol>');
        continue;
      }

      // 손필기·사진 이미지가 한 줄 단독으로 있으면 블록 이미지로 렌더
      var blkImg = blockImageFromLine(line);
      if (blkImg) {
        flushPara();
        out.push(blkImg);
        i++;
        continue;
      }

      para.push(line);
      i++;
    }

    flushPara();
    return out.join('\n');
  }

  function blockImageFromLine(line) {
    var m = /^\s*!\[([^\]]*)\]\((local-img:[A-Za-z0-9_-]+)\)\s*$/.exec(line);
    return m ? localImageHtml(m[1], m[2], true) : null;
  }

  /* ───────────────────────── GitHub API ───────────────────────── */
  function ghRequest(url, options, token) {
    var headers = {
      'Authorization': 'Bearer ' + token,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    var opts = { method: (options && options.method) || 'GET', headers: headers, cache: 'no-store' };
    if (options && options.body) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(options.body);
    }
    return fetch(url, opts).then(function (res) {
      return res.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (e) {}
        return { ok: res.ok, status: res.status, data: data };
      });
    });
  }

  function ghError(res) {
    var status = res.status;
    var data = res.data || {};
    var msg;
    if (status === 401) {
      msg = '토큰이 유효하지 않습니다 (401). GitHub 연결 설정에서 토큰을 다시 확인해 주세요.';
    } else if (status === 403) {
      msg = /rate limit/i.test(data.message || '')
        ? 'GitHub 요청 한도를 넘었습니다. 잠시 후 다시 시도해 주세요.'
        : '권한이 없습니다 (403). 토큰에 Contents: Read and write 권한이 있는지 확인해 주세요.';
    } else if (status === 404) {
      msg = '저장소를 찾지 못했습니다 (404). 토큰이 ' + REPO_OWNER + '/' + REPO_NAME + ' 저장소를 선택했는지 확인해 주세요.';
    } else if (status === 409 || status === 422) {
      msg = '파일이 그 사이 바뀌었습니다 (' + status + '). 다시 시도해 주세요.';
    } else {
      msg = 'GitHub 업로드 실패 (' + status + ')' + (data.message ? ' — ' + data.message : '');
    }
    var err = new Error(msg);
    err.status = status;
    err.auth = status === 401;
    return err;
  }

  function contentsPath(filename) {
    return POSTS_DIR + '/' + encodeURIComponent(filename);
  }

  function getExisting(token, filename, ref) {
    var url = API_ROOT + '/contents/' + contentsPath(filename) + (ref ? '?ref=' + encodeURIComponent(REPO_BRANCH) : '');
    return ghRequest(url, { method: 'GET' }, token).then(function (res) {
      if (res.ok) {
        if (res.data && res.data.type && res.data.type !== 'file') {
          var e = new Error('같은 이름의 폴더가 있습니다: ' + filename);
          e.status = 409;
          throw e;
        }
        return { exists: true, sha: res.data && res.data.sha, content: res.data && res.data.content };
      }
      if (res.status === 404) return { exists: false, sha: null };
      throw ghError(res);
    });
  }

  function findFreeFilename(token, filename, start) {
    var base = String(filename || 'post.md').replace(/\.md$/i, '');
    function attempt(i) {
      if (i > 50) return Promise.reject(new Error('같은 이름의 파일이 너무 많습니다. 제목을 바꿔 주세요.'));
      var candidate = base + '-' + i + '.md';
      return getExisting(token, candidate, true).then(function (info) {
        return info.exists ? attempt(i + 1) : candidate;
      });
    }
    return attempt(start || 2);
  }

  function encodePath(p) {
    return String(p || '').split('/').map(function (seg) { return encodeURIComponent(seg); }).join('/');
  }

  // _posts 가 아닌 임의 경로(assets/images/uploads/...)의 현재 상태 조회
  function getExistingPath(token, path) {
    var url = API_ROOT + '/contents/' + encodePath(path) + '?ref=' + encodeURIComponent(REPO_BRANCH);
    return ghRequest(url, { method: 'GET' }, token).then(function (res) {
      if (res.ok) {
        if (res.data && res.data.type && res.data.type !== 'file') {
          var e = new Error('같은 이름의 폴더가 있습니다: ' + path);
          e.status = 409;
          throw e;
        }
        return { exists: true, sha: res.data && res.data.sha, content: res.data && res.data.content };
      }
      if (res.status === 404) return { exists: false, sha: null };
      throw ghError(res);
    });
  }

  // 손필기·사진 같은 바이너리 파일을 Contents API로 올린다(같은 내용이 이미 있으면 재사용)
  function putBinaryFile(token, path, base64, message) {
    function put(sha) {
      var body = { message: sha ? message.replace(/^Add /, 'Update ') : message, content: base64, branch: REPO_BRANCH };
      if (sha) body.sha = sha;
      return ghRequest(API_ROOT + '/contents/' + encodePath(path), { method: 'PUT', body: body }, token)
        .then(function (res) {
          if (res.ok) return { sha: res.data && res.data.content && res.data.content.sha, reused: false };
          throw ghError(res);
        });
    }
    return getExistingPath(token, path).then(function (info) {
      if (info.exists) {
        var remote = String(info.content || '').replace(/\s+/g, '');
        if (remote && remote === base64) return { sha: info.sha, reused: true };
        return put(info.sha).catch(function (err) {
          if (err && (err.status === 409 || err.status === 422)) {
            return getExistingPath(token, path).then(function (info2) {
              return put(info2.exists ? info2.sha : null);
            });
          }
          throw err;
        });
      }
      return put(null);
    });
  }

  function uploadItem(item, token) {
    function currentMarkdown() {
      return buildMarkdown({
        title: item.title,
        date: item.date,
        category: item.category,
        tags: item.tags,
        description: item.description,
        body: item.body
      });
    }

    // 1) 본문이 참조하는 local-img:<id> 를 먼저 uploads/ 로 올리고 본문 경로를 치환
    function uploadImages() {
      if (String(item.body || '').indexOf('local-img:') === -1) return Promise.resolve();
      var ymd = ymdOf(item.date) || ymdOf(fmDate(new Date()));
      var atts = Array.isArray(item.attachments) ? item.attachments.slice() : [];
      var chain = Promise.resolve();
      atts.forEach(function (att) {
        chain = chain.then(function () {
          var marker = 'local-img:' + att.id;
          if (String(item.body || '').indexOf(marker) === -1) return;
          if (!att.dataUrl) {
            var miss = new Error('손필기·사진 이미지를 찾을 수 없어요 (' + marker + '). 그 줄을 지우거나 다시 넣어 주세요.');
            throw miss;
          }
          var ext = att.ext || dataUrlExt(att.dataUrl);
          var name = ymd + '-' + att.id + '.' + ext;
          var path = UPLOADS_DIR + '/' + name;
          var b64 = dataUrlToBase64(att.dataUrl);
          return putBinaryFile(token, path, b64, 'Add image: ' + name).then(function () {
            item.body = String(item.body).split(marker).join('/' + path);
            item.attachments = (item.attachments || []).filter(function (a) { return a.id !== att.id; });
            saveQueue();
            if (hasDom) renderQueue();
          });
        });
      });
      return chain;
    }

    // 2) 치환된 본문으로 _posts/{YYYY-MM-DD}-{slug}.md 업로드
    function putTo(filename, sha) {
      var payload = {
        message: (sha ? 'Update post: ' : 'Add post: ') + String(item.title || '').slice(0, 60),
        content: utf8ToBase64(currentMarkdown()),
        branch: REPO_BRANCH
      };
      if (sha) payload.sha = sha;
      return ghRequest(API_ROOT + '/contents/' + contentsPath(filename), { method: 'PUT', body: payload }, token)
        .then(function (res) {
          if (res.ok) {
            return {
              sha: res.data && res.data.content && res.data.content.sha,
              url: postUrlFromFilename(filename)
            };
          }
          throw ghError(res);
        });
    }

    function createOrUpdate() {
      return getExisting(token, item.filename, true).then(function (info) {
        if (info.exists) {
          if (item.sha || item.recovered) {
            // 이 대기열 항목이 전에 올린 파일 → 최신 sha로 덮어쓰기(수정)
            return putTo(item.filename, info.sha);
          }
          // 업로드 도중에 앱이 닫혀 GitHub에는 이미 올라갔는데 상태가 error로 남은 경우:
          // 원격 파일 내용이 지금 올리려는 글과 똑같으면 이미 성공한 것으로 처리한다.
          if (info.content && base64ToUtf8(info.content) === currentMarkdown()) {
            return Promise.resolve({ sha: info.sha, url: postUrlFromFilename(item.filename) });
          }
          // 다른 글이 같은 파일명을 이미 사용 중 → 겹치지 않는 새 slug(-2, -3 …)로 생성
          return findFreeFilename(token, item.filename, 2).then(function (freeName) {
            item.filename = freeName;
            saveQueue();
            return putTo(freeName, null);
          });
        }
        return putTo(item.filename, null);
      });
    }

    return uploadImages().then(createOrUpdate).catch(function (err) {
      if (err && (err.status === 409 || err.status === 422)) {
        return getExisting(token, item.filename, true).then(function (info2) {
          return putTo(item.filename, info2.exists ? info2.sha : null);
        });
      }
      throw err;
    });
  }

  function flushQueue() {
    if (flushing) return Promise.resolve();
    var token = getToken();
    if (!token) { if (hasDom) updateQueueHint(); return Promise.resolve(); }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { if (hasDom) updateQueueHint(); return Promise.resolve(); }

    var pending = queue.filter(function (it) { return it.status !== 'uploaded'; });
    if (!pending.length) { if (hasDom) updateQueueHint(); return Promise.resolve(); }

    flushing = true;
    if (hasDom) { setFlushBusy(true); updateQueueHint(); }

    var chain = Promise.resolve();
    var stop = false;

    pending.forEach(function (item) {
      chain = chain.then(function () {
        if (stop) return;
        if (findQueueItem(item.id) !== item) return; // 그 사이 대기열에서 삭제됨
        item.status = 'uploading';
        item.error = null;
        saveQueue();
        if (hasDom) renderQueue();
        return uploadItem(item, token).then(function (res) {
          item.status = 'uploaded';
          item.error = null;
          item.sha = res.sha || item.sha || '';
          item.recovered = false;
          item.uploadedUrl = res.url;
          item.attachments = []; // 이미지가 모두 올라가 본문 경로로 바뀌었으므로 임시 보관본을 비운다
          saveQueue();
          if (hasDom) renderQueue();
        }).catch(function (err) {
          item.status = 'error';
          item.error = (err && err.message && (err.status || /손필기·사진/.test(err.message)))
            ? err.message
            : '네트워크에 연결하지 못했습니다. 인터넷이 연결되면 다시 시도해 주세요.';
          saveQueue();
          if (hasDom) renderQueue();
          if (err && err.auth) stop = true;
        });
      });
    });

    return chain.then(function () {
      flushing = false;
      if (hasDom) {
        setFlushBusy(false);
        updateQueueHint();
        if (stop) showNotice('GitHub 토큰을 확인해 주세요. 대기열은 그대로 남아 있습니다.', 'error');
      }
    });
  }

  /* ───────────────────────── 펜 필기 엔진 (삼성노트식 7종 펜·형광펜·지우개, S펜 필압·팜 리젝션·실행취소) ───────────────────────── */
  var editMode = 'type';
  /* 28색 팔레트 (기본 5 · 선명 14 · 파스텔·형광 9) — 미니앱과 완전히 같은 구성·순서 */
  var PEN_COLORS = ['#111827', '#374151', '#6b7280', '#9ca3af', '#ffffff', '#1e3a8a', '#2563eb', '#0ea5e9', '#0d9488', '#16a34a', '#65a30d', '#facc15', '#f97316', '#ef4444', '#f43f5e', '#ec4899', '#9333ea', '#4f46e5', '#8b4513', '#fef08a', '#99f6e4', '#bbf7d0', '#bae6fd', '#ddd6fe', '#fbcfe8', '#fed7aa', '#881337', '#14532d'];
  var RECENT_MAX = 6;
  /* 예전 11색 팔레트에서 저장된 색을 새 28색 팔레트의 같은 색으로 이어 준다 */
  var LEGACY_COLORS = { '#1c1c1e': '#111827', '#636366': '#6b7280', '#dc2626': '#ef4444', '#7c3aed': '#9333ea' };
  var PEN_LABELS = {
    ballpoint: '볼펜', fountain: '만년필', calligraphy: '캘리그라피', pencil: '연필', brush: '붓펜',
    highlighter: '형광펜', eraser: '지우개'
  };
  var PEN_DEFAULT_SIZE = {
    ballpoint: 14, fountain: 18, calligraphy: 32, pencil: 20, brush: 36, highlighter: 55, eraser: 45
  };
  var PEN_SIZE_MIN = 1, PEN_SIZE_MAX = 100;
  var SK = {
    cw: 0, ch: 0, dpr: 1, strokes: [], redo: [], cur: null,
    tool: 'ballpoint', color: PEN_COLORS[0], size: PEN_DEFAULT_SIZE.ballpoint,
    sizes: (function () { var o = {}; for (var k in PEN_DEFAULT_SIZE) o[k] = PEN_DEFAULT_SIZE[k]; return o; })(),
    recent: [],
    paper: 'plain', palm: false,
    pointerId: null, liveOn: false, liveRaf: 0, touchToastAt: 0, lastCaret: null, caretTouched: false,
    photoCaret: null
  };
  var skResizeTimer = null;
  var photoBusy = false;

  function skCanvas() { return $('sketch-canvas'); }
  function skLive() { return $('sketch-live'); }
  function skCtx() { var c = skCanvas(); return c ? c.getContext('2d') : null; }
  function skLCtx() { var c = skLive(); return c ? c.getContext('2d') : null; }
  function skToast(msg, kind) { showNotice(msg, kind || ''); }

  function clampNum(v, a, b) { v = Number(v); if (!isFinite(v)) v = a; return v < a ? a : (v > b ? b : v); }

  /* 슬라이더 값(1~100) → 실제 캔버스 픽셀 기본 굵기 */
  function basePx(tool, size) {
    var v = clampNum(size == null ? 14 : size, PEN_SIZE_MIN, PEN_SIZE_MAX);
    switch (tool) {
      case 'fountain': return 0.8 + v * 0.17;
      case 'calligraphy': return 1.6 + v * 0.32;
      case 'pencil': return 1.0 + v * 0.17;
      case 'brush': return 1.2 + v * 0.34;
      case 'highlighter': return 2.0 + v * 0.36;
      case 'eraser': return 4.0 + v * 0.55;
      case 'ballpoint':
      default: return 1.0 + v * 0.13;
    }
  }

  function parseHex(hex) {
    var h = String(hex == null ? '' : hex).trim();
    if (/^#[0-9a-fA-F]{3}$/.test(h)) h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3];
    if (!/^#[0-9a-fA-F]{6}$/.test(h)) return null;
    return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  }
  function softColor(hex) {
    var c = parseHex(hex) || [250, 204, 21];
    var lum = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    /* 이미 밝은 파스텔·형광 색은 더 흐리지 않고 그대로 — 형광펜에서 맑게 보이도록 */
    var f = lum >= 180 ? 0 : 0.22;
    return 'rgb(' + Math.round(c[0] + (255 - c[0]) * f) + ',' + Math.round(c[1] + (255 - c[1]) * f) + ',' + Math.round(c[2] + (255 - c[2]) * f) + ')';
  }
  function prand(n) {
    var x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  function tracePath(ctx, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    if (pts.length === 1) return;
    if (pts.length === 2) { ctx.lineTo(pts[1].x, pts[1].y); return; }
    for (var i = 1; i < pts.length - 1; i++) {
      var mx = (pts[i].x + pts[i + 1].x) / 2;
      var my = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    var last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
  }

  function drawDot(ctx, pt, r) {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  /* 필압 배율: 만년필 0.35~1.85, 붓펜 0.2~2.4 */
  function penPressureFactor(tool, p) {
    p = clampNum(p == null ? 0.5 : p, 0, 1);
    if (tool === 'fountain') return 0.35 + 1.5 * p;
    if (tool === 'brush') return 0.2 + 2.2 * p;
    return 1;
  }
  function maxPressureFactor(tool) {
    if (tool === 'fountain') return 1.85;
    if (tool === 'brush') return 2.4;
    if (tool === 'calligraphy') return 1.1;
    if (tool === 'pencil') return 1.45;
    return 1;
  }

  /* 만년필·붓펜: 필압에 따라 굵어지는 가변 폭 획 (만년필은 양끝이 매끄럽게 가늘어짐) */
  function drawVariableStroke(ctx, st, tool) {
    var pts = st.pts, n = pts.length;
    var px = basePx(tool, st.size);
    ctx.strokeStyle = st.color;
    ctx.fillStyle = st.color;
    var widths = [];
    for (var i = 0; i < n; i++) {
      var p = clampNum(pts[i].p == null ? 0.5 : pts[i].p, 0, 1);
      var w = px * penPressureFactor(tool, p);
      if (tool === 'fountain') {
        var endDist = Math.min(i, n - 1 - i);
        var taper = endDist >= 2 ? 1 : (endDist === 1 ? 0.72 : 0.45);
        if (n === 1) taper = 0.85;
        w *= taper;
      }
      widths.push(Math.max(0.6, w));
    }
    if (n === 1) { drawDot(ctx, pts[0], widths[0] / 2); return; }
    for (var j = 1; j < n; j++) {
      var prev = pts[j - 1], pt = pts[j];
      ctx.lineWidth = (widths[j - 1] + widths[j]) / 2;
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
    }
  }

  /* 캘리그라피: 40도 납작 펜촉이 지나간 자리를 사다리꼴로 채워 방향별 굵기 차이를 만든다 */
  function drawCalligraphyStroke(ctx, st) {
    var pts = st.pts, n = pts.length;
    var px = basePx('calligraphy', st.size);
    var ang = 40 * Math.PI / 180;
    var nx = Math.cos(ang), ny = Math.sin(ang);
    ctx.strokeStyle = st.color;
    ctx.fillStyle = st.color;
    if (n === 1) {
      var sc0 = 0.85 + 0.25 * clampNum(pts[0].p == null ? 0.5 : pts[0].p, 0, 1);
      var hw0 = px * sc0 / 2;
      ctx.lineWidth = Math.max(1, px * 0.17 * sc0);
      ctx.beginPath();
      ctx.moveTo(pts[0].x - nx * hw0, pts[0].y - ny * hw0);
      ctx.lineTo(pts[0].x + nx * hw0, pts[0].y + ny * hw0);
      ctx.stroke();
      return;
    }
    ctx.beginPath();
    for (var i = 1; i < n; i++) {
      var a = pts[i - 1], b = pts[i];
      var pa = clampNum(a.p == null ? 0.5 : a.p, 0, 1);
      var pb = clampNum(b.p == null ? 0.5 : b.p, 0, 1);
      var ha = px * (0.85 + 0.25 * pa) / 2;
      var hb = px * (0.85 + 0.25 * pb) / 2;
      ctx.moveTo(a.x + nx * ha, a.y + ny * ha);
      ctx.lineTo(a.x - nx * ha, a.y - ny * ha);
      ctx.lineTo(b.x - nx * hb, b.y - ny * hb);
      ctx.lineTo(b.x + nx * hb, b.y + ny * hb);
      ctx.closePath();
    }
    ctx.fill();
    ctx.lineWidth = Math.max(1, px * 0.17);
    ctx.stroke();
  }

  /* 연필: 반투명 흑연 레이어 3겹 + 미세 입자 점 — 가볍게 누르면 연하고 세게 누르면 진하다 */
  function drawPencilStroke(ctx, st) {
    var pts = st.pts, n = pts.length;
    var px = basePx('pencil', st.size);
    ctx.fillStyle = st.color;
    ctx.strokeStyle = st.color;
    if (n === 1) {
      var p0 = clampNum(pts[0].p == null ? 0.5 : pts[0].p, 0, 1);
      var w0 = px * (0.55 + 0.9 * p0);
      for (var l0 = 0; l0 < 3; l0++) {
        var r1 = prand(l0 * 13 + 1), r2 = prand(l0 * 17 + 3);
        ctx.globalAlpha = (0.12 + 0.30 * p0) * (l0 === 0 ? 1 : 0.8);
        ctx.beginPath();
        ctx.arc(pts[0].x + (r1 - 0.5) * w0 * 0.6, pts[0].y + (r2 - 0.5) * w0 * 0.6, Math.max(0.5, w0 * (0.28 + 0.08 * l0)), 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }
    for (var i = 1; i < n; i++) {
      var a = pts[i - 1], b = pts[i];
      var pa = clampNum(a.p == null ? 0.5 : a.p, 0, 1);
      var pb = clampNum(b.p == null ? 0.5 : b.p, 0, 1);
      var pm = (pa + pb) / 2;
      var w = px * (0.55 + 0.9 * pm);
      var baseA = 0.10 + 0.30 * pm;
      for (var l = 0; l < 3; l++) {
        var g1 = prand(i * 7 + l * 31 + 1), g2 = prand(i * 11 + l * 19 + 5);
        var ox = (g1 - 0.5) * w * 0.8;
        var oy = (g2 - 0.5) * w * 0.8;
        ctx.globalAlpha = baseA * (l === 0 ? 1 : 0.78);
        ctx.lineWidth = Math.max(0.6, w * (l === 0 ? 0.62 : 0.36));
        ctx.beginPath();
        ctx.moveTo(a.x + ox, a.y + oy);
        ctx.lineTo(b.x + ox, b.y + oy);
        ctx.stroke();
      }
      for (var k = 0; k < 2; k++) {
        var s1 = prand(i * 23 + k * 71 + 11), s2 = prand(i * 29 + k * 53 + 17);
        var ang2 = s1 * Math.PI * 2;
        var rad = s2 * w * 0.65;
        var mx = a.x + (b.x - a.x) * s1, my = a.y + (b.y - a.y) * s2;
        var sx = mx + Math.cos(ang2) * rad, sy = my + Math.sin(ang2) * rad;
        ctx.globalAlpha = (0.16 + 0.30 * pm) * (0.45 + 0.55 * s2);
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(0.35, w * 0.085 * (0.6 + 0.7 * s1)), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawStroke(ctx, st) {
    var pts = st.pts;
    if (!pts || !pts.length) return;
    var tool = (st.tool === 'pen') ? 'ballpoint' : (st.tool || 'ballpoint');
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (tool === 'eraser') {
      var ew = basePx('eraser', st.size);
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
      ctx.fillStyle = 'rgba(0,0,0,1)';
      if (pts.length === 1) drawDot(ctx, pts[0], ew / 2);
      else { ctx.lineWidth = ew; tracePath(ctx, pts); ctx.stroke(); }
      ctx.restore();
      return;
    }
    if (tool === 'highlighter') {
      var hw = basePx('highlighter', st.size);
      ctx.globalAlpha = 0.36;
      ctx.globalCompositeOperation = 'multiply';
      var hc = softColor(st.color);
      ctx.strokeStyle = hc;
      ctx.fillStyle = hc;
      if (pts.length === 1) drawDot(ctx, pts[0], hw / 2);
      else { ctx.lineWidth = hw; tracePath(ctx, pts); ctx.stroke(); }
      ctx.restore();
      return;
    }
    if (tool === 'calligraphy') { drawCalligraphyStroke(ctx, st); ctx.restore(); return; }
    if (tool === 'pencil') { drawPencilStroke(ctx, st); ctx.restore(); return; }
    if (tool === 'fountain' || tool === 'brush') { drawVariableStroke(ctx, st, tool); ctx.restore(); return; }
    /* 볼펜(기본): 필압 흔들림 없는 균일하고 또렷한 실선 */
    var bw = basePx('ballpoint', st.size);
    ctx.strokeStyle = st.color;
    ctx.fillStyle = st.color;
    if (pts.length === 1) drawDot(ctx, pts[0], bw / 2);
    else { ctx.lineWidth = bw; tracePath(ctx, pts); ctx.stroke(); }
    ctx.restore();
  }

  function clearLive() {
    var lv = skLive(), l = skLCtx();
    if (!lv || !l || !SK.cw) return;
    l.save();
    l.setTransform(1, 0, 0, 1, 0, 0);
    l.clearRect(0, 0, lv.width, lv.height);
    l.restore();
  }

  function redrawAll() {
    var ctx = skCtx();
    if (!ctx || !SK.cw) return;
    ctx.setTransform(SK.dpr, 0, 0, SK.dpr, 0, 0);
    ctx.clearRect(0, 0, SK.cw, SK.ch);
    for (var i = 0; i < SK.strokes.length; i++) drawStroke(ctx, SK.strokes[i]);
    clearLive();
    updateSketchUi();
  }

  function updateSketchUi() {
    var u = $('btn-sk-undo'), r = $('btn-sk-redo'), ins = $('btn-sk-insert');
    if (u) u.setAttribute('aria-disabled', SK.strokes.length ? 'false' : 'true');
    if (r) r.setAttribute('aria-disabled', SK.redo.length ? 'false' : 'true');
    if (ins) ins.setAttribute('aria-disabled', SK.strokes.length ? 'false' : 'true');
  }

  /* ── 펜 도구 UI (종류·색·굵기 + 실시간 미리보기) ── */
  function drawPenPreview() {
    var cv = $('sk-preview');
    if (!cv) return;
    var ctx = cv.getContext ? cv.getContext('2d') : null;
    if (!ctx) return;
    var W = 104, H = 44, S = 2;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width || W * S, cv.height || H * S);
    ctx.setTransform(S, 0, 0, S, 0, 0);
    var tool = SK.tool;
    var pts = [];
    var N = 28; var pad = 10;
    for (var i = 0; i <= N; i++) {
      var t = i / N;
      pts.push({
        x: pad + (W - pad * 2) * t,
        y: H / 2 + Math.sin(t * Math.PI * 2) * 7,
        p: 0.18 + 0.82 * Math.sin(t * Math.PI)
      });
    }
    var st = { tool: tool, color: SK.color, size: SK.size, pts: pts };
    var fullPx = basePx(tool, SK.size) * maxPressureFactor(tool);
    var fit = fullPx > (H - 8) ? (H - 8) / fullPx : 1;
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(fit, fit);
    ctx.translate(-W / 2, -H / 2);
    if (tool === 'eraser') {
      ctx.save();
      ctx.globalAlpha = 0.8;
      ctx.strokeStyle = '#1C1C1E';
      ctx.lineWidth = 12;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pad, H / 2);
      ctx.lineTo(W - pad, H / 2);
      ctx.stroke();
      ctx.restore();
    }
    drawStroke(ctx, st);
    ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  function syncToolUi() {
    var btns = document.querySelectorAll('#sketch-tools [data-tool]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].setAttribute('aria-pressed', btns[i].getAttribute('data-tool') === SK.tool ? 'true' : 'false');
    }
    var lbl = $('sk-pen-label');
    if (lbl) lbl.textContent = PEN_LABELS[SK.tool] || PEN_LABELS.ballpoint;
  }

  function syncColorUi() {
    var sws = document.querySelectorAll('#sketch-tools [data-color]');
    var matched = false;
    for (var i = 0; i < sws.length; i++) {
      var col = String(sws[i].getAttribute('data-color') || '').toLowerCase();
      var on = col === String(SK.color).toLowerCase();
      sws[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      /* 최근 쓴 색 스와치는 선택 표시만 하고, 커스텀(+) 표시는 팔레트 안 색일 때만 해제한다 */
      if (on && !sws[i].classList.contains('sk-recent')) matched = true;
    }
    var wrap = $('sk-custom-wrap'), inp = $('sk-color-custom');
    if (wrap) {
      if (!matched) {
        wrap.classList.add('has-color');
        wrap.style.setProperty('--sw', SK.color);
        var pc = parseHex(SK.color);
        if (pc) {
          var lum = 0.299 * pc[0] + 0.587 * pc[1] + 0.114 * pc[2];
          wrap.style.setProperty('--chk', lum > 150 ? '#1c1c1e' : '#ffffff');
        }
      } else {
        wrap.classList.remove('has-color');
      }
      wrap.setAttribute('aria-pressed', matched ? 'false' : 'true');
    }
    if (inp && /^#[0-9a-fA-F]{6}$/.test(SK.color)) inp.value = SK.color;
  }

  function hexLuminance(hex) {
    var c = parseHex(hex);
    if (!c) return 0;
    return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  }

  function colorName(hex) {
    var h = String(hex || '').toLowerCase();
    var el = document.querySelector('#sk-palette-panel [data-color="' + h + '"]');
    return (el && el.getAttribute('aria-label')) || h;
  }

  function setPaletteOpen(open) {
    var panel = $('sk-palette-panel'), btn = $('btn-sk-palette');
    if (!panel || !btn) return;
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  /* 최근 쓴 색 (최대 RECENT_MAX개, 최신순 · localStorage 'mathlog_sketch_recent') */
  function rememberColor(color) {
    var h = String(color || '').toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(h)) return;
    var next = [h];
    for (var i = 0; i < SK.recent.length; i++) {
      if (String(SK.recent[i]).toLowerCase() !== h) next.push(SK.recent[i]);
    }
    SK.recent = next.slice(0, RECENT_MAX);
    prefSet(SK_PREF.recent, JSON.stringify(SK.recent));
    renderRecentColors();
  }

  function renderRecentColors() {
    var list = $('sk-recent-list'), grp = $('sk-recent-group');
    if (grp) grp.hidden = !SK.recent.length;
    if (!list) return;
    list.innerHTML = '';
    for (var i = 0; i < SK.recent.length; i++) {
      (function (hex) {
        var b = document.createElement('button');
        b.setAttribute('type', 'button');
        b.className = 'sk-swatch sk-recent';
        b.setAttribute('data-color', hex);
        b.setAttribute('aria-label', '최근 색 · ' + colorName(hex));
        b.setAttribute('aria-pressed', 'false');
        b.style.setProperty('--sw', hex);
        b.style.setProperty('--chk', hexLuminance(hex) > 150 ? '#1c1c1e' : '#ffffff');
        b.addEventListener('click', function () {
          setSketchColor(hex);
          var panel = $('sk-palette-panel');
          if (panel && !panel.hidden) setPaletteOpen(false);
        });
        list.appendChild(b);
      })(SK.recent[i]);
    }
    syncColorUi();
  }

  function syncWidthUi() {
    var r = $('sk-width');
    if (r) r.value = String(SK.size);
    var v = $('sk-width-val');
    if (v) v.textContent = String(SK.size);
    drawPenPreview();
  }

  function setSketchTool(tool) {
    if (!PEN_LABELS[tool]) tool = 'ballpoint';
    if (SK.tool && PEN_LABELS[SK.tool] && SK.sizes[SK.tool] != null) SK.sizes[SK.tool] = SK.size;
    SK.tool = tool;
    var sz = SK.sizes[tool];
    if (sz == null) sz = PEN_DEFAULT_SIZE[tool] || 14;
    SK.size = clampNum(sz, PEN_SIZE_MIN, PEN_SIZE_MAX);
    prefSet(SK_PREF.tool, SK.tool);
    prefSet(SK_PREF.size + SK.tool, String(SK.size));
    syncToolUi();
    syncWidthUi();
  }

  function setSketchColor(color, keepRecent) {
    if (!/^#[0-9a-fA-F]{6}$/.test(String(color || ''))) return;
    SK.color = String(color);
    prefSet(SK_PREF.color, SK.color);
    if (!keepRecent) rememberColor(SK.color);
    syncColorUi();
    drawPenPreview();
  }

  function loadSketchPrefs() {
    var t = prefGet(SK_PREF.tool);
    if (t && PEN_LABELS[t]) SK.tool = t;
    var c = prefGet(SK_PREF.color);
    if (c && /^#[0-9a-fA-F]{6}$/.test(c)) SK.color = LEGACY_COLORS[c.toLowerCase()] || c;
    for (var k in PEN_DEFAULT_SIZE) {
      var v = parseInt(prefGet(SK_PREF.size + k), 10);
      if (isFinite(v)) SK.sizes[k] = Math.max(PEN_SIZE_MIN, Math.min(PEN_SIZE_MAX, v));
    }
    SK.size = clampNum(SK.sizes[SK.tool] != null ? SK.sizes[SK.tool] : PEN_DEFAULT_SIZE[SK.tool], PEN_SIZE_MIN, PEN_SIZE_MAX);
    SK.recent = [];
    try {
      var rc = JSON.parse(prefGet(SK_PREF.recent) || '[]');
      if (Object.prototype.toString.call(rc) === '[object Array]') {
        for (var ri = 0; ri < rc.length && SK.recent.length < RECENT_MAX; ri++) {
          var rh = String(rc[ri] || '').toLowerCase();
          if (/^#[0-9a-f]{6}$/.test(rh) && SK.recent.indexOf(rh) < 0) SK.recent.push(rh);
        }
      }
    } catch (e) { SK.recent = []; }
  }

  function ensureSketchSize() {
    var stage = $('sketch-stage');
    var cv = skCanvas(), lv = skLive();
    if (!stage || !cv || !lv) return;
    if (editMode !== 'pen') return;
    var w = Math.round(stage.clientWidth);
    if (w < 40) return;
    var h = Math.round(Math.min(620, Math.max(340, w * 0.78)));
    if (w === SK.cw && h === SK.ch && cv.width > 0) return;
    var oldW = SK.cw, oldH = SK.ch;
    var dprCap = (w * h > 350000) ? 2 : 3;
    var dpr = Math.min(dprCap, Math.max(1, window.devicePixelRatio || 1));
    if (oldW > 0 && oldH > 0 && (oldW !== w || oldH !== h)) {
      var rx = w / oldW, ry = h / oldH;
      for (var i = 0; i < SK.strokes.length; i++) {
        var pts = SK.strokes[i].pts;
        for (var j = 0; j < pts.length; j++) { pts[j].x *= rx; pts[j].y *= ry; }
      }
    }
    SK.cw = w; SK.ch = h; SK.dpr = dpr;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    lv.width = cv.width; lv.height = cv.height;
    cv.style.width = w + 'px'; cv.style.height = h + 'px';
    lv.style.width = w + 'px'; lv.style.height = h + 'px';
    var ctx = cv.getContext('2d'), lctx = lv.getContext('2d');
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (lctx) lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    redrawAll();
  }

  function ptFromEvent(e) {
    var cv = skCanvas();
    var r = cv.getBoundingClientRect();
    var x = e.clientX - r.left;
    var y = e.clientY - r.top;
    if (x < 0) x = 0; if (y < 0) y = 0;
    if (x > SK.cw) x = SK.cw; if (y > SK.ch) y = SK.ch;
    var pr = 0.5;
    if (e.pointerType === 'pen' && typeof e.pressure === 'number' && e.pressure > 0) {
      pr = Math.max(0.05, Math.min(1, e.pressure));
    }
    return { x: x, y: y, p: pr };
  }

  function drawLiveStroke() {
    var lctx = skLCtx();
    if (!lctx || !SK.cur || !SK.cw) return;
    lctx.setTransform(SK.dpr, 0, 0, SK.dpr, 0, 0);
    lctx.clearRect(0, 0, SK.cw, SK.ch);
    drawStroke(lctx, SK.cur);
  }

  function requestLiveStrokeDraw() {
    if (typeof requestAnimationFrame === 'function') {
      if (SK.liveRaf) return;
      SK.liveRaf = requestAnimationFrame(function () {
        SK.liveRaf = 0;
        if (SK.liveOn && SK.cur && SK.cur.tool !== 'eraser') drawLiveStroke();
      });
    } else {
      drawLiveStroke();
    }
  }

  function compositeLive(tool) {
    var ctx = skCtx(), lv = skLive();
    if (!ctx || !lv) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = tool === 'highlighter' ? 'multiply' : 'source-over';
    ctx.drawImage(lv, 0, 0);
    ctx.restore();
    clearLive();
  }

  function eraseSegment(st, prev, pt) {
    var ctx = skCtx();
    if (!ctx) return;
    var ew = basePx('eraser', st.size);
    ctx.save();
    ctx.setTransform(SK.dpr, 0, 0, SK.dpr, 0, 0);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = ew;
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    ctx.restore();
  }

  function onSkDown(e) {
    if (editMode !== 'pen' || !SK.cw) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.pointerType === 'touch' && SK.palm) {
      var now = Date.now();
      if (now - SK.touchToastAt > 4000) {
        SK.touchToastAt = now;
        skToast('S펜 전용 모드예요. 손가락 터치는 그리지 않아요');
      }
      return;
    }
    if (SK.pointerId != null) return;
    if (e.cancelable) e.preventDefault();
    var cf = $('sketch-confirm'); if (cf) cf.hidden = true;
    SK.pointerId = e.pointerId;
    var pt = ptFromEvent(e);
    var st = { tool: SK.tool, color: SK.color, size: SK.size, pts: [pt] };
    SK.strokes.push(st);
    SK.cur = st;
    SK.redo = [];
    updateSketchUi();
    try { skCanvas().setPointerCapture(e.pointerId); } catch (err) {}
    if (st.tool === 'eraser') {
      SK.liveOn = false;
      var ctx = skCtx();
      if (ctx) {
        ctx.save();
        ctx.setTransform(SK.dpr, 0, 0, SK.dpr, 0, 0);
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = 'rgba(0,0,0,1)';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, basePx('eraser', st.size) / 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    } else {
      SK.liveOn = true;
      drawLiveStroke();
    }
  }

  function onSkMove(e) {
    if (SK.pointerId == null || e.pointerId !== SK.pointerId || !SK.cur) return;
    if (e.cancelable) e.preventDefault();
    var pt = ptFromEvent(e);
    var pts = SK.cur.pts;
    var last = pts[pts.length - 1];
    var dx = pt.x - last.x, dy = pt.y - last.y;
    if (dx * dx + dy * dy < 0.36) return;
    pts.push(pt);
    if (SK.cur.tool === 'eraser') {
      eraseSegment(SK.cur, pts[pts.length - 2], pt);
    } else if (SK.liveOn) {
      requestLiveStrokeDraw();
    }
  }

  function onSkUp(e) {
    if (SK.pointerId == null || e.pointerId !== SK.pointerId) return;
    if (SK.cur && SK.cur.tool !== 'eraser' && SK.liveOn) {
      if (SK.liveRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(SK.liveRaf); SK.liveRaf = 0; }
      drawLiveStroke();
      compositeLive(SK.cur.tool);
    }
    SK.liveOn = false;
    SK.liveRaf = 0;
    SK.pointerId = null;
    SK.cur = null;
    try { skCanvas().releasePointerCapture(e.pointerId); } catch (err) {}
    updateSketchUi();
  }

  function sketchUndo() {
    if (!SK.strokes.length) return;
    SK.redo.push(SK.strokes.pop());
    redrawAll();
  }
  function sketchRedo() {
    if (!SK.redo.length) return;
    SK.strokes.push(SK.redo.pop());
    redrawAll();
  }
  function resetSketch() {
    SK.strokes = []; SK.redo = []; SK.cur = null; SK.pointerId = null; SK.liveOn = false;
    if (SK.liveRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(SK.liveRaf); SK.liveRaf = 0; }
    var cf = $('sketch-confirm'); if (cf) cf.hidden = true;
    if (SK.cw) redrawAll(); else updateSketchUi();
  }

  function setEditMode(mode) {
    editMode = (mode === 'pen') ? 'pen' : 'type';
    var isPen = editMode === 'pen';
    var bt = $('btn-mode-type'), bp = $('btn-mode-pen');
    if (bt) bt.setAttribute('aria-pressed', isPen ? 'false' : 'true');
    if (bp) bp.setAttribute('aria-pressed', isPen ? 'true' : 'false');
    var tp = $('type-pane'), sp = $('sketch-pane');
    if (tp) tp.hidden = isPen;
    if (sp) sp.hidden = !isPen;
    if (isPen) {
      var ta = els.body;
      var s0, e0;
      if (SK.caretTouched) {
        s0 = (typeof ta.selectionStart === 'number') ? ta.selectionStart : ta.value.length;
        e0 = (typeof ta.selectionEnd === 'number') ? ta.selectionEnd : s0;
        if (e0 < s0) e0 = s0;
      } else {
        s0 = ta.value.length; e0 = s0;
      }
      SK.lastCaret = { start: s0, end: e0 };
      try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) {}
      var kick = function () { if (editMode === 'pen') ensureSketchSize(); };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(kick); else setTimeout(kick, 30);
      setTimeout(kick, 140);
    } else {
      schedulePreview();
    }
    updateSketchUi();
  }

  /* 현재 속지·눈금을 PNG/JPEG로 내보내기 위한 배경 가이드 */
  function drawPaperGuides(c, w, h, s) {
    if (SK.paper === 'plain') return;
    c.save();
    c.lineWidth = Math.max(1, s);
    if (SK.paper === 'grid') {
      c.strokeStyle = 'rgba(64,98,130,.18)';
      var step = 24 * s;
      c.beginPath();
      for (var x = step; x < w; x += step) { c.moveTo(Math.round(x) + 0.5, 0); c.lineTo(Math.round(x) + 0.5, h); }
      for (var y = step; y < h; y += step) { c.moveTo(0, Math.round(y) + 0.5); c.lineTo(w, Math.round(y) + 0.5); }
      c.stroke();
    } else if (SK.paper === 'lined') {
      c.strokeStyle = 'rgba(64,98,130,.22)';
      var ls = 32 * s;
      c.beginPath();
      for (var yy = ls - s; yy < h; yy += ls) { c.moveTo(0, Math.round(yy) + 0.5); c.lineTo(w, Math.round(yy) + 0.5); }
      c.stroke();
    }
    c.restore();
  }

  function exportSketchDataUrl() {
    var base = skCanvas();
    if (!base || !SK.cw) return null;
    var EW = Math.min(1000, Math.max(480, Math.round(SK.cw * 2)));
    var EH = Math.max(1, Math.round(SK.ch * EW / SK.cw));
    function paint(targetW, targetH) {
      var out = document.createElement('canvas');
      out.width = targetW; out.height = targetH;
      var c = out.getContext('2d');
      if (!c) return null;
      c.fillStyle = '#ffffff';
      c.fillRect(0, 0, targetW, targetH);
      drawPaperGuides(c, targetW, targetH, targetW / SK.cw);
      c.drawImage(base, 0, 0, targetW, targetH);
      return out;
    }
    var out = paint(EW, EH);
    if (!out) return null;
    var url = '';
    try { url = out.toDataURL('image/webp', 0.82); } catch (e) { url = ''; }
    if (!url || url.indexOf('data:image/webp') !== 0) {
      try { url = out.toDataURL('image/jpeg', 0.86); } catch (e) { url = ''; }
    }
    if (!url || !/^data:image\/(png|jpeg|webp);base64,/.test(url)) {
      try { url = out.toDataURL('image/png'); } catch (e) { url = ''; }
    }
    if (!url) return null;
    if (url.length > 1500000) {
      try {
        var sw = Math.min(720, EW), sh = Math.max(1, Math.round(EH * sw / EW));
        var small = paint(sw, sh);
        var u2 = small ? small.toDataURL('image/jpeg', 0.72) : '';
        if (u2 && u2.indexOf('data:image/jpeg') === 0) url = u2;
      } catch (e) {}
    }
    return url;
  }

  function insertSketchIntoBody() {
    if (!SK.strokes.length) { skToast('먼저 캔버스에 필기를 해 주세요'); return; }
    var url = exportSketchDataUrl();
    if (!url) { skToast('필기를 이미지로 만들지 못했어요', 'error'); return; }
    storeLocalImage(url).then(function (id) {
      if (!id) { skToast('저장 공간이 부족해 필기를 넣지 못했어요', 'error'); return; }
      var ta = els.body;
      var start = (SK.lastCaret && typeof SK.lastCaret.start === 'number') ? SK.lastCaret.start : ta.value.length;
      var end = (SK.lastCaret && typeof SK.lastCaret.end === 'number') ? SK.lastCaret.end : start;
      if (end < start) end = start;
      if (start > ta.value.length) start = ta.value.length;
      if (end > ta.value.length) end = ta.value.length;
      var before = ta.value.slice(0, start);
      var after = ta.value.slice(end);
      var marker = '![손필기](local-img:' + id + ')';
      var pre = '';
      var post = '';
      if (before.length && !/\n\n$/.test(before)) pre = /\n$/.test(before) ? '\n' : '\n\n';
      if (after.length && !/^\n\n/.test(after)) post = /^\n/.test(after) ? '\n' : '\n\n';
      ta.value = before + pre + marker + post + after;
      var pos = before.length + pre.length + marker.length;
      SK.lastCaret = { start: pos, end: pos };
      SK.caretTouched = true;
      setEditMode('type');
      try { ta.setSelectionRange(pos, pos); } catch (e) {}
      if (previewTimer) clearTimeout(previewTimer);
      previewTimer = null;
      renderPreview(true);
      scheduleDraft();
      saveDraftNow(true);
      resetSketch();
      skToast('본문에 필기를 넣었어요', 'ok');
    });
  }

  /* ── 사진 첨부 (최대 1000px 자동 리사이즈·압축 후 local-img:<id>로 저장하고 본문에 삽입) ── */
  function photoDims(img) {
    var w = img ? (img.naturalWidth || img.width || 0) : 0;
    var h = img ? (img.naturalHeight || img.height || 0) : 0;
    if (!(w > 0 && h > 0)) return null;
    return { w: w, h: h };
  }

  function encodePhotoImage(img) {
    var d = photoDims(img);
    if (!d) return null;
    var scale = Math.min(1, 1000 / Math.max(d.w, d.h));
    var tw = Math.max(1, Math.round(d.w * scale));
    var th = Math.max(1, Math.round(d.h * scale));
    function paint(w, h) {
      var c = document.createElement('canvas');
      c.width = w; c.height = h;
      var cx = c.getContext ? c.getContext('2d') : null;
      if (!cx) return null;
      try { cx.fillStyle = '#ffffff'; cx.fillRect(0, 0, w, h); } catch (e) {}
      try { cx.drawImage(img, 0, 0, w, h); } catch (e) { return null; }
      return c;
    }
    function toUrl(c, type, q) {
      try { return (c && c.toDataURL && c.toDataURL(type, q)) || ''; } catch (e) { return ''; }
    }
    var c1 = paint(tw, th);
    if (!c1) return null;
    var url = toUrl(c1, 'image/webp', 0.82);
    if (!url || url.indexOf('data:image/webp') !== 0) url = toUrl(c1, 'image/jpeg', 0.85);
    if (!url || !/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(url)) url = toUrl(c1, 'image/png');
    if (!url || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) return null;
    if (url.length > 1500000) {
      var sw = Math.min(720, tw), sh = Math.max(1, Math.round(th * sw / tw));
      var c2 = paint(sw, sh);
      var u2 = toUrl(c2, 'image/jpeg', 0.72);
      if (u2 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(u2)) url = u2;
    }
    return url;
  }

  function capturePhotoCaret() {
    var ta = els.body;
    var len = ta && typeof ta.value === 'string' ? ta.value.length : 0;
    var s = len, e = len;
    if (ta && SK.caretTouched && typeof ta.selectionStart === 'number') {
      s = ta.selectionStart;
      e = (typeof ta.selectionEnd === 'number') ? ta.selectionEnd : s;
    }
    if (s > len) s = len;
    if (e > len) e = len;
    if (e < s) e = s;
    SK.photoCaret = { start: s, end: e };
  }

  function insertPhotoIntoBody(dataUrl) {
    return storeLocalImage(dataUrl).then(function (id) {
      if (!id) { skToast('저장 공간이 부족해 사진을 넣지 못했어요', 'error'); return false; }
      var ta = els.body;
      var c = SK.photoCaret;
      var len = ta.value.length;
      var start = (c && typeof c.start === 'number') ? c.start : len;
      var end = (c && typeof c.end === 'number') ? c.end : start;
      if (start > len) start = len;
      if (end > len) end = len;
      if (end < start) end = start;
      var before = ta.value.slice(0, start);
      var after = ta.value.slice(end);
      var marker = '![사진](local-img:' + id + ')';
      var pre = '';
      var post = '';
      if (before.length && !/\n\n$/.test(before)) pre = /\n$/.test(before) ? '\n' : '\n\n';
      if (after.length && !/^\n\n/.test(after)) post = /^\n/.test(after) ? '\n' : '\n\n';
      ta.value = before + pre + marker + post + after;
      var pos = before.length + pre.length + marker.length;
      SK.lastCaret = { start: pos, end: pos };
      SK.caretTouched = true;
      SK.photoCaret = null;
      try { ta.setSelectionRange(pos, pos); } catch (e) {}
      if (previewTimer) clearTimeout(previewTimer);
      previewTimer = null;
      renderPreview(true);
      scheduleDraft();
      saveDraftNow(true);
      skToast('사진을 본문에 넣었어요', 'ok');
      return true;
    });
  }

  function handlePhotoFile(file) {
    if (!file) return;
    var type = String(file.type || '');
    if (type && type.indexOf('image/') !== 0) {
      skToast('이미지 파일만 넣을 수 있어요', 'error');
      return;
    }
    if (photoBusy) { skToast('사진을 처리하고 있어요'); return; }
    if (typeof FileReader !== 'function') {
      skToast('이 기기에서는 사진을 불러올 수 없어요', 'error');
      return;
    }
    photoBusy = true;
    var reader;
    try { reader = new FileReader(); } catch (e) { photoBusy = false; skToast('사진을 읽지 못했어요', 'error'); return; }
    reader.onerror = function () { photoBusy = false; skToast('사진을 읽지 못했어요', 'error'); };
    reader.onload = function () {
      try {
        var dataUrl = String(reader.result || '');
        var img = new Image();
        img.onload = function () {
          var out = null;
          try { out = encodePhotoImage(img); } catch (e) { out = null; }
          photoBusy = false;
          if (!out) { skToast('사진을 변환하지 못했어요. 다른 사진으로 해 보세요', 'error'); return; }
          insertPhotoIntoBody(out);
        };
        img.onerror = function () {
          photoBusy = false;
          skToast('사진을 열지 못했어요. 다른 사진으로 해 보세요', 'error');
        };
        img.src = dataUrl;
      } catch (err) {
        photoBusy = false;
        skToast('사진을 처리하지 못했어요', 'error');
      }
    };
    try { reader.readAsDataURL(file); }
    catch (e) { photoBusy = false; skToast('사진을 읽지 못했어요', 'error'); }
  }

  function bindExclusive(selector, onPick) {
    var btns = document.querySelectorAll(selector);
    for (var k = 0; k < btns.length; k++) {
      (function (b) {
        b.addEventListener('click', function () {
          var all = document.querySelectorAll(selector);
          for (var q = 0; q < all.length; q++) all[q].setAttribute('aria-pressed', all[q] === b ? 'true' : 'false');
          onPick(b);
        });
      })(btns[k]);
    }
  }

  function syncPalmUi() {
    var palmBtn = $('btn-sk-palm');
    if (palmBtn) palmBtn.setAttribute('aria-pressed', SK.palm ? 'true' : 'false');
    var hint = $('sketch-hint');
    if (hint) hint.textContent = SK.palm
      ? 'S펜 전용 모드: S펜·마우스만 그려지고 손바닥 터치는 무시돼요.'
      : 'S펜·손가락·마우스로 그려요. 펜 종류·색·굵기를 골라 필기해요.';
  }

  function initSketch() {
    if (!els || !$('sketch-stage')) return;

    // 사진 첨부: 버튼 → 숨겨진 파일 입력 → 리사이즈·압축 → local-img:<id> 저장·본문 삽입
    var photoBtn = $('btn-photo'), photoInput = $('photo-input');
    if (photoBtn) photoBtn.addEventListener('click', function () {
      capturePhotoCaret();
      if (photoInput) { try { photoInput.click(); } catch (e) {} }
    });
    if (photoInput) photoInput.addEventListener('change', function () {
      var f = (photoInput.files && photoInput.files[0]) ? photoInput.files[0] : null;
      try { photoInput.value = ''; } catch (e) {}
      if (f) handlePhotoFile(f);
    });

    // 입력 모드 전환 (타자 / 펜 필기)
    var btType = $('btn-mode-type'), btPen = $('btn-mode-pen');
    if (btType) btType.addEventListener('click', function () { if (editMode !== 'type') setEditMode('type'); });
    if (btPen) btPen.addEventListener('click', function () { if (editMode !== 'pen') setEditMode('pen'); });

    loadSketchPrefs();
    renderRecentColors();
    var toolBtns = document.querySelectorAll('#sketch-tools [data-tool]');
    for (var ti = 0; ti < toolBtns.length; ti++) {
      (function (b) {
        b.addEventListener('click', function () { setSketchTool(b.getAttribute('data-tool') || 'ballpoint'); });
      })(toolBtns[ti]);
    }
    var palBtn = $('btn-sk-palette');
    if (palBtn) palBtn.addEventListener('click', function () {
      var panel = $('sk-palette-panel');
      if (panel) setPaletteOpen(panel.hidden);
    });
    var colorBtns = document.querySelectorAll('#sketch-tools [data-color]');
    for (var ci = 0; ci < colorBtns.length; ci++) {
      (function (b) {
        b.addEventListener('click', function () {
          setSketchColor(b.getAttribute('data-color') || PEN_COLORS[0]);
          var panel = $('sk-palette-panel');
          if (panel && !panel.hidden) setPaletteOpen(false);
        });
      })(colorBtns[ci]);
    }
    var customColor = $('sk-color-custom');
    if (customColor) {
      var onCustomColor = function () { setSketchColor(customColor.value, true); };
      var onCustomCommit = function () { setSketchColor(customColor.value); };
      customColor.addEventListener('input', onCustomColor);
      customColor.addEventListener('change', onCustomCommit);
    }
    var widthRange = $('sk-width');
    if (widthRange) {
      widthRange.addEventListener('input', function () {
        var v = parseInt(widthRange.value, 10);
        if (!isFinite(v)) return;
        v = Math.max(PEN_SIZE_MIN, Math.min(PEN_SIZE_MAX, v));
        SK.size = v;
        SK.sizes[SK.tool] = v;
        var valEl = $('sk-width-val');
        if (valEl) valEl.textContent = String(v);
        prefSet(SK_PREF.size + SK.tool, String(v));
        drawPenPreview();
      });
    }
    bindExclusive('#sketch-tools [data-paper]', function (b) {
      SK.paper = b.getAttribute('data-paper') || 'plain';
      var stage = $('sketch-stage');
      if (stage) stage.setAttribute('data-paper', SK.paper);
    });
    syncToolUi();
    syncColorUi();
    syncWidthUi();

    // S펜 전용(팜 리젝션)
    SK.palm = prefGet(LS_SK_PALM) === '1';
    syncPalmUi();
    var palmBtn = $('btn-sk-palm');
    if (palmBtn) palmBtn.addEventListener('click', function () {
      SK.palm = !SK.palm;
      prefSet(LS_SK_PALM, SK.palm ? '1' : '0');
      syncPalmUi();
      skToast(SK.palm ? 'S펜 전용 모드 — 손바닥 터치는 무시해요' : '손가락 터치도 그려요');
    });

    // 필기 캔버스 포인터
    var cv = skCanvas();
    if (cv) {
      cv.addEventListener('pointerdown', onSkDown);
      cv.addEventListener('pointermove', onSkMove);
      cv.addEventListener('pointerup', onSkUp);
      cv.addEventListener('pointercancel', onSkUp);
      cv.addEventListener('touchmove', function (e) { if (e.cancelable) e.preventDefault(); }, { passive: false });
    }
    var stage = $('sketch-stage');
    if (stage) stage.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    var bu = $('btn-sk-undo'), br = $('btn-sk-redo'), bc = $('btn-sk-clear');
    if (bu) bu.addEventListener('click', function () { if (SK.strokes.length) sketchUndo(); });
    if (br) br.addEventListener('click', function () { if (SK.redo.length) sketchRedo(); });
    if (bc) bc.addEventListener('click', function () {
      if (!SK.strokes.length) { skToast('지울 필기가 없어요'); return; }
      var cf = $('sketch-confirm'); if (cf) cf.hidden = false;
    });
    var bcc = $('btn-sk-ccancel'), bcy = $('btn-sk-cyes');
    if (bcc) bcc.addEventListener('click', function () { var cf = $('sketch-confirm'); if (cf) cf.hidden = true; });
    if (bcy) bcy.addEventListener('click', function () {
      var cf = $('sketch-confirm'); if (cf) cf.hidden = true;
      SK.strokes = []; SK.redo = []; SK.cur = null;
      redrawAll();
      skToast('캔버스를 지웠어요');
    });
    var bins = $('btn-sk-insert');
    if (bins) bins.addEventListener('click', insertSketchIntoBody);

    window.addEventListener('resize', function () {
      if (editMode !== 'pen') return;
      if (skResizeTimer) clearTimeout(skResizeTimer);
      skResizeTimer = setTimeout(function () {
        if (editMode === 'pen') ensureSketchSize();
      }, 160);
    });
  }

  /* ───────────────────────── 화면(UI) ───────────────────────── */
  function $(id) { return document.getElementById(id); }

  function cacheEls() {
    els = {
      app: $('write-app'),
      title: $('post-title'),
      category: $('post-category'),
      tags: $('post-tags'),
      body: $('post-body'),
      toolbar: document.querySelector('.math-toolbar'),
      tabs: Array.prototype.slice.call(document.querySelectorAll('.write-tab')),
      preview: $('preview-body'),
      draftStatus: $('draft-status'),
      publishBtn: $('publish-btn'),
      mode: $('write-mode'),
      editCancel: $('edit-cancel'),
      notice: $('write-notice'),
      queueCount: $('queue-count'),
      flushBtn: $('flush-btn'),
      queueHint: $('queue-hint'),
      queueList: $('queue-list'),
      queueEmpty: $('queue-empty'),
      ghBadge: $('gh-badge'),
      ghBadgeText: $('gh-badge-text'),
      ghPanel: $('gh-panel'),
      ghToken: $('gh-token'),
      ghSave: $('gh-save'),
      ghTest: $('gh-test'),
      ghRemove: $('gh-remove'),
      ghSaved: $('gh-saved'),
      ghMsg: $('gh-msg')
    };
  }

  function setCategory(value) {
    var opts = els.category.options;
    for (var i = 0; i < opts.length; i++) {
      if (opts[i].value === value) { els.category.value = value; return; }
    }
  }

  function firstCategory() {
    return els.category.options.length ? els.category.options[0].value : '';
  }

  function showNotice(msg, kind) {
    if (!els || !els.notice) return;
    els.notice.hidden = false;
    els.notice.className = 'write-notice' + (kind ? ' is-' + kind : '');
    els.notice.textContent = msg;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(function () { if (els && els.notice) els.notice.hidden = true; }, 9000);
  }

  function setGhMsg(msg, kind) {
    if (!els || !els.ghMsg) return;
    els.ghMsg.className = 'gh-msg' + (kind ? ' is-' + kind : '');
    els.ghMsg.textContent = msg || '';
  }

  /* ── 미리보기 ── */
  function renderPreview(force) {
    if (!hasDom || !els || !els.preview) return;
    var view = els.app.getAttribute('data-view');
    var mobile = window.matchMedia ? window.matchMedia('(max-width: 899px)').matches : false;
    if (mobile && view !== 'preview' && !force) return;

    var body = els.body.value;
    if (!body.trim()) {
      els.preview.innerHTML = '<p class="preview-empty">본문을 입력하면 여기에 미리보기가 나타납니다.</p>';
      return;
    }

    els.preview.innerHTML = markdownToHtml(body);

    // main.js의 유튜브·스포티파이 임베드 로직 재사용
    try {
      if (window.MathLogEmbeds && typeof window.MathLogEmbeds.renderEmbeds === 'function') {
        window.MathLogEmbeds.renderEmbeds(els.preview);
      }
    } catch (e) {}

    // KaTeX 렌더링 (로컬 번들 — 로드되지 않았으면 조용히 원문 표시)
    try {
      if (typeof window.renderMathInElement === 'function') {
        window.renderMathInElement(els.preview, {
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
    } catch (e) {}
  }

  function schedulePreview() {
    if (previewTimer) clearTimeout(previewTimer);
    previewTimer = setTimeout(function () {
      previewTimer = null;
      if (!composing) renderPreview(false);
    }, 140);
  }

  function setView(view) {
    if (!els || !els.app) return;
    if (view !== 'preview') view = 'write';
    els.app.setAttribute('data-view', view);
    els.tabs.forEach(function (tab) {
      var active = tab.getAttribute('data-view') === view;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    if (view === 'preview') renderPreview(true);
    else if (editMode === 'pen') {
      var kick = function () { if (editMode === 'pen') ensureSketchSize(); };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(kick); else setTimeout(kick, 30);
    }
  }

  /* ── 임시저장 ── */
  function collectDraft() {
    return {
      title: els.title.value,
      category: els.category.value,
      tags: els.tags.value,
      body: els.body.value,
      editingId: editingId,
      updatedAt: Date.now()
    };
  }

  function saveDraftNow(silent) {
    if (!els) return;
    var d = collectDraft();
    var empty = !d.title.trim() && !d.tags.trim() && !d.body.trim() && !d.editingId;
    if (empty) {
      try { localStorage.removeItem(LS_DRAFT); } catch (e) {}
      if (!silent && els.draftStatus) els.draftStatus.textContent = '';
      return;
    }
    var ok = writeJson(LS_DRAFT, d);
    if (!silent && els.draftStatus) {
      if (ok) {
        var t = new Date();
        els.draftStatus.textContent = '임시저장됨 ' + pad2(t.getHours()) + ':' + pad2(t.getMinutes()) + ':' + pad2(t.getSeconds());
      } else {
        els.draftStatus.textContent = '임시저장 실패 (저장 공간 부족)';
      }
    }
  }

  function scheduleDraft() {
    if (draftTimer) clearTimeout(draftTimer);
    draftTimer = setTimeout(function () { draftTimer = null; saveDraftNow(false); }, 350);
  }

  function restoreDraft() {
    var d = readJson(LS_DRAFT, null);
    if (!d || typeof d !== 'object') return;
    if (typeof d.title === 'string') els.title.value = d.title;
    if (typeof d.tags === 'string') els.tags.value = d.tags;
    if (typeof d.body === 'string') els.body.value = d.body;
    if (d.category) setCategory(d.category);
    if (d.editingId && findQueueItem(d.editingId)) editingId = d.editingId;
    if (d.updatedAt) {
      var t = new Date(d.updatedAt);
      if (!isNaN(t.getTime()) && els.draftStatus) {
        els.draftStatus.textContent = '임시저장본 복원 · ' + pad2(t.getHours()) + ':' + pad2(t.getMinutes());
      }
    }
  }

  function clearFormAndDraft() {
    els.title.value = '';
    els.tags.value = '';
    els.body.value = '';
    setCategory(firstCategory());
    editingId = null;
    updateEditUi();
    if (els.draftStatus) els.draftStatus.textContent = '';
    try { localStorage.removeItem(LS_DRAFT); } catch (e) {}
    els.preview.innerHTML = '<p class="preview-empty">본문을 입력하면 여기에 미리보기가 나타납니다.</p>';
    resetSketch();
    SK.caretTouched = false;
    SK.lastCaret = null;
    SK.photoCaret = null;
    setEditMode('type');
  }

  /* ── 편집 모드 ── */
  function updateEditUi() {
    if (!els) return;
    if (els.mode) els.mode.hidden = !editingId;
    if (els.publishBtn) els.publishBtn.textContent = editingId ? '수정 저장' : '게시';
  }

  function startEdit(id) {
    var item = findQueueItem(id);
    if (!item) return;
    els.title.value = item.title || '';
    setCategory(item.category || '');
    els.tags.value = (item.tags || []).join(', ');
    els.body.value = item.body || '';
    if (Array.isArray(item.attachments)) {
      item.attachments.forEach(function (a) {
        if (a && a.id && a.dataUrl && !localImages[a.id]) localImages[a.id] = a.dataUrl;
      });
    }
    editingId = item.id;
    confirmDeleteId = null;
    setEditMode('type');
    updateEditUi();
    saveDraftNow(true);
    schedulePreview();
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { try { window.scrollTo(0, 0); } catch (e2) {} }
    showNotice('대기열 글을 불러왔습니다. 고친 뒤 「수정 저장」을 누르세요.', '');
  }

  function cancelEdit() {
    clearFormAndDraft();
    showNotice('수정을 취소했습니다.', '');
  }

  /* ── 게시 ── */
  function readForm() {
    return {
      title: els.title.value.trim(),
      category: els.category.value,
      tags: parseTags(els.tags.value),
      body: els.body.value
    };
  }

  function queueNotice(kind) {
    var prefix = kind === 'edit' ? '수정한 글을 대기열에 반영했습니다. ' : '대기열에 저장했습니다. ';
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return prefix + '오프라인 상태라 인터넷이 연결되면 자동으로 업로드됩니다.';
    }
    if (!getToken()) {
      return prefix + 'GitHub 연결을 설정하면 자동으로 업로드됩니다.';
    }
    return prefix + '지금 업로드를 시작합니다…';
  }

  function onPublish() {
    var form = readForm();
    if (!form.title) {
      showNotice('제목을 입력해 주세요.', 'error');
      try { els.title.focus(); } catch (e) {}
      return;
    }
    if (!form.body.trim()) {
      showNotice('본문을 입력해 주세요.', 'error');
      try { els.body.focus(); } catch (e) {}
      return;
    }

    var kind = 'new';
    var prevAtts = null;
    if (editingId) {
      var editingItem = findQueueItem(editingId);
      if (editingItem) prevAtts = editingItem.attachments;
    }
    var missingAtts = buildAttachments(form.body, prevAtts).filter(function (a) { return !a.dataUrl; });
    if (missingAtts.length) {
      showNotice('본문의 손필기·사진 이미지를 찾을 수 없어요 (local-img:' + missingAtts[0].id + '). 그 줄을 지우거나 다시 넣은 뒤 게시해 주세요.', 'error');
      return;
    }

    if (editingId) {
      var existing = findQueueItem(editingId);
      if (existing) {
        existing.title = form.title;
        existing.category = form.category;
        existing.tags = form.tags;
        existing.body = form.body;
        existing.attachments = buildAttachments(form.body, existing.attachments);
        existing.error = null;
        existing.status = 'queued';
        // 아직 한 번도 업로드하지 않은 글이면 제목 기준으로 파일명 다시 계산
        if (!existing.sha) existing.filename = buildFilename(existing.date, form.title);
        if (!saveQueue()) {
          showNotice('저장 공간이 부족해 수정한 글을 대기열에 저장하지 못했습니다. 사진·손필기 수를 줄여 주세요.', 'error');
          return;
        }
        renderQueue();
        clearFormAndDraft();
        kind = 'edit';
        showNotice(queueNotice(kind), 'ok');
        maybeFlush();
        return;
      }
      editingId = null;
    }

    var now = new Date();
    var dateStr = fmDate(now);
    var post = {
      id: makeId(),
      title: form.title,
      category: form.category,
      tags: form.tags,
      body: form.body,
      date: dateStr,
      filename: buildFilename(dateStr, form.title),
      status: 'queued',
      error: null,
      createdAt: now.toISOString(),
      uploadedUrl: null,
      sha: ''
    };
    post.attachments = buildAttachments(form.body, null);
    queue.push(post);
    if (!saveQueue()) {
      queue.pop();
      showNotice('저장 공간이 부족해 대기열에 저장하지 못했습니다. 손필기·사진 수를 줄여 주세요.', 'error');
      return;
    }
    renderQueue();
    clearFormAndDraft();
    showNotice(queueNotice(kind), 'ok');
    maybeFlush();
  }

  function maybeFlush() {
    if (!hasDom) return;
    updateQueueHint();
    if (!getToken()) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    flushQueue();
  }

  /* ── 대기열 UI ── */
  function statusLabel(status) {
    return ({ queued: '대기 중', uploading: '업로드 중…', uploaded: '업로드됨', error: '오류' })[status] || status;
  }

  function makeBtn(label, className, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = className;
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }

  function queueHintText() {
    if (!queue.length) return '오프라인에서 게시한 글이 여기에 저장됩니다.';
    if (flushing) return '업로드 중…';
    if (!getToken()) return 'GitHub 연결을 설정하면 대기 중인 글이 자동으로 업로드됩니다.';
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return '오프라인 상태입니다. 인터넷이 연결되면 자동으로 업로드됩니다.';
    var pending = queue.filter(function (it) { return it.status !== 'uploaded'; }).length;
    if (!pending) return '모든 글이 업로드되었습니다.';
    return '대기 중인 글 ' + pending + '개 — 「지금 올리기」로 바로 시도할 수 있습니다.';
  }

  function updateQueueHint() {
    if (!hasDom || !els || !els.queueHint) return;
    els.queueHint.textContent = queueHintText();
  }

  function setFlushBusy(busy) {
    if (!els || !els.flushBtn) return;
    els.flushBtn.disabled = busy || queue.length === 0;
    els.flushBtn.textContent = busy ? '올리는 중…' : '지금 올리기';
  }

  function renderQueue() {
    if (!hasDom || !els || !els.queueList) return;
    var list = els.queueList;
    list.innerHTML = '';
    els.queueCount.textContent = String(queue.length);
    els.queueEmpty.hidden = queue.length !== 0;
    els.flushBtn.disabled = flushing || queue.length === 0;

    queue.slice().reverse().forEach(function (item) {
      var li = document.createElement('li');
      li.className = 'queue-item';
      li.setAttribute('data-id', item.id);
      li.setAttribute('data-status', item.status || 'queued');

      var top = document.createElement('div');
      top.className = 'queue-item-top';
      var h = document.createElement('h3');
      h.className = 'queue-item-title';
      h.textContent = item.title || '(제목 없음)';
      var st = document.createElement('span');
      st.className = 'queue-status';
      st.setAttribute('data-status', item.status || 'queued');
      st.textContent = statusLabel(item.status || 'queued');
      top.appendChild(h);
      top.appendChild(st);
      li.appendChild(top);

      var meta = document.createElement('div');
      meta.className = 'queue-meta';
      var badge = document.createElement('span');
      badge.className = 'badge';
      badge.setAttribute('data-category', item.category || '');
      badge.textContent = item.category || '';
      meta.appendChild(badge);
      var date = document.createElement('span');
      date.className = 'post-date';
      date.textContent = shortDate(item.date);
      meta.appendChild(date);
      var fname = document.createElement('code');
      fname.className = 'queue-filename';
      fname.textContent = item.filename || '';
      meta.appendChild(fname);
      li.appendChild(meta);

      if (item.status === 'uploaded' && item.uploadedUrl) {
        var up = document.createElement('p');
        up.className = 'queue-msg is-uploaded';
        up.appendChild(document.createTextNode('업로드됨 — 1분 내 블로그 반영 · '));
        var a = document.createElement('a');
        a.href = item.uploadedUrl;
        a.target = '_blank';
        a.rel = 'noopener';
        a.textContent = item.uploadedUrl;
        up.appendChild(a);
        li.appendChild(up);
      }
      if (item.status === 'error' && item.error) {
        var errP = document.createElement('p');
        errP.className = 'queue-msg is-error';
        errP.textContent = '⚠ ' + item.error;
        li.appendChild(errP);
      }

      var actions = document.createElement('div');
      actions.className = 'queue-actions';

      if (confirmDeleteId === item.id) {
        var confirm = document.createElement('div');
        confirm.className = 'queue-confirm';
        var qText = document.createElement('span');
        qText.textContent = item.status === 'uploaded'
          ? '대기열에서만 지워집니다. 이미 올라간 글은 블로그에 남습니다.'
          : '이 대기 글을 대기열에서 지울까요?';
        confirm.appendChild(qText);
        confirm.appendChild(makeBtn('삭제', 'queue-btn queue-btn--danger', function () { deleteQueueItem(item.id); }));
        confirm.appendChild(makeBtn('취소', 'queue-btn', function () { confirmDeleteId = null; renderQueue(); }));
        actions.appendChild(confirm);
      } else {
        var busy = item.status === 'uploading';
        var editBtn = makeBtn('수정', 'queue-btn', function () { startEdit(item.id); });
        var delBtn = makeBtn('삭제', 'queue-btn queue-btn--danger', function () { confirmDeleteId = item.id; renderQueue(); });
        var dlBtn = makeBtn('.md 다운로드', 'queue-btn', function () { downloadMd(item); });
        editBtn.disabled = busy;
        delBtn.disabled = busy;
        dlBtn.disabled = busy;
        actions.appendChild(editBtn);
        actions.appendChild(delBtn);
        actions.appendChild(dlBtn);
      }
      li.appendChild(actions);
      list.appendChild(li);
    });

    updateQueueHint();
  }

  function deleteQueueItem(id) {
    queue = queue.filter(function (it) { return it.id !== id; });
    confirmDeleteId = null;
    if (editingId === id) {
      // 수정 중이던 대기 글을 지웠다면, 편집기 내용은 새 글 초안으로 남긴다
      editingId = null;
      updateEditUi();
      saveDraftNow(true);
    }
    saveQueue();
    renderQueue();
    showNotice('대기열에서 삭제했습니다.' + (getToken() ? '' : ''), '');
  }

  function downloadMd(item) {
    try {
      var md = buildMarkdown(item);
      var blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = item.filename || 'post.md';
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        try { URL.revokeObjectURL(url); } catch (e) {}
        if (a.parentNode) a.parentNode.removeChild(a);
      }, 2000);
      showNotice('.md 파일로 내려받았습니다: ' + (item.filename || 'post.md') +
        (/local-img:/.test(String(item.body || ''))
          ? ' — 손필기·사진 이미지는 아직 GitHub에 올라가지 않아 파일 안에 local-img:<id> 표시로 남습니다. 게시하면 이미지도 함께 자동 업로드됩니다.'
          : ''), 'ok');
    } catch (e) {
      showNotice('.md 파일을 만들지 못했습니다.', 'error');
    }
  }

  /* ── GitHub 연결 설정 ── */
  function updateGhUi() {
    if (!hasDom || !els || !els.ghBadge) return;
    var token = getToken();
    var connected = !!token;
    els.ghBadge.classList.toggle('is-connected', connected);
    els.ghBadgeText.textContent = connected ? 'GitHub 연결됨' : 'GitHub 연결';
    if (els.ghSaved) {
      els.ghSaved.textContent = connected ? ('저장된 토큰: ••••' + token.slice(-4)) : '저장된 토큰 없음';
    }
  }

  function openGhPanel(open) {
    if (!els || !els.ghPanel || !els.ghBadge) return;
    els.ghPanel.hidden = !open;
    els.ghBadge.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function onGhSave() {
    var t = els.ghToken.value.trim();
    if (!t) { setGhMsg('토큰을 입력해 주세요.', 'error'); try { els.ghToken.focus(); } catch (e) {} return; }
    if (/\s/.test(t)) { setGhMsg('토큰에 공백이나 줄바꿈이 있습니다. 한 번에 붙여넣어 주세요.', 'error'); return; }
    if (t.length < 20) { setGhMsg('토큰이 너무 짧습니다. GitHub에서 발급한 토큰을 붙여넣어 주세요.', 'error'); return; }
    setToken(t);
    els.ghToken.value = ''; // 저장 후 입력칸에 토큰을 남기지 않는다
    updateGhUi();
    setGhMsg('저장했습니다. 「연결 테스트」로 확인해 보세요.', 'ok');
    maybeFlush();
  }

  function onGhTest() {
    var token = getToken();
    if (!token) { setGhMsg('먼저 토큰을 저장해 주세요.', 'error'); return; }
    els.ghTest.disabled = true;
    var prev = els.ghTest.textContent;
    els.ghTest.textContent = '확인 중…';
    setGhMsg('GitHub에 연결하는 중…', '');
    ghRequest(API_ROOT, { method: 'GET' }, token).then(function (res) {
      if (!res.ok) throw ghError(res);
      var d = res.data || {};
      var name = d.full_name || (REPO_OWNER + '/' + REPO_NAME);
      var warn = '';
      if (d.permissions && d.permissions.push === false) {
        warn = ' — 다만 쓰기 권한이 없어 보입니다. Contents: Read and write 권한을 확인해 주세요.';
      }
      setGhMsg('연결 성공: ' + name + warn, warn ? 'error' : 'ok');
      updateGhUi();
    }).catch(function (err) {
      setGhMsg((err && err.status) ? err.message : '네트워크 오류로 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.', 'error');
    }).then(function () {
      els.ghTest.disabled = false;
      els.ghTest.textContent = prev;
    });
  }

  function onGhRemove() {
    clearToken();
    if (els.ghToken) els.ghToken.value = '';
    updateGhUi();
    setGhMsg('토큰을 삭제했습니다. 대기열에 있는 글은 그대로 남아 있습니다.', 'ok');
    updateQueueHint();
  }

  /* ── 수식 버튼 ── */
  function applyInsertion(type) {
    var ta = els.body;
    var val = ta.value;
    var start = ta.selectionStart;
    var end = ta.selectionEnd;
    if (typeof start !== 'number') { start = val.length; end = val.length; }
    var sel = val.slice(start, end);
    var out = '';
    var cStart = 0;
    var cEnd = 0;

    switch (type) {
      case 'inline':
        if (sel) { out = '$' + sel + '$'; cStart = 1; cEnd = 1 + sel.length; }
        else { out = '$$'; cStart = cEnd = 1; }
        break;
      case 'block':
        if (sel) { out = '\n$$\n' + sel + '\n$$\n'; cStart = 4; cEnd = 4 + sel.length; }
        else { out = '\n$$\n\n$$\n'; cStart = cEnd = 4; }
        break;
      case 'frac':
        if (sel) { out = '\\frac{' + sel + '}{}'; cStart = cEnd = 7 + sel.length; }
        else { out = '\\frac{}{}'; cStart = cEnd = 6; }
        break;
      case 'int':
        out = '\\int_{}^{}' + (sel ? ' ' + sel : '');
        cStart = cEnd = 6; // 첫 번째 중괄호 안
        break;
      case 'sum':
        out = '\\sum_{}^{}' + (sel ? ' ' + sel : '');
        cStart = cEnd = 6;
        break;
      case 'lim':
        out = '\\lim_{x \\to }' + (sel ? ' ' + sel : '');
        cStart = cEnd = out.indexOf('}');
        break;
      case 'sqrt':
        if (sel) { out = '\\sqrt{' + sel + '}'; cStart = 6; cEnd = 6 + sel.length; }
        else { out = '\\sqrt{}'; cStart = cEnd = 6; }
        break;
      case 'pmatrix':
        if (sel) { out = '\\begin{pmatrix}' + sel + '\\end{pmatrix}'; cStart = 15; cEnd = 15 + sel.length; }
        else { out = '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}'; cStart = cEnd = out.length; }
        break;
      default:
        return;
    }

    ta.value = val.slice(0, start) + out + val.slice(end);
    try { ta.focus(); } catch (e) {}
    var ns = start + cStart;
    var ne = start + cEnd;
    try { ta.setSelectionRange(ns, ne); } catch (e) {}
    try { ta.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
  }

  /* ───────────────────────── 이벤트 연결 · 초기화 ───────────────────────── */
  function bindEvents() {
    function onMetaInput() { scheduleDraft(); }
    els.title.addEventListener('input', onMetaInput);
    els.tags.addEventListener('input', onMetaInput);
    els.category.addEventListener('change', function () { scheduleDraft(); });

    els.body.addEventListener('compositionstart', function () { composing = true; });
    els.body.addEventListener('compositionend', function () {
      composing = false;
      scheduleDraft();
      schedulePreview();
    });
    els.body.addEventListener('focus', function () { SK.caretTouched = true; });
    els.body.addEventListener('click', function () { SK.caretTouched = true; });
    els.body.addEventListener('keyup', function () { SK.caretTouched = true; });
    els.body.addEventListener('input', function (e) {
      SK.caretTouched = true;
      if (composing || (e && e.isComposing)) return;
      scheduleDraft();
      schedulePreview();
    });

    if (els.toolbar) {
      els.toolbar.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('.math-btn') : null;
        if (!btn) return;
        var tex = btn.getAttribute('data-tex');
        if (!tex) return; // 사진 버튼 등 수식이 아닌 버튼은 각자 처리
        applyInsertion(tex);
      });
    }

    els.tabs.forEach(function (tab) {
      tab.addEventListener('click', function () { setView(tab.getAttribute('data-view')); });
    });

    els.publishBtn.addEventListener('click', onPublish);
    if (els.editCancel) els.editCancel.addEventListener('click', cancelEdit);

    els.flushBtn.addEventListener('click', function () {
      if (!getToken()) {
        openGhPanel(true);
        showNotice('먼저 GitHub 연결에서 토큰을 저장해 주세요.', 'error');
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        showNotice('오프라인 상태입니다. 인터넷이 연결되면 자동으로 업로드됩니다.', 'error');
        return;
      }
      flushQueue();
    });

    els.ghBadge.addEventListener('click', function () {
      openGhPanel(els.ghPanel.hidden);
    });
    els.ghSave.addEventListener('click', onGhSave);
    els.ghToken.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); onGhSave(); }
    });
    els.ghTest.addEventListener('click', onGhTest);
    els.ghRemove.addEventListener('click', onGhRemove);

    window.addEventListener('online', function () { updateQueueHint(); if (getToken()) flushQueue(); });
    window.addEventListener('offline', function () { renderQueue(); });

    window.addEventListener('pagehide', function () { saveDraftNow(true); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') saveDraftNow(true);
    });

    // KaTeX·main.js가 모두 로드된 뒤 첫 미리보기를 한 번 더 그려 둔다
    window.addEventListener('load', function () {
      if (els && els.body.value.trim()) renderPreview(false);
    });

    initSketch();
  }

  function init() {
    if (!hasDom) return;
    cacheEls();
    if (!els.app) return;
    loadQueue();
    restoreDraft();
    updateEditUi();
    updateGhUi();
    renderQueue();
    bindEvents();
    setFlushBusy(false);
    if (els.body.value.trim()) renderPreview(true);
    else els.preview.innerHTML = '<p class="preview-empty">본문을 입력하면 여기에 미리보기가 나타납니다.</p>';
    maybeFlush();
    // IndexedDB에서 손필기·사진 이미지를 불러온 뒤 미리보기를 다시 그린다
    loadLocalImages().then(function () {
      if (els.body.value.trim()) renderPreview(true);
      if (editMode === 'pen') ensureSketchSize();
    });
  }

  if (hasDom) {
    if (document.readyState === 'complete') init();
    else document.addEventListener('DOMContentLoaded', init);
  }

  /* 로컬 Node/QuickJS 단위 테스트용 (브라우저 전역 오염 없음) */
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      slugify: slugify,
      buildFilename: buildFilename,
      fmDate: fmDate,
      buildMarkdown: buildMarkdown,
      makeExcerpt: makeExcerpt,
      parseTags: parseTags,
      utf8ToBase64: utf8ToBase64,
      markdownToHtml: markdownToHtml,
      inlineMd: inlineMd,
      postUrlFromFilename: postUrlFromFilename,
      slugFromFilename: slugFromFilename
    };
  }
})();
