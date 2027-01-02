/* ============================================================
   만능실장 — 회원 전용 게이트 (studio-gate.js)
   · 로그인된 Studio 회원 세션(localStorage 'kkultem.studio.auth')이 있을 때만
     앱 화면과 ?demo=1 샘플 화면을 연다.
   · 토큰이 없거나 서버 확인(studio-auth ?action=me)이 실패하면
     앱 UI·샘플 데이터를 숨기고 Studio 로그인 안내 화면만 보여준다.
   · 2027-01-02 구독 전용 — plan 'member'(구독 전) 일반회원은
     만능실장에서 월 3,900원 구독을 시작하라는 안내 화면을 보여준다.
     단, 운영자·테스트 이메일(wjdeo8888@naver.com · wjdeo8288@gmail.com · wls0230@naver.com)은
     구독 전(member)이어도 모든 앱을 항상 열 수 있다.
   · 앱은 window.KK_STUDIO_GATE.whenOpen(fn) 으로 첫 렌더를 미룬다.
   · 이 스크립트는 다른 shared 스크립트보다 먼저, body 맨 앞에서 실행한다.
   ============================================================ */
(function () {
  'use strict';
  if (window.KK_STUDIO_GATE) return;

  var AUTH_API = 'https://mathon-web.vercel.app/api/studio-auth?action=me';
  var TOKEN_KEY = 'kkultem.studio.auth';
  var STUDIO_URL = 'https://kkultem.github.io/studio/';
  var VERIFY_TIMEOUT_MS = 12000;
  /* 2027-01-02 구독 전용 — 운영자·테스트 계정은 구독 전(member)이어도 23개 앱을 항상 연다 */
  var OPERATOR_EMAILS = ['wjdeo8888@naver.com', 'wjdeo8288@gmail.com', 'wls0230@naver.com'];

  var state = 'checking'; /* checking | open | locked */
  var callbacks = [];
  var overlay = null;
  var root = document.documentElement;

  var CSS = ''
    + 'html.kk-gate-on body>*:not(#kkGateOverlay){display:none!important}'
    + 'html.kk-gate-on,html.kk-gate-on body{overflow:hidden!important}'
    + '#kkGateOverlay{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:24px 18px;box-sizing:border-box;background:#f5f3ee;color:#1c1917;font-family:"Pretendard Variable",Pretendard,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased;text-align:left}'
    + '#kkGateOverlay *{box-sizing:border-box}'
    + '#kkGateOverlay .kg-card{width:100%;max-width:380px;background:#fff;border:1px solid #e7e2d8;border-radius:22px;padding:26px 22px 20px;text-align:center;box-shadow:0 18px 48px -26px rgba(28,25,23,.4)}'
    + '#kkGateOverlay .kg-logo{width:52px;height:52px;margin:0 auto 14px;border-radius:16px;background:#4f46e5;color:#fff;display:grid;place-items:center;font-weight:800;font-size:22px;letter-spacing:-.02em}'
    + '#kkGateOverlay .kg-title{font-family:inherit;font-size:19px;font-weight:800;letter-spacing:-.02em;line-height:1.3;margin:0 0 8px}'
    + '#kkGateOverlay .kg-text{font-family:inherit;font-size:13.5px;line-height:1.62;color:#57534e;font-weight:600;margin:0 0 18px;word-break:keep-all}'
    + '#kkGateOverlay .kg-btn{font-family:inherit;display:flex;align-items:center;justify-content:center;width:100%;min-height:48px;border-radius:13px;background:#4f46e5;color:#fff;font-weight:800;font-size:14.5px;text-decoration:none}'
    + '#kkGateOverlay .kg-retry{display:block;width:100%;margin-top:8px;min-height:42px;border-radius:12px;border:1px solid #e2ddd2;background:#fff;color:#57534e;font-weight:800;font-size:13px;font-family:inherit;cursor:pointer}'
    + '#kkGateOverlay .kg-note{font-family:inherit;font-size:11.5px;color:#a8a29e;margin-top:12px;font-weight:600;line-height:1.5}'
    + '#kkGateOverlay .kg-spin{width:26px;height:26px;border-radius:50%;border:3px solid #e0e7ff;border-top-color:#4f46e5;margin:8px auto 14px;animation:kgspin .8s linear infinite}'
    + '@keyframes kgspin{to{transform:rotate(360deg)}}';

  function isEn() {
    try {
      var q = new URLSearchParams(location.search).get('lang');
      if (q === 'en') return true;
      if (q === 'ko') return false;
    } catch (e) {}
    try { return String(navigator.language || 'ko').toLowerCase().indexOf('ko') !== 0; } catch (e) { return false; }
  }

  function readToken() {
    try { return String(localStorage.getItem(TOKEN_KEY) || '').trim(); } catch (e) { return ''; }
  }

  function ensureOverlay() {
    if (overlay) return overlay;
    try {
      if (!document.getElementById('kkGateStyle')) {
        var st = document.createElement('style');
        st.id = 'kkGateStyle';
        st.textContent = CSS;
        document.head.appendChild(st);
      }
      overlay = document.createElement('div');
      overlay.id = 'kkGateOverlay';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      document.body.appendChild(overlay);
    } catch (e) {}
    return overlay;
  }

  function showChecking() {
    var o = ensureOverlay(); if (!o) return;
    var en = isEn();
    o.innerHTML = '<div class="kg-card"><div class="kg-logo" style="font-size:16px">만능</div><div class="kg-spin"></div>'
      + '<p class="kg-text" style="margin-bottom:0">' + (en ? 'Checking membership…' : '회원 확인 중…') + '</p></div>';
  }

  function showLocked(canRetry) {
    var o = ensureOverlay(); if (!o) return;
    var en = isEn();
    var title = en ? 'Manneung Manager members only' : '만능실장 회원 전용';
    var text = en ? 'Please sign in to Manneung Manager to open this app.' : '로그인한 만능실장 회원만 앱을 열 수 있어요.';
    var btn = en ? 'Go to Manneung Manager sign-in →' : '만능실장 로그인하러 가기 →';
    var note = en ? 'Sign in, then open the app again from Manneung Manager.' : '로그인한 뒤 만능실장에서 앱을 다시 열어 주세요.';
    var retry = canRetry ? ('<button type="button" class="kg-retry" id="kgRetryBtn">' + (en ? 'Check again' : '다시 확인') + '</button>') : '';
    o.innerHTML = '<div class="kg-card"><div class="kg-logo" style="font-size:16px">만능</div>'
      + '<h1 class="kg-title">' + title + '</h1>'
      + '<p class="kg-text">' + text + '</p>'
      + '<a class="kg-btn" href="' + STUDIO_URL + '">' + btn + '</a>'
      + retry
      + '<div class="kg-note">' + note + '</div></div>';
    if (canRetry) {
      try {
        var rb = document.getElementById('kgRetryBtn');
        if (rb) rb.addEventListener('click', function () { try { location.reload(); } catch (e) {} });
      } catch (e) {}
    }
  }

  /* 로그인은 됐지만 아직 구독하지 않은 일반회원(member) — 만능실장에서 월 3,900원 구독을 시작하라고 안내 */
  function showTrialNeeded() {
    var o = ensureOverlay(); if (!o) return;
    var en = isEn();
    var title = en ? 'Subscribe to open this app' : '월 3,900원 구독 후 이용할 수 있어요';
    var text = en
      ? 'Go back to Manneung Manager and start your subscription for this app — $2.9/mo · No contract · Cancel anytime.'
      : '만능실장으로 돌아가 이 앱의 월 3,900원 구독을 시작해 주세요. 약정 없음 · 언제든 해지 가능해요.';
    var btn = en ? 'Start your subscription in Manneung Manager →' : '만능실장에서 구독 시작하기 →';
    var note = en
      ? 'Once subscribed, open the app again from Manneung Manager.'
      : '구독을 시작한 뒤 만능실장에서 앱을 다시 열어 주세요. 약정 없음 · 언제든 해지 가능해요.';
    o.innerHTML = '<div class="kg-card"><div class="kg-logo" style="font-size:16px">만능</div>'
      + '<h1 class="kg-title">' + title + '</h1>'
      + '<p class="kg-text">' + text + '</p>'
      + '<a class="kg-btn" href="' + STUDIO_URL + '">' + btn + '</a>'
      + '<div class="kg-note">' + note + '</div></div>';
  }

  function open() {
    if (state === 'open') return;
    state = 'open';
    try { root.classList.remove('kk-gate-on'); } catch (e) {}
    try { if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay); } catch (e) {}
    overlay = null;
    var q = callbacks.slice(); callbacks = [];
    for (var i = 0; i < q.length; i++) {
      try { q[i](); } catch (e) { try { console.error(e); } catch (e2) {} }
    }
  }

  function lock(canRetry) {
    state = 'locked';
    try { root.classList.add('kk-gate-on'); } catch (e) {}
    callbacks = [];
    showLocked(!!canRetry);
  }

  function lockTrial() {
    state = 'locked';
    try { root.classList.add('kk-gate-on'); } catch (e) {}
    callbacks = [];
    showTrialNeeded();
  }

  function verify(token) {
    var done = false;
    var finish = function (ok, canRetry, trialNeeded) {
      if (done) return; done = true;
      if (ok) open(); else if (trialNeeded) lockTrial(); else lock(canRetry);
    };
    try {
      fetch(AUTH_API, { method: 'GET', cache: 'no-store', headers: { 'Accept': 'application/json', 'Authorization': 'Bearer ' + token } })
        .then(function (res) {
          return res.json().catch(function () { return null; }).then(function (data) { return { ok: res.ok, status: res.status, data: data }; });
        })
        .then(function (r) {
          if (r.ok && r.data && r.data.ok === true && r.data.member) {
            var m = r.data.member;
            var email = String(m.email || '').toLowerCase();
            var plan = String(m.plan || '');
            if (plan === 'member' && OPERATOR_EMAILS.indexOf(email) === -1) finish(false, false, true);
            else finish(true, false);
          }
          else if (r.status === 401 || r.status === 403) finish(false, false);
          else finish(false, true); /* 일시 오류 — 다시 확인 버튼 */
        })
        .catch(function () { finish(false, true); });
    } catch (e) { finish(false, true); }
    setTimeout(function () { finish(false, true); }, VERIFY_TIMEOUT_MS);
  }

  window.KK_STUDIO_GATE = {
    get state() { return state; },
    isOpen: function () { return state === 'open'; },
    whenOpen: function (fn) {
      if (typeof fn !== 'function') return;
      if (state === 'open') { try { fn(); } catch (e) { try { console.error(e); } catch (e2) {} } return; }
      if (state === 'checking') callbacks.push(fn);
      /* locked 상태면 앱을 열지 않는다 */
    }
  };

  try { root.classList.add('kk-gate-on'); } catch (e) {}
  ensureOverlay();
  var token = readToken();
  if (!token) {
    state = 'locked';
    showLocked(false);
  } else {
    state = 'checking';
    showChecking();
    verify(token);
  }
})();
