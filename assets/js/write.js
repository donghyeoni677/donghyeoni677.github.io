/* 수학, 전자공학 그리고 일상 — /write/ 오프라인 글쓰기 + GitHub 자동 업로드
 *
 * - 작성 중 내용은 localStorage 'mathlog_draft_v1'에 자동 임시저장 (앱을 닫았다 열어도 복원)
 * - 「게시」한 글은 localStorage 'mathlog_queue_v1' 대기열에 저장하고,
 *   온라인 + GitHub 토큰이 있으면 Contents API로 _posts/{YYYY-MM-DD}-{slug}.md 에 자동 업로드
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
  var SITE_ORIGIN = 'https://donghyeoni677.github.io';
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
  function saveQueue() { writeJson(LS_QUEUE, queue); }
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

    // 3) 이미지 · 링크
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

      para.push(line);
      i++;
    }

    flushPara();
    return out.join('\n');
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

  function uploadItem(item, token) {
    var content = utf8ToBase64(buildMarkdown(item));

    function putTo(filename, sha) {
      var payload = {
        message: (sha ? 'Update post: ' : 'Add post: ') + String(item.title || '').slice(0, 60),
        content: content,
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
          if (info.content && base64ToUtf8(info.content) === buildMarkdown(item)) {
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

    return createOrUpdate().catch(function (err) {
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
          saveQueue();
          if (hasDom) renderQueue();
        }).catch(function (err) {
          item.status = 'error';
          item.error = (err && err.status && err.message)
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
    editingId = item.id;
    confirmDeleteId = null;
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

    if (editingId) {
      var existing = findQueueItem(editingId);
      if (existing) {
        existing.title = form.title;
        existing.category = form.category;
        existing.tags = form.tags;
        existing.body = form.body;
        existing.error = null;
        existing.status = 'queued';
        // 아직 한 번도 업로드하지 않은 글이면 제목 기준으로 파일명 다시 계산
        if (!existing.sha) existing.filename = buildFilename(existing.date, form.title);
        saveQueue();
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
    queue.push(post);
    saveQueue();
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
      showNotice('.md 파일로 내려받았습니다: ' + (item.filename || 'post.md'), 'ok');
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
    els.body.addEventListener('input', function (e) {
      if (composing || (e && e.isComposing)) return;
      scheduleDraft();
      schedulePreview();
    });

    if (els.toolbar) {
      els.toolbar.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('.math-btn') : null;
        if (!btn) return;
        applyInsertion(btn.getAttribute('data-tex'));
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
