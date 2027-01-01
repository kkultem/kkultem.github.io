/* ============================================================
   KKULTEM Studio — 「진짜 뒤로가기」 가드 (back-guard.js)
   ------------------------------------------------------------
   · 23개 업종 앱 + studio 홈페이지에 공통으로 들어가는 비침습 플러그인.
   · 브라우저·웹앱(안드로이드 하드웨어/제스처 뒤로가기)에서 뒤로가기
     1번에 웹이 그냥 꺼지지 않도록 히스토리 센티넬(pushState)을 등록한다.
   · popstate 처리 순서:
       ① 열려 있는 모달/오버레이가 있으면 → 가장 위 모달 하나만 닫기
       ② 서브 탭에 있으면 → 첫 번째(홈) 탭으로 복귀
       ③ 첫 화면(모달 없음 + 첫 탭)이면 → 인앱 확인
          「앱을 종료하시겠습니까?」 / EN 「Exit this app?」 (취소 / 종료)
          - [취소]: 모달만 닫고 센티넬 재등록(앱 그대로 유지)
          - [종료]: 실제 history.go(-2) (또는 window.close() 시도)
   · 앱의 로직·데이터·stock-order.js·confirm-guard.js 는 한 줄도 건드리지 않는다.
     (기존 닫기 버튼·탭 버튼을 click() 로 위임하는 방식)
   · KO/EN 자동 전환 (<html lang> 기준).
   ============================================================ */
(function () {
  'use strict';
  if (window.__kbgInstalled) return;
  window.__kbgInstalled = true;

  var path = '';
  try { path = String(location.pathname || ''); } catch (e) {}

  var MODE = '';
  if (/\/studio(?:\/index\.html?)?\/?$/i.test(path)) MODE = 'studio';
  else if (/\/apps\/[a-z0-9_-]+(?:\/|\.html?|$)/i.test(path)) MODE = 'app';
  if (!MODE) return;

  /* ------------------------------------------------------------
     히스토리 센티넬
     · 앱 엔트리 바로 위에 같은 문서 엔트리를 하나 쌓는다.
       [이전 페이지] [앱 기본 엔트리] [센티넬]  ← 현재
     · 뒤로가기 → 센티넬이 사라지고 앱 기본 엔트리로 내려오며 popstate 발생
       (같은 문서라 웹이 꺼지지 않음) → 처리 후 센티넬을 다시 쌓는다.
     · [종료] → 센티넬 + 기본 엔트리를 건너뛰어 이전 페이지로 history.go(-2)
   ------------------------------------------------------------ */
  var baseK = 1;      /* 앱 기본 엔트리에서 '앱 이전 페이지'까지 칸 수 (보통 1) */
  var exiting = false;

  function pushSentinel() {
    try { history.pushState({ __kbg: 1, k: baseK + 1 }, '', location.href); } catch (e) {}
  }

  function boot() {
    var st = null;
    try { st = history.state; } catch (e) {}
    if (st && st.__kbg) {
      /* 센티넬 엔트리 위에서 새로고침된 경우: 지금 엔트리를 기본 엔트리로 바꾼다 */
      baseK = (typeof st.k === 'number' && st.k >= 2) ? st.k : 2;
    } else {
      baseK = 1;
    }
    try { history.replaceState({ __kbgBase: 1, k: baseK }, '', location.href); } catch (e) {}
    pushSentinel();
  }

  /* ------------------------------------------------------------
     유틸
   ------------------------------------------------------------ */
  function isEn() {
    var l = '';
    try { l = String(document.documentElement.lang || '').toLowerCase(); } catch (e) {}
    return l.indexOf('en') === 0;
  }

  function safeClick(el) {
    if (!el) return false;
    try { el.click(); return true; } catch (e) { return false; }
  }

  function isShown(el) {
    if (!el || !el.isConnected) return false;
    var p = el;
    while (p && p.nodeType === 1) {
      if (p.hidden) return false;
      if (p.getAttribute && p.getAttribute('aria-hidden') === 'true') return false;
      p = p.parentElement;
    }
    if (el.classList && (el.classList.contains('hide') || el.classList.contains('hidden'))) return false;
    try {
      var cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
    } catch (e) {}
    try {
      if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) return false;
    } catch (e) {}
    return true;
  }

  /* ------------------------------------------------------------
     모달/오버레이 레이어 — 가장 위(z-index)에 있는 것부터
   ------------------------------------------------------------ */
  var APP_LAYERS = [
    /* 1) 클라우드 동기화·백업 모달 (#ksOverlay, z 9999) */
    function () {
      var ov = document.getElementById('ksOverlay');
      if (!isShown(ov)) return false;
      var btn = ov.querySelector('[data-ks="close"]') || ov.querySelector('.ks-close');
      return btn ? safeClick(btn) : false;
    },
    /* 2) 인앱 확인 가드 (#kcgOverlay, z 1900) → [취소] */
    function () {
      var ov = document.getElementById('kcgOverlay');
      if (!isShown(ov)) return false;
      var c = document.getElementById('kcgCancel');
      return c ? safeClick(c) : false;
    },
    /* 3) 재고·발주 하위 대화상자 (.kso-subwrap, z 1700) → 취소/닫기 */
    function () {
      var sub = document.querySelector('#ksoModal .kso-subwrap');
      if (!isShown(sub)) return false;
      var btn = sub.querySelector('[data-kso-act="confirm-cancel"]') || sub.querySelector('[data-kso-act="sub-close"]');
      if (btn) return safeClick(btn);
      return safeClick(sub);
    },
    /* 4) 재고·발주 모달 (#ksoModal, z 1600) → 닫기(×) */
    function () {
      var m = document.getElementById('ksoModal');
      if (!m || m.hidden || !m.firstElementChild) return false;
      var btn = m.querySelector('[data-kso-act="close"]');
      return btn ? safeClick(btn) : false;
    },
    /* 5) 가이드 사진 확대 (#gLightbox, z 200) */
    function () {
      var lb = document.getElementById('gLightbox');
      if (!isShown(lb)) return false;
      return safeClick(lb);
    },
    /* 6) 앱 자체 모달 (#modalRoot .overlay, z 100) → 닫기 */
    function () {
      var root = document.getElementById('modalRoot');
      if (!root || !root.firstElementChild) return false;
      var ov = root.querySelector('.overlay');
      var box = ov || root.querySelector('.modal[role="dialog"]');
      if (!isShown(box)) return false;
      var btn = box.querySelector('[data-act="modal-close"]') || box.querySelector('.m-close') || box.querySelector('[data-act="overlay-close"]');
      if (btn && !btn.disabled) return safeClick(btn);
      return false;
    }
  ];

  function closeStudioLayer() {
    /* .pq-modal — DOM 순서상 뒤쪽(가장 위)에 그려진 것부터 */
    var modals = document.querySelectorAll('.pq-modal');
    for (var i = modals.length - 1; i >= 0; i--) {
      var m = modals[i];
      if (!isShown(m)) continue;
      var btn = m.querySelector('[data-app-close],[data-pq-close],[data-vg-close],[data-relay-close],[data-auth-close],[data-my-close],[data-cancel-close]');
      if (btn) return safeClick(btn);
    }
    /* 24시간 상담 패널 */
    var chat = document.getElementById('chatPanel');
    if (isShown(chat)) {
      var c = document.getElementById('chatClose');
      if (c) return safeClick(c);
    }
    return false;
  }

  function closeTopLayer() {
    if (MODE === 'studio') return closeStudioLayer();
    for (var i = 0; i < APP_LAYERS.length; i++) {
      try { if (APP_LAYERS[i]()) return true; } catch (e) {}
    }
    return false;
  }

  /* ------------------------------------------------------------
     서브 탭 → 첫 번째(홈) 탭 복귀
   ------------------------------------------------------------ */
  function goFirstTab() {
    if (MODE === 'studio') {
      var cur = document.querySelector('.tab-btn[aria-selected="true"]');
      var first = document.getElementById('tab-home') || document.querySelector('.tabs .tab-btn[data-tab]');
      if (!first) return false;
      if (cur === first) return false;
      return safeClick(first);
    }
    var nav = document.querySelector('nav.tabs') || document.querySelector('.tabs');
    if (!nav) return false;
    var tabs = nav.querySelectorAll('.tab[data-act="tab"]');
    if (!tabs.length) tabs = nav.querySelectorAll('[role="tab"]');
    if (!tabs.length) return false;
    var firstT = tabs[0];
    var active = null;
    for (var i = 0; i < tabs.length; i++) {
      var t = tabs[i];
      if (t.classList.contains('on') || t.getAttribute('aria-selected') === 'true') { active = t; break; }
    }
    if (!active) return false;
    if (active === firstT) return false;
    return safeClick(firstT);
  }

  /* ------------------------------------------------------------
     「앱을 종료하시겠습니까?」 인앱 확인 모달
   ------------------------------------------------------------ */
  var STYLE = ''
    + '#kbgOverlay{position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:20px 16px calc(20px + env(safe-area-inset-bottom,0px));-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px);font-family:inherit}'
    + '#kbgOverlay[hidden]{display:none !important}'
    + '.kbg-card{width:100%;max-width:400px;background:var(--surface,#fff);color:var(--ink,#0f172a);border-radius:20px;padding:22px 18px 16px;box-shadow:0 24px 60px -18px rgba(15,23,42,.55);text-align:left;box-sizing:border-box;animation:kbg-pop .16s ease-out}'
    + '@keyframes kbg-pop{from{opacity:.5;transform:scale(.96)}to{opacity:1;transform:none}}'
    + '.kbg-ico{width:40px;height:40px;border-radius:12px;display:grid;place-items:center;font-size:20px;margin-bottom:10px;background:var(--brand-soft,#eef2ff);color:var(--brand,#4f46e5)}'
    + '.kbg-title{margin:0;font-size:17px;font-weight:800;letter-spacing:-.02em;line-height:1.35;word-break:keep-all}'
    + '.kbg-sub{margin:6px 0 0;font-size:13px;font-weight:600;line-height:1.5;color:var(--ink2,#475569);word-break:keep-all}'
    + '.kbg-acts{display:flex;gap:8px;margin-top:18px}'
    + '.kbg-btn{flex:1;min-width:0;min-height:46px;padding:0 12px;border-radius:12px;border:1.2px solid transparent;font-family:inherit;font-size:14.5px;font-weight:800;cursor:pointer;white-space:nowrap}'
    + '.kbg-btn:active{transform:scale(.98)}'
    + '.kbg-cancel{background:#fff;border-color:#d7dde8;color:var(--ink2,#334155)}'
    + '.kbg-exit{background:var(--brand,#4f46e5);color:#fff}'
    + '@media(max-width:360px){.kbg-card{padding:18px 14px 13px}.kbg-btn{font-size:13.5px;min-height:44px}}';

  var exitEl = null, exitTitle = null, exitSub = null, exitCancel = null, exitOk = null, lastFocus = null;

  function ensureExit() {
    if (exitEl) return;
    if (!document.head && !document.documentElement) return;
    if (!document.getElementById('kbgStyle')) {
      var st = document.createElement('style');
      st.id = 'kbgStyle';
      st.textContent = STYLE;
      (document.head || document.documentElement).appendChild(st);
    }
    var ov = document.createElement('div');
    ov.id = 'kbgOverlay';
    ov.hidden = true;
    ov.innerHTML = ''
      + '<div class="kbg-card" role="alertdialog" aria-modal="true" aria-labelledby="kbgTitle" aria-describedby="kbgSub">'
      +   '<div class="kbg-ico" aria-hidden="true">👋</div>'
      +   '<h3 class="kbg-title" id="kbgTitle"></h3>'
      +   '<p class="kbg-sub" id="kbgSub"></p>'
      +   '<div class="kbg-acts">'
      +     '<button type="button" class="kbg-btn kbg-cancel" id="kbgCancel"></button>'
      +     '<button type="button" class="kbg-btn kbg-exit" id="kbgExit"></button>'
      +   '</div>'
      + '</div>';
    ov.addEventListener('click', function (e) {
      if (e.target === ov) { hideExit(); return; }
      var t = (e.target && e.target.closest) ? e.target.closest('button') : null;
      if (!t) return;
      if (t.id === 'kbgCancel') hideExit();
      else if (t.id === 'kbgExit') leave();
    });
    (document.body || document.documentElement).appendChild(ov);
    exitEl = ov;
    exitTitle = ov.querySelector('#kbgTitle');
    exitSub = ov.querySelector('#kbgSub');
    exitCancel = ov.querySelector('#kbgCancel');
    exitOk = ov.querySelector('#kbgExit');
  }

  function exitIsOpen() { return !!(exitEl && !exitEl.hidden); }

  function showExit() {
    if (!document.body) return;
    ensureExit();
    if (!exitEl) return;
    var en = isEn();
    exitTitle.textContent = en ? 'Exit this app?' : '앱을 종료하시겠습니까?';
    exitSub.textContent = en ? 'Your saved data stays just as it is.' : '저장한 내용은 그대로 남아 있어요.';
    exitCancel.textContent = en ? 'Cancel' : '취소';
    exitOk.textContent = en ? 'Exit' : '종료';
    lastFocus = document.activeElement;
    exitEl.hidden = false;
    try { exitCancel.focus({ preventScroll: true }); } catch (e) {}
  }

  function hideExit() {
    if (!exitEl || exitEl.hidden) return;
    exitEl.hidden = true;
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus({ preventScroll: true }); } catch (e) {} }
    lastFocus = null;
  }

  function leave() {
    hideExit();
    var k = baseK + 1;
    var can = false;
    try { can = history.length > k; } catch (e) {}
    if (can) {
      exiting = true;
      try { history.go(-k); } catch (e) {}
      /* 갈 곳이 없어 그대로 남으면(드묾) 창 닫기 시도 후 가드 복구 */
      setTimeout(function () {
        if (document.hidden) return;
        try { window.close(); } catch (e) {}
        setTimeout(function () { if (!document.hidden) exiting = false; }, 260);
      }, 420);
    } else {
      try { window.close(); } catch (e) {}
      setTimeout(function () { if (!document.hidden) exiting = false; }, 260);
    }
  }

  /* ------------------------------------------------------------
     popstate 처리
     · 페이지가 window.__kbgPopHook(e) 를 등록했으면 먼저 물어본다.
       - 'handled' : 페이지가 직접 처리(예: 스튜디오 채팅창만 닫기) → 센티넬만 다시 쌓고 끝
       - 그 외('' · undefined) : 기존 가드 로직 그대로
   ------------------------------------------------------------ */
  function onPop(e) {
    if (exiting) return;
    if (typeof window.__kbgPopHook === 'function') {
      var hookRes = '';
      try { hookRes = window.__kbgPopHook(e) || ''; } catch (e2) { hookRes = ''; }
      if (hookRes === 'handled') { pushSentinel(); return; }
    }
    try {
      if (exitIsOpen()) hideExit();                 /* 종료 확인 중 뒤로가기 = 취소 */
      else if (closeTopLayer()) { /* 모달 하나 닫음 */ }
      else if (goFirstTab()) { /* 첫 탭으로 복귀 */ }
      else showExit();                              /* 첫 화면 → 종료 확인 */
    } catch (e) {}
    pushSentinel();
  }

  window.addEventListener('popstate', onPop);

  document.addEventListener('keydown', function (e) {
    if (!exitIsOpen()) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      e.stopPropagation();
      hideExit();
    }
  }, true);

  boot();
  window.__kbgReady = true;
})();
