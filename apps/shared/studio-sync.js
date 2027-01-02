/*!
 * KKULTEM Studio — 1~5호 공통 클라우드 동기화 · 자동 백업 클라이언트 (studio-sync.js)
 * ---------------------------------------------------------------------------
 * · 로그인(KKULTEM Studio 세션: localStorage 'kkultem.studio.auth')하면
 *   태블릿·폰·PC 실시간 동기화 + 최근 5개 롤링 백업을 자동으로 유지한다.
 * · 비로그인(무료 체험) 사용자는 기존과 100% 동일하게 localStorage 단독으로 동작한다.
 * · 앱에는 <script src="../_shared/studio-sync.js"></script> 한 줄 + boot() 끝의
 *   KKULTEM_SYNC.init({...}) 한 번만 붙인다. (앱 저장 코드는 건드리지 않는다)
 *
 * 사용법
 *   window.KKULTEM_SYNC.init({
 *     app: 'laundry',
 *     storeKey: 'kkultem_laundry_os_v1',
 *     langKey: 'kkultem_laundry_lang',
 *     seeded: seededNow,                       // 방금 데모 샘플로 시작했는지
 *     applyRemote: function (data) { ... },     // 원격 데이터를 앱 화면에 반영
 *     validate: function (data) { return true; } // 선택
 *   });
 *
 * 동작
 *   · localStorage.setItem 훅 → 앱이 저장할 때마다 1.2초 디바운스 후 자동 push
 *   · 탭이 보일 때 15초마다 가벼운 meta 체크 → rev 가 다르면 pull 반영
 *   · visibilitychange · focus · online 즉시 체크, 오프라인 시 로컬 보관 후 복귀 시 재시도
 *   · 409 충돌 시 충돌 모달(서버 vs 이 기기) — 어느 쪽을 골라도 나머지는 백업에 보관
 */
(function () {
  'use strict';
  if (window.KKULTEM_SYNC && window.KKULTEM_SYNC.__ready) return;

  var API_BASE = 'https://mathon-web.vercel.app/api/studio-sync';
  var AUTH_API = 'https://mathon-web.vercel.app/api/studio-auth';
  var TOKEN_KEY = 'kkultem.studio.auth';
  var CLIENT_KEY = 'kkultem.sync.client';
  var META_PREFIX = 'kkultem.sync.';
  var POLL_MS = 15000;
  var DEBOUNCE_MS = 1200;
  var APP_LABEL = {
    laundry: { ko: '세탁소 OS', en: 'Laundry OS' },
    carcare: { ko: '카케어 OS', en: 'Car Care OS' },
    beauty: { ko: '뷰티샵 OS', en: 'Beauty OS' },
    pet: { ko: '펫케어 OS', en: 'Pet Care OS' },
    field: { ko: '출장설비 OS', en: 'Field Service OS' },
    fitness: { ko: '필라테스·PT OS', en: 'Fitness OS' },
    flower: { ko: '꽃집·케이크 OS', en: 'Flower & Cake OS' },
    photo: { ko: '사진관 OS', en: 'Photo Studio OS' },
    stay: { ko: '숙소 OS', en: 'Stay OS' },
    tutor: { ko: '교습소 OS', en: 'Tutor OS' },
    cafe: { ko: '카페·식당 OS', en: 'Cafe & Bistro OS' },
    hair: { ko: '미용실 OS', en: 'Hair Salon OS' },
    repair: { ko: '수리점 OS', en: 'Repair Shop OS' },
    space: { ko: '공간대여 OS', en: 'Space Rental OS' },
    workshop: { ko: '공방 OS', en: 'Workshop OS' },
    rental: { ko: '렌탈샵 OS', en: 'Rental Shop OS' },
    bike: { ko: '자전거샵 OS', en: 'Bike Shop OS' },
    dojo: { ko: '도장 OS', en: 'Dojo OS' },
    property: { ko: '부동산 관리 OS', en: 'Property OS' },
    seller: { ko: '셀러 OS', en: 'Seller OS' },
    agency: { ko: '영상 에이전시 OS', en: 'Agency OS' },
    optical: { ko: '안경원·기공랩 OS', en: 'Optical OS' },
    restorder: { ko: '식당 발주·재고 OS', en: 'Restaurant Stock OS' }
  };

  var origSet = Storage.prototype.setItem;
  var origRemove = Storage.prototype.removeItem;

  var config = null;
  var S = {
    app: '',
    token: '',
    email: '',
    rev: 0,
    dirty: false,
    blocked: false,
    blockedMsg: '',
    seeded: false,
    status: 'local',        /* local | syncing | synced | offline | conflict | toolarge */
    clientId: '',
    lastSyncAt: 0,
    updatedAt: '',
    sizeBytes: 0,
    storedBytes: 0,
    backups: [],
    conflict: null,
    modalOpen: false,
    view: 'main',           /* main | conflict | restore */
    restoreTarget: null,
    authBusy: false,
    authError: '',
    loginEmail: '',
    pushInFlight: false,
    pushQueued: false,
    pullInFlight: false,
    applying: false,
    pollTimer: null,
    debounceTimer: null,
    mounted: false,
    lang: 'ko',
    note: ''
  };

  var badgeEl = null;
  var overlayEl = null;
  var observer = null;
  var badgeQueued = false;

  /* ------------------------------------------------------------------ */
  /* 유틸                                                                */
  /* ------------------------------------------------------------------ */

  function L(ko, en) { return S.lang === 'en' ? en : ko; }

  function lsGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function lsSetRaw(key, val) { try { origSet.call(localStorage, key, val); } catch (e) {} }
  function lsRemoveRaw(key) { try { origRemove.call(localStorage, key); } catch (e) {} }

  function metaKey() { return META_PREFIX + S.app; }

  function readMetaLocal() {
    var raw = lsGet(metaKey());
    if (!raw) return null;
    try { var m = JSON.parse(raw); return (m && typeof m === 'object') ? m : null; } catch (e) { return null; }
  }

  function saveMetaLocal() {
    lsSetRaw(metaKey(), JSON.stringify({ rev: S.rev, dirty: S.dirty, email: S.email || '', lastSyncAt: S.lastSyncAt || 0, updatedAt: S.updatedAt || '' }));
  }

  function readLocalData() {
    var raw = lsGet(config.storeKey);
    if (!raw) return null;
    try {
      var data = JSON.parse(raw);
      if (config.validate && !config.validate(data)) return null;
      try {
        var kso = readKsoLocal();
        if (kso && data && typeof data === 'object' && !Array.isArray(data)) data.__kso = kso;
      } catch (e) {}
      return data;
    } catch (e) { return null; }
  }

  function localSizeBytes() {
    var raw = lsGet(config.storeKey);
    var k = ksoKey();
    var kraw = k ? lsGet(k) : '';
    return (raw ? raw.length : 0) + (kraw ? kraw.length : 0);
  }

  /* ---- 공통 재고·발주 모듈(stock-order.js) 연동 ----
   * 앱마다 독립 키 kso_v1_{app} 에 저장되는 재고·발주 기록을, 앱 데이터와 같은
   * 클라우드 동기화 · 스냅샷 · 백업 파일에 함께 담는다(앱 데이터 구조는 그대로). */
  function ksoKey() { return S.app ? ('kso_v1_' + S.app) : ''; }
  function readKsoLocal() {
    var k = ksoKey(); if (!k) return null;
    var raw = lsGet(k); if (!raw) return null;
    try { var v = JSON.parse(raw); return (v && typeof v === 'object' && !Array.isArray(v)) ? v : null; } catch (e) { return null; }
  }
  function writeKsoLocal(v) {
    var k = ksoKey(); if (!k) return;
    try { if (v && typeof v === 'object' && !Array.isArray(v)) lsSetRaw(k, JSON.stringify(v)); } catch (e) {}
  }
  function notifyKsoReload() {
    try { if (window.KKULTEM_STOCK && typeof window.KKULTEM_STOCK.reload === 'function') window.KKULTEM_STOCK.reload(); } catch (e) {}
  }
  function rawFingerprint() {
    var raw = lsGet(config.storeKey) || '';
    var k = ksoKey(); var kraw = k ? (lsGet(k) || '') : '';
    return kraw ? (raw + '\u0001' + kraw) : raw;
  }

  function fmtTime(iso) {
    if (!iso) return '-';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return d.getFullYear() + '.' + p(d.getMonth() + 1) + '.' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function fmtKb(bytes) {
    var n = Number(bytes) || 0;
    if (n <= 0) return '0 KB';
    if (n < 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function clientId() {
    var v = lsGet(CLIENT_KEY);
    if (!v) {
      v = 'dev_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      lsSetRaw(CLIENT_KEY, v);
    }
    return v;
  }

  function readLang() {
    var v = '';
    try { v = lsGet(config.langKey) || ''; } catch (e) { v = ''; }
    if (!v) v = (document.documentElement.getAttribute('lang') || 'ko');
    return String(v).toLowerCase().indexOf('en') === 0 ? 'en' : 'ko';
  }

  /* ------------------------------------------------------------------ */
  /* API                                                                 */
  /* ------------------------------------------------------------------ */

  function api(method, query, body) {
    var headers = { 'Accept': 'application/json' };
    if (S.token) headers['Authorization'] = 'Bearer ' + S.token;
    var opts = { method: method, cache: 'no-store', headers: headers };
    if (body) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(Object.assign({ lang: S.lang }, body));
    }
    var url = API_BASE + (query || '');
    return fetch(url, opts).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        return { ok: res.ok, status: res.status, json: data, networkError: false };
      });
    }).catch(function () {
      return { ok: false, status: 0, json: null, networkError: true };
    });
  }

  function authRequest(payload) {
    var opts = { method: 'POST', cache: 'no-store', headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' } };
    opts.body = JSON.stringify(Object.assign({ lang: S.lang }, payload));
    return fetch(AUTH_API, opts).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        return { ok: res.ok, status: res.status, json: data };
      });
    }).catch(function () { return { ok: false, status: 0, json: null }; });
  }

  /* ------------------------------------------------------------------ */
  /* 상태                                                                */
  /* ------------------------------------------------------------------ */

  function setStatus(st) {
    if (S.status === st) { renderBadge(); return; }
    S.status = st;
    renderBadge();
  }

  function markDirty() {
    if (S.applying) return;
    S.dirty = true;
    S.blocked = false;
    S.seeded = false;
    saveMetaLocal();
    if (S.token && S.status !== 'conflict') {
      setStatus('syncing');
      schedulePush();
    } else {
      renderBadge();
    }
  }

  function schedulePush() {
    if (S.debounceTimer) clearTimeout(S.debounceTimer);
    S.debounceTimer = setTimeout(function () {
      S.debounceTimer = null;
      if (!S.token) return;
      if (S.status === 'conflict') return;
      if (S.blocked) return;
      doPush(S.rev, false);
    }, DEBOUNCE_MS);
  }

  /* ------------------------------------------------------------------ */
  /* 원격 반영                                                            */
  /* ------------------------------------------------------------------ */

  function applyServerData(data, rev, updatedAt) {
    if (data === null || data === undefined) return;
    if (config.validate && !config.validate(data)) return;
    S.applying = true;
    try {
      lsSetRaw(config.storeKey, JSON.stringify(data));
      if (data && typeof data === 'object' && !Array.isArray(data) && data.__kso && typeof data.__kso === 'object' && !Array.isArray(data.__kso)) {
        writeKsoLocal(data.__kso);
        notifyKsoReload();
      }
      if (typeof config.applyRemote === 'function') config.applyRemote(data);
    } catch (e) {
      /* ignore */
    } finally {
      S.applying = false;
    }
    S.rev = Number(rev) || 0;
    S.dirty = false;
    S.blocked = false;
    S.blockedMsg = '';
    S.seeded = false;
    S.conflict = null;
    if (S.view === 'conflict') S.view = 'main';
    S.lastSyncAt = Date.now();
    S.updatedAt = updatedAt || S.updatedAt || '';
    saveMetaLocal();
    setStatus('synced');
    try { if (D.bannerMode === 'restore') devHideBanner(); } catch (e) {}
    try { devScheduleSnapshot(); } catch (e) {}
    if (S.modalOpen) renderModal();
  }

  /* ------------------------------------------------------------------ */
  /* pull / push                                                         */
  /* ------------------------------------------------------------------ */

  function handleUnauthorized() {
    S.token = '';
    S.email = '';
    lsRemoveRaw(TOKEN_KEY);
    S.conflict = null;
    S.view = 'main';
    setStatus('local');
    if (S.modalOpen) renderModal();
  }

  function doPull(silent) {
    if (!S.token || S.pullInFlight) return Promise.resolve();
    S.pullInFlight = true;
    var q = '?action=pull&app=' + encodeURIComponent(S.app);
    return api('GET', q).then(function (res) {
      S.pullInFlight = false;
      if (res.status === 401) { handleUnauthorized(); return; }
      if (res.networkError) { if (S.status !== 'conflict') setStatus('offline'); return; }
      if (!res.ok || !res.json || res.json.ok !== true) { if (S.status !== 'conflict') setStatus('offline'); return; }
      var j = res.json;
      S.email = j.email || S.email;
      S.backups = Array.isArray(j.backups) ? j.backups : [];
      S.lang = readLang();

      var servedEmail = String(j.email || '').toLowerCase();
      var localMeta = readMetaLocal() || {};
      var localEmail = String(localMeta.email || '').toLowerCase();
      if (localEmail && servedEmail && localEmail !== servedEmail) {
        /* 다른 계정으로 로그인 → 이 기기의 rev 기억은 버리고, 실제 데이터가 있으면 충돌로 다룬다 */
        S.rev = 0;
        if (!S.seeded && readLocalData()) S.dirty = true;
      }

      if (!j.exists) {
        S.rev = 0;
        S.updatedAt = '';
        S.sizeBytes = 0;
        if (S.seeded) {
          /* 데모 샘플만 있는 새 기기 — 빈 클라우드에 샘플을 올리지 않는다 */
          S.dirty = false;
          S.email = servedEmail;
          saveMetaLocal();
          setStatus('synced');
          if (S.modalOpen) renderModal();
          return;
        }
        if (S.dirty || readLocalData()) {
          S.dirty = true;
          saveMetaLocal();
          return doPush(0, false);
        }
        S.dirty = false;
        saveMetaLocal();
        setStatus('synced');
        if (S.modalOpen) renderModal();
        return;
      }

      S.updatedAt = j.updatedAt || '';
      S.sizeBytes = Number(j.sizeBytes) || 0;
      S.storedBytes = Number(j.storedBytes) || 0;

      if (S.seeded && !S.dirty) {
        /* 이 기기는 데모 샘플 → 서버 데이터로 조용히 교체 */
        applyServerData(j.data, j.rev, j.updatedAt);
        return;
      }
      if (S.dirty) {
        if (S.rev === (Number(j.rev) || 0)) {
          return doPush(S.rev, false);
        }
        S.conflict = {
          serverRev: Number(j.rev) || 0,
          serverUpdatedAt: j.updatedAt || '',
          serverData: j.data,
          serverSizeBytes: Number(j.sizeBytes) || 0
        };
        S.email = servedEmail;
        saveMetaLocal();
        setStatus('conflict');
        if (S.view !== 'restore') S.view = 'conflict';
        if (S.modalOpen) renderModal();
        return;
      }
      if (S.rev !== (Number(j.rev) || 0) || !silent) {
        if (S.rev !== (Number(j.rev) || 0)) {
          applyServerData(j.data, j.rev, j.updatedAt);
          return;
        }
      }
      S.email = servedEmail;
      S.lastSyncAt = Date.now();
      S.conflict = null;
      if (S.view === 'conflict') S.view = 'main';
      saveMetaLocal();
      setStatus('synced');
      if (S.modalOpen) renderModal();
    });
  }

  function doPush(baseRev, force) {
    if (!S.token) return Promise.resolve();
    if (S.pushInFlight) { S.pushQueued = true; return Promise.resolve(); }
    var data = readLocalData();
    if (!data) {
      S.dirty = false;
      saveMetaLocal();
      setStatus('synced');
      return Promise.resolve();
    }
    S.pushInFlight = true;
    setStatus('syncing');
    return api('POST', '', {
      action: 'push',
      app: S.app,
      data: data,
      baseRev: Number(baseRev) || 0,
      clientId: S.clientId,
      force: !!force
    }).then(function (res) {
      S.pushInFlight = false;
      if (res.status === 401) { handleUnauthorized(); return; }
      if (res.networkError) { setStatus('offline'); return; }
      if (res.status === 409 && res.json) {
        S.conflict = {
          serverRev: Number(res.json.serverRev) || 0,
          serverUpdatedAt: res.json.serverUpdatedAt || '',
          serverData: res.json.serverData,
          serverSizeBytes: Number(res.json.serverSizeBytes) || 0
        };
        S.backups = Array.isArray(res.json.backups) ? res.json.backups : S.backups;
        saveMetaLocal();
        setStatus('conflict');
        if (S.view !== 'restore') S.view = 'conflict';
        if (S.modalOpen) renderModal();
        return;
      }
      if (res.status === 413) {
        S.blocked = true;
        S.blockedMsg = (res.json && res.json.error && res.json.error.message) || L('데이터가 너무 커서 동기화하지 못했어요.', 'Data is too large to sync.');
        setStatus('toolarge');
        if (S.modalOpen) renderModal();
        return;
      }
      if (res.status === 200 && res.json && res.json.ok === true) {
        var j = res.json;
        S.rev = Number(j.rev) || 0;
        S.dirty = false;
        S.blocked = false;
        S.blockedMsg = '';
        S.backups = Array.isArray(j.backups) ? j.backups : S.backups;
        S.sizeBytes = Number(j.sizeBytes) || S.sizeBytes;
        S.storedBytes = Number(j.storedBytes) || S.storedBytes;
        S.updatedAt = j.updatedAt || S.updatedAt;
        S.lastSyncAt = Date.now();
        S.conflict = null;
        if (S.view === 'conflict') S.view = 'main';
        S.seeded = false;
        saveMetaLocal();
        setStatus('synced');
        if (S.modalOpen) renderModal();
        if (S.pushQueued) {
          S.pushQueued = false;
          if (S.dirty && !S.blocked) schedulePush();
        }
        return;
      }
      /* 그 밖의 오류 — 오프라인처럼 표시하고 다음 폴링에 재시도 */
      setStatus('offline');
    });
  }

  function pollTick() {
    if (!S.token) return;
    if (document.visibilityState && document.visibilityState !== 'visible') return;
    if (S.pushInFlight || S.pullInFlight) return;
    if (S.status === 'conflict') return;
    if (S.dirty && !S.blocked) {
      var data = readLocalData();
      if (data) { doPush(S.rev, false); return; }
    }
    api('GET', '?action=meta&app=' + encodeURIComponent(S.app)).then(function (res) {
      if (res.status === 401) { handleUnauthorized(); return; }
      if (res.networkError || !res.ok || !res.json || res.json.ok !== true) {
        if (S.status === 'synced' || S.status === 'syncing') setStatus('offline');
        return;
      }
      var j = res.json;
      if (j.email) S.email = j.email;
      if (S.status === 'offline' || S.status === 'toolarge') {
        if (!S.blocked) setStatus('synced');
      }
      var serverRev = j.exists ? (Number(j.rev) || 0) : 0;
      if (serverRev !== S.rev) {
        if (S.dirty) {
          doPush(S.rev, false);
        } else {
          doPull(true);
        }
      } else if (S.status === 'offline' && !S.dirty) {
        setStatus('synced');
      }
    });
  }

  function checkNow() {
    if (!S.token) { renderBadge(); return; }
    if (S.status === 'conflict') return;
    if (S.dirty && !S.blocked) { doPush(S.rev, false); return; }
    doPull(false).then(function () {
      if (S.status === 'synced' && S.dirty === false) { /* done */ }
    });
  }

  /* ------------------------------------------------------------------ */
  /* 백업 동작                                                            */
  /* ------------------------------------------------------------------ */

  function doManualBackup() {
    if (!S.token) return;
    S.note = '';
    setStatus('syncing');
    api('POST', '', { action: 'backup', app: S.app, label: '' }).then(function (res) {
      if (res.status === 401) { handleUnauthorized(); return; }
      if (res.networkError) { setStatus('offline'); return; }
      if (res.status === 200 && res.json && res.json.ok === true) {
        S.backups = Array.isArray(res.json.backups) ? res.json.backups : S.backups;
        S.note = L('지금 백업을 저장했어요.', 'Backup saved.');
        setStatus(S.dirty ? 'syncing' : 'synced');
        if (S.dirty && !S.blocked) schedulePush();
      } else {
        S.note = (res.json && res.json.error && res.json.error.message) || L('백업에 실패했어요.', 'Backup failed.');
        setStatus(S.dirty ? 'syncing' : 'synced');
      }
      if (S.modalOpen) renderModal();
    });
  }

  function doRestore(backupId) {
    if (!S.token || !backupId) return;
    S.note = '';
    setStatus('syncing');
    api('POST', '', { action: 'restore', app: S.app, backupId: backupId, clientId: S.clientId }).then(function (res) {
      if (res.status === 401) { handleUnauthorized(); return; }
      if (res.networkError) { setStatus('offline'); return; }
      if (res.status === 200 && res.json && res.json.ok === true) {
        S.backups = Array.isArray(res.json.backups) ? res.json.backups : S.backups;
        S.view = 'main';
        S.restoreTarget = null;
        S.note = L('백업으로 되돌렸어요. 복원 전 상태도 백업에 보관했어요.', 'Restored from backup. The previous state was saved as a backup too.');
        applyServerData(res.json.data, res.json.rev, res.json.updatedAt);
        return;
      }
      S.note = (res.json && res.json.error && res.json.error.message) || L('복원에 실패했어요.', 'Restore failed.');
      setStatus('synced');
      if (S.modalOpen) renderModal();
    });
  }

  function doDeleteBackup(backupId) {
    if (!S.token || !backupId) return;
    api('POST', '', { action: 'delete-backup', app: S.app, backupId: backupId }).then(function (res) {
      if (res.status === 401) { handleUnauthorized(); return; }
      if (res.networkError) { setStatus('offline'); return; }
      if (res.status === 200 && res.json && res.json.ok === true) {
        S.backups = Array.isArray(res.json.backups) ? res.json.backups : S.backups;
        S.note = L('백업을 삭제했어요.', 'Backup deleted.');
      } else {
        S.note = (res.json && res.json.error && res.json.error.message) || L('삭제에 실패했어요.', 'Delete failed.');
      }
      if (S.modalOpen) renderModal();
    });
  }

  function doDownloadBackup(backupId) {
    if (!S.token || !backupId) return;
    fetch(API_BASE + '?action=download-backup&app=' + encodeURIComponent(S.app) + '&backupId=' + encodeURIComponent(backupId), {
      method: 'GET',
      cache: 'no-store',
      headers: { 'Accept': 'application/json', 'Authorization': 'Bearer ' + S.token }
    }).then(function (res) { return res.json().then(function (j) { return { ok: res.ok, json: j }; }); }).then(function (r) {
      if (!r.ok || !r.json || r.json.ok !== true) {
        S.note = (r.json && r.json.error && r.json.error.message) || L('JSON 저장에 실패했어요.', 'Could not save JSON.');
        if (S.modalOpen) renderModal();
        return;
      }
      var b = r.json.backup || {};
      var payload = { app: S.app, exportedAt: new Date().toISOString(), backupId: b.id || backupId, createdAt: b.createdAt || '', rev: b.rev || 0, kind: b.kind || 'manual', label: b.label || '', data: b.data };
      try {
        var blob = new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'kkultem-' + S.app + '-backup-' + String(b.id || backupId) + '.json';
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { try { document.body.removeChild(a); URL.revokeObjectURL(url); } catch (e) {} }, 500);
        S.note = L('백업 JSON 파일을 내려받았어요.', 'Backup JSON downloaded.');
      } catch (e) {
        S.note = L('JSON 저장에 실패했어요.', 'Could not save JSON.');
      }
      if (S.modalOpen) renderModal();
    }).catch(function () {
      S.note = L('오프라인 상태예요. 연결 후 다시 시도해 주세요.', 'You are offline. Try again once connected.');
      if (S.modalOpen) renderModal();
    });
  }

  /* 충돌 해결 — 서버 데이터 사용 */
  function resolveUseServer() {
    if (!S.conflict) return;
    var serverData = S.conflict.serverData;
    var serverRev = S.conflict.serverRev;
    var serverUpdatedAt = S.conflict.serverUpdatedAt;
    var localData = readLocalData();
    S.note = '';
    var after = function () {
      S.conflict = null;
      S.view = 'main';
      applyServerData(serverData, serverRev, serverUpdatedAt);
    };
    if (localData) {
      /* 이 기기의 충돌본을 백업 슬롯에 보존(베스트 에포트) */
      api('POST', '', { action: 'backup', app: S.app, kind: 'conflict', label: L('충돌 로컬본', 'Conflict local copy'), data: localData }).then(function (res) {
        if (res.status === 200 && res.json && res.json.ok === true && Array.isArray(res.json.backups)) {
          S.backups = res.json.backups;
          S.note = L('서버 데이터를 불러왔어요. 이 기기의 충돌본은 백업에 보관했어요.', 'Loaded the cloud copy. This device\'s copy was kept as a backup.');
        }
        after();
      }).catch(function () { after(); });
    } else {
      after();
    }
  }

  /* 충돌 해결 — 이 기기 데이터로 유지(서버에 덮어쓰기) */
  function resolveUseLocal() {
    if (!S.conflict) return;
    var serverRev = S.conflict.serverRev;
    S.conflict = null;
    S.view = 'main';
    S.note = L('이 기기 데이터로 저장했어요. 이전 서버 상태는 백업에 보관했어요.', 'Saved this device\'s copy. The previous cloud state was kept as a backup.');
    S.dirty = true;
    saveMetaLocal();
    doPush(serverRev, true);
  }

  /* ------------------------------------------------------------------ */
  /* 로그인 / 로그아웃                                                    */
  /* ------------------------------------------------------------------ */

  function loginWith(email, password) {
    if (S.authBusy) return;
    S.authBusy = true;
    S.authError = '';
    S.loginEmail = email || '';
    renderModal();
    authRequest({ action: 'login', email: email, password: password }).then(function (res) {
      S.authBusy = false;
      if (!res.ok || !res.json || res.json.ok !== true || !res.json.token) {
        S.authError = (res.json && res.json.error && res.json.error.message) || L('로그인에 실패했어요. 이메일과 비밀번호를 확인해 주세요.', 'Could not log in. Check your email and password.');
        renderModal();
        return;
      }
      S.token = res.json.token;
      S.email = (res.json.member && res.json.member.email) || email;
      lsSetRaw(TOKEN_KEY, S.token);
      S.view = 'main';
      S.note = '';
      setStatus('syncing');
      doPull(false).then(function () { if (S.modalOpen) renderModal(); });
    });
  }

  function logout() {
    if (!S.token) return;
    var tok = S.token;
    S.token = '';
    S.email = '';
    S.conflict = null;
    S.view = 'main';
    S.note = L('로그아웃했어요. 데이터는 이 기기에 그대로 남아 있어요.', 'Logged out. Your data stays on this device.');
    lsRemoveRaw(TOKEN_KEY);
    setStatus('local');
    try {
      fetch(AUTH_API, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok, 'Accept': 'application/json' }, body: JSON.stringify({ action: 'logout', lang: S.lang }) }).catch(function () {});
    } catch (e) {}
    renderModal();
  }

  /* ------------------------------------------------------------------ */
  /* 기기 자동 백업 (IndexedDB 7일 스냅샷 + 주 1회 파일 저장 알림)          */
  /* ------------------------------------------------------------------ */

  var IDB_NAME = 'kkultem_local_backup_v1';
  var IDB_STORE = 'snapshots';
  var SNAP_KEEP = 7;
  var WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  var SNOOZE_MS = 24 * 60 * 60 * 1000;
  var BK_DEBOUNCE_MS = 1500;
  var BK_INTERVAL_MS = 60000;

  var D = {
    dbPromise: null,
    snapTimer: null,
    intervalTimer: null,
    lastRaw: null,
    lastRawKey: '',
    snapshots: [],
    lastFileBackup: 0,
    firstUseAt: 0,
    snoozeUntil: 0,
    bannerMode: '',
    bannerEl: null,
    restoreCandidate: null,
    toastTimer: null,
    ready: false
  };

  function devDateStr(d) {
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function devDateLabel(dateStr) {
    return String(dateStr || '').replace(/-/g, '.');
  }

  function devLastFileKey() { return 'kkultem_last_file_backup_' + S.app; }
  function devFirstUseKey() { return 'kkultem_backup_start_' + S.app; }
  function devSnoozeKey() { return 'kkultem_backup_snooze_' + S.app; }

  function devOpenDB() {
    if (D.dbPromise) return D.dbPromise;
    D.dbPromise = new Promise(function (resolve) {
      if (!window.indexedDB) { resolve(null); return; }
      var req;
      try { req = window.indexedDB.open(IDB_NAME, 1); } catch (e) { resolve(null); return; }
      req.onupgradeneeded = function () {
        var db = req.result;
        try {
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            var os = db.createObjectStore(IDB_STORE, { keyPath: 'id' });
            try { os.createIndex('app', 'app', { unique: false }); } catch (e) {}
          }
        } catch (e) {}
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { resolve(null); };
      req.onblocked = function () { resolve(null); };
    });
    return D.dbPromise;
  }

  function devPut(rec) {
    return devOpenDB().then(function (db) {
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

  function devDelete(id) {
    return devOpenDB().then(function (db) {
      if (!db) return false;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).delete(id);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
          tx.onabort = function () { resolve(false); };
        } catch (e) { resolve(false); }
      });
    }).catch(function () { return false; });
  }

  function devGet(id) {
    return devOpenDB().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(IDB_STORE, 'readonly');
          var req = tx.objectStore(IDB_STORE).get(id);
          req.onsuccess = function () { resolve(req.result || null); };
          tx.onerror = function () { resolve(null); };
          tx.onabort = function () { resolve(null); };
        } catch (e) { resolve(null); }
      });
    }).catch(function () { return null; });
  }

  function devList() {
    return devOpenDB().then(function (db) {
      if (!db) return [];
      return new Promise(function (resolve) {
        var rows = [];
        try {
          var tx = db.transaction(IDB_STORE, 'readonly');
          var os = tx.objectStore(IDB_STORE);
          var range = null;
          try { range = window.IDBKeyRange.bound(S.app + '|', S.app + '|~'); } catch (e) { range = null; }
          var req = range ? os.openCursor(range) : os.getAll();
          req.onsuccess = function () {
            if (range) {
              var c = req.result;
              if (c) { if (c.value && c.value.app === S.app) rows.push(c.value); c.continue(); }
            } else {
              var all = req.result || [];
              for (var i = 0; i < all.length; i++) { if (all[i] && all[i].app === S.app) rows.push(all[i]); }
            }
          };
          tx.oncomplete = function () { resolve(rows); };
          tx.onerror = function () { resolve(rows); };
          tx.onabort = function () { resolve(rows); };
        } catch (e) { resolve(rows); }
      });
    }).catch(function () { return []; });
  }

  function devSort(rows) {
    rows.sort(function (a, b) {
      var c = String(b.date || '').localeCompare(String(a.date || ''));
      return c !== 0 ? c : (Number(b.savedAt) || 0) - (Number(a.savedAt) || 0);
    });
    return rows;
  }

  function devRefreshSnapshots() {
    return devList().then(function (rows) {
      rows = devSort(rows);
      var seen = {};
      D.snapshots = [];
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        if (seen[r.date]) continue;
        seen[r.date] = 1;
        D.snapshots.push({ id: r.id, date: r.date, savedAt: r.savedAt, bytes: r.bytes || 0 });
      }
      if (D.snapshots.length > SNAP_KEEP) D.snapshots = D.snapshots.slice(0, SNAP_KEEP);
      return rows;
    });
  }

  function devPrune(rows) {
    rows = devSort(rows || []);
    var seen = {};
    var keep = [];
    for (var i = 0; i < rows.length; i++) {
      if (seen[rows[i].date]) continue;
      seen[rows[i].date] = 1;
      keep.push(rows[i]);
    }
    var remove = keep.slice(SNAP_KEEP);
    if (!remove.length) return Promise.resolve();
    return Promise.all(remove.map(function (r) { return devDelete(r.id); })).then(function () {
      return devRefreshSnapshots();
    });
  }

  function devScheduleSnapshot() {
    if (!config || !S.app) return;
    if (D.snapTimer) clearTimeout(D.snapTimer);
    D.snapTimer = setTimeout(function () {
      D.snapTimer = null;
      devTakeSnapshot('auto');
    }, BK_DEBOUNCE_MS);
  }

  function devTakeSnapshot(reason) {
    if (!config || !S.app) return Promise.resolve(false);
    if (S.seeded) return Promise.resolve(false);
    var raw = lsGet(config.storeKey);
    if (!raw) return Promise.resolve(false);
    var now = new Date();
    var date = devDateStr(now);
    var id = S.app + '|' + date;
    var fp = rawFingerprint();
    if (reason === 'auto' && D.lastRaw === fp && D.lastRawKey === id) return Promise.resolve(true);
    var data;
    try { data = JSON.parse(raw); } catch (e) { return Promise.resolve(false); }
    try {
      var ksoSnap = readKsoLocal();
      if (ksoSnap && data && typeof data === 'object' && !Array.isArray(data)) data.__kso = ksoSnap;
    } catch (e) {}
    var rec = { id: id, app: S.app, date: date, savedAt: now.getTime(), storeKey: config.storeKey, bytes: raw.length, data: data };
    D.lastRaw = fp;
    D.lastRawKey = id;
    return devPut(rec).then(function (ok) {
      if (!ok) return false;
      return devRefreshSnapshots();
    }).then(function () {
      return devList();
    }).then(function (rows) {
      return devPrune(rows || []);
    }).then(function () {
      if (S.modalOpen) renderModal();
      return true;
    }).catch(function () { return false; });
  }

  /* ---- 배너 UI ---- */

  function devEnsureBanner() {
    if (D.bannerEl) return D.bannerEl;
    var el = document.createElement('div');
    el.id = 'ksDevBanner';
    el.className = 'ks-banner';
    el.hidden = true;
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('[data-kdb]') : null;
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
      var act = t.getAttribute('data-kdb');
      if (act === 'restore-yes') devRestoreCandidate();
      else if (act === 'banner-close') devHideBanner();
      else if (act === 'save-now') devDownloadFile();
      else if (act === 'save-later') devSnoozeWeekly();
    });
    document.body.appendChild(el);
    D.bannerEl = el;
    return el;
  }

  function devHideBanner() {
    D.bannerMode = '';
    if (D.toastTimer) { clearTimeout(D.toastTimer); D.toastTimer = null; }
    if (D.bannerEl) { D.bannerEl.hidden = true; D.bannerEl.innerHTML = ''; }
  }

  function devShowBanner(mode, extra) {
    if (mode === 'weekly' && D.bannerMode) return;
    var el = devEnsureBanner();
    D.bannerMode = mode;
    var closeBtn = '<button type="button" class="ks-banner-x" data-kdb="banner-close" aria-label="' + esc(L('닫기', 'Close')) + '">×</button>';
    var h = '';
    if (mode === 'restore') {
      var d = devDateLabel(extra && extra.date);
      h += closeBtn
        + '<div class="ks-banner-txt">💾 ' + esc(L('이전 기기 백업(' + d + ')이 있어요. 복원할까요?', 'A previous device backup (' + d + ') is available. Restore it?')) + '</div>'
        + '<div class="ks-banner-btns">'
        + '<button type="button" class="ks-btn ks-sm" data-kdb="banner-close">' + esc(L('괜찮아요', 'No thanks')) + '</button>'
        + '<button type="button" class="ks-btn ks-sm ks-primary" data-kdb="restore-yes">' + esc(L('복원', 'Restore')) + '</button>'
        + '</div>';
    } else if (mode === 'weekly') {
      h += closeBtn
        + '<div class="ks-banner-txt">💾 ' + esc(L('7일이 지났어요. 안전한 기기 백업 파일을 저장할까요?', '7 days have passed. Save a safe device backup file?')) + '</div>'
        + '<div class="ks-banner-btns">'
        + '<button type="button" class="ks-btn ks-sm" data-kdb="save-later">' + esc(L('다음에', 'Later')) + '</button>'
        + '<button type="button" class="ks-btn ks-sm ks-primary" data-kdb="save-now">' + esc(L('지금 저장', 'Save now')) + '</button>'
        + '</div>';
    } else {
      h += '<div class="ks-banner-txt">' + esc(extra || '') + '</div>';
    }
    el.innerHTML = h;
    el.hidden = false;
    if (mode === 'toast') {
      if (D.toastTimer) clearTimeout(D.toastTimer);
      D.toastTimer = setTimeout(function () {
        D.toastTimer = null;
        if (D.bannerMode === 'toast') devHideBanner();
      }, 3200);
    }
  }

  /* ---- 복원 ---- */

  function devApplyData(data) {
    if (data === null || data === undefined) return;
    S.applying = true;
    try {
      lsSetRaw(config.storeKey, JSON.stringify(data));
      if (data && typeof data === 'object' && !Array.isArray(data) && data.__kso && typeof data.__kso === 'object' && !Array.isArray(data.__kso)) {
        writeKsoLocal(data.__kso);
        notifyKsoReload();
      }
      if (typeof config.applyRemote === 'function') config.applyRemote(data);
    } catch (e) {
      /* ignore */
    } finally {
      S.applying = false;
    }
    S.seeded = false;
    D.lastRaw = null;
    D.lastRawKey = '';
    try { markDirty(); } catch (e) {}
    devScheduleSnapshot();
  }

  function devCheckRestore() {
    if (!config) return;
    return devRefreshSnapshots().then(function (rows) {
      if (!rows || !rows.length) return;
      if (lsGet(config.storeKey) && !S.seeded) return;
      var latest = rows[0];
      D.restoreCandidate = { id: latest.id, date: latest.date, savedAt: latest.savedAt };
      devShowBanner('restore', D.restoreCandidate);
    }).catch(function () {});
  }

  function devRestoreCandidate() {
    var c = D.restoreCandidate;
    D.restoreCandidate = null;
    devHideBanner();
    if (!c) return;
    devGet(c.id).then(function (rec) {
      if (!rec || !rec.data) {
        devShowBanner('toast', L('복원할 백업을 찾지 못했어요.', 'Could not find the backup to restore.'));
        return;
      }
      devApplyData(rec.data);
      S.note = L('기기 백업(' + devDateLabel(rec.date) + ')에서 복원했어요.', 'Restored from the device backup (' + devDateLabel(rec.date) + ').');
      devShowBanner('toast', '✅ ' + S.note);
      if (S.modalOpen) renderModal();
    });
  }

  function devRestoreById(id) {
    if (!id) return;
    devTakeSnapshot('pre-restore').then(function () {
      return devGet(id);
    }).then(function (rec) {
      S.view = 'main';
      if (!rec || !rec.data) {
        S.note = L('스냅샷을 찾지 못했어요.', 'Could not find that snapshot.');
        if (S.modalOpen) renderModal();
        return;
      }
      devApplyData(rec.data);
      S.note = L('기기 백업(' + devDateLabel(rec.date) + ')에서 복원했어요.', 'Restored from the device backup (' + devDateLabel(rec.date) + ').');
      if (S.modalOpen) renderModal();
    });
  }

  /* ---- 파일 저장(주 1회 알림) ---- */

  function devDownloadFile() {
    var raw = lsGet(config.storeKey);
    var data = null;
    if (raw) { try { data = JSON.parse(raw); } catch (e) { data = null; } }
    if (data === null) {
      devShowBanner('toast', L('저장할 데이터가 없어요.', 'There is no data to save.'));
      return false;
    }
    var now = new Date();
    var date = devDateStr(now);
    var label = APP_LABEL[S.app] ? (S.lang === 'en' ? APP_LABEL[S.app].en : APP_LABEL[S.app].ko) : S.app;
    var payload = { app: S.app, appName: label, kind: 'device-file', exportedAt: now.toISOString(), date: date, data: data };
    try {
      var blob = new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = S.app + '-backup-' + date + '.json';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { try { document.body.removeChild(a); URL.revokeObjectURL(url); } catch (e) {} }, 600);
    } catch (e) {
      devShowBanner('toast', L('파일 저장에 실패했어요.', 'Could not save the file.'));
      return false;
    }
    D.lastFileBackup = now.getTime();
    lsSetRaw(devLastFileKey(), String(D.lastFileBackup));
    D.snoozeUntil = 0;
    lsRemoveRaw(devSnoozeKey());
    devHideBanner();
    devShowBanner('toast', '✅ ' + L('백업 파일을 저장했어요.', 'Backup file saved.'));
    if (S.modalOpen) renderModal();
    return true;
  }

  function devSnoozeWeekly() {
    D.snoozeUntil = Date.now() + SNOOZE_MS;
    lsSetRaw(devSnoozeKey(), String(D.snoozeUntil));
    devHideBanner();
  }

  function devMaybeWeekly() {
    if (!config || !S.app) return;
    if (D.bannerMode) return;
    if (S.seeded) return;
    var raw = lsGet(config.storeKey);
    if (!raw) return;
    var now = Date.now();
    var snooze = Number(lsGet(devSnoozeKey())) || 0;
    if (snooze > now) return;
    var last = Number(lsGet(devLastFileKey())) || 0;
    if (!last) last = D.firstUseAt || 0;
    if (!last) return;
    if (now - last < WEEK_MS) return;
    devShowBanner('weekly');
  }

  function devIntervalTick() {
    if (!config || !S.app) return;
    if (document.visibilityState && document.visibilityState !== 'visible') return;
    var raw = lsGet(config.storeKey);
    if (raw && !S.seeded) {
      var id = S.app + '|' + devDateStr(new Date());
      if (rawFingerprint() !== D.lastRaw || D.lastRawKey !== id) devTakeSnapshot('interval');
    }
    devMaybeWeekly();
  }

  /* ---- 모달용 UI ---- */

  function devSummaryHTML() {
    var n = D.snapshots.length || 0;
    var latest = D.snapshots[0] || null;
    var lastFile = D.lastFileBackup ? fmtTime(new Date(D.lastFileBackup).toISOString()) : L('아직 없음', 'None yet');
    var h = '';
    h += '<div class="ks-sec-title"><span>💾 ' + L('기기 자동 백업', 'Device auto backup') + '</span><small>' + L('최근 7일 보관', '7 days kept') + '</small></div>';
    h += '<div class="ks-card">'
      + '<dl class="ks-grid">'
      + '<div><dt>' + L('기기 백업', 'Device backups') + '</dt><dd>' + esc(L(n + '일치 보관됨', n + ' day' + (n === 1 ? '' : 's') + ' kept')) + '</dd></div>'
      + '<div><dt>' + L('최근 파일 저장', 'Last file save') + '</dt><dd>' + esc(lastFile) + '</dd></div>'
      + '<div><dt>' + L('최근 스냅샷', 'Latest snapshot') + '</dt><dd>' + esc(latest ? fmtTime(new Date(latest.savedAt).toISOString()) : '-') + '</dd></div>'
      + '</dl>'
      + '<div class="ks-actions" style="margin:8px 0 0">'
      + '<button type="button" class="ks-btn ks-soft ks-sm" data-ks="dev-export">' + L('백업 파일 저장', 'Save backup file') + '</button>'
      + '<button type="button" class="ks-btn ks-sm" data-ks="dev-restore-ask"' + (n ? '' : ' disabled') + '>' + L('스냅샷 복원', 'Restore snapshot') + '</button>'
      + '</div>'
      + '</div>';
    return h;
  }

  function devRestoreListHTML() {
    var h = '';
    if (S.note) h += '<p class="ks-note">' + esc(S.note) + '</p>';
    h += '<p class="ks-lead">' + L('어떤 기기 백업으로 되돌릴까요? 지금 데이터도 오늘 스냅샷에 남아요.', 'Which device backup should be restored? Today\'s snapshot keeps your current data too.') + '</p>';
    if (!D.snapshots.length) {
      h += '<p class="ks-empty">' + L('보관된 기기 백업이 없어요.', 'No device backups kept yet.') + '</p>';
    } else {
      h += '<ul class="ks-bk-list">';
      D.snapshots.forEach(function (s) {
        h += '<li class="ks-bk">'
          + '<span class="ks-kind ks-kind-auto">' + esc(devDateLabel(s.date)) + '</span>'
          + '<span class="ks-bk-meta"><b>' + esc(fmtTime(new Date(s.savedAt).toISOString())) + '</b>' + esc(fmtKb(s.bytes)) + '</span>'
          + '<span class="ks-bk-btns"><button type="button" class="ks-btn ks-sm ks-soft" data-ks="dev-restore-do" data-id="' + esc(s.id) + '">' + L('복원', 'Restore') + '</button></span>'
          + '</li>';
      });
      h += '</ul>';
    }
    h += '<div class="ks-actions"><button type="button" class="ks-btn" data-ks="dev-restore-cancel">' + L('취소', 'Cancel') + '</button></div>';
    return h;
  }

  function devInit() {
    if (D.ready) return;
    D.ready = true;
    D.firstUseAt = Number(lsGet(devFirstUseKey())) || 0;
    if (!D.firstUseAt) {
      D.firstUseAt = Date.now();
      lsSetRaw(devFirstUseKey(), String(D.firstUseAt));
    }
    D.lastFileBackup = Number(lsGet(devLastFileKey())) || 0;
    if (!S.seeded && lsGet(config.storeKey)) devScheduleSnapshot();
    setTimeout(function () { try { devCheckRestore(); } catch (e) {} }, 500);
    setTimeout(function () { try { devMaybeWeekly(); } catch (e) {} }, 1400);
    if (D.intervalTimer) clearInterval(D.intervalTimer);
    D.intervalTimer = setInterval(devIntervalTick, BK_INTERVAL_MS);
  }

  /* ------------------------------------------------------------------ */
  /* UI — 스타일                                                          */
  /* ------------------------------------------------------------------ */

  function injectStyle() {
    if (document.getElementById('ks-style')) return;
    var css = ''
      + '.ks-badge{display:inline-flex;align-items:center;gap:4px;min-height:32px;padding:0 10px;border-radius:10px;border:1.2px solid #c7d2fe;background:#eef2ff;color:#3730a3;font-size:12px;font-weight:800;white-space:nowrap;cursor:pointer;line-height:1;flex:none;letter-spacing:-.01em}'
      + '.ks-badge:hover{filter:brightness(.97)}'
      + '.ks-badge .ks-ico{font-size:13px;line-height:1}'
      + '.ks-badge.ks-st-local{background:#f1f5f9;border-color:#cbd5e1;color:#334155}'
      + '.ks-badge.ks-st-synced{background:#e6f7f0;border-color:#a7e3c8;color:#047857}'
      + '.ks-badge.ks-st-syncing{background:#eef2ff;border-color:#c7d2fe;color:#3730a3}'
      + '.ks-badge.ks-st-offline{background:#fff6e5;border-color:#f5d08a;color:#b45309}'
      + '.ks-badge.ks-st-conflict{background:#fef2f2;border-color:#fca5a5;color:#b91c1c}'
      + '.ks-badge.ks-st-toolarge{background:#fef2f2;border-color:#fca5a5;color:#b91c1c}'
      + '@media(max-width:600px){.ks-badge{padding:0 8px}.ks-badge .ks-txt{display:none}}'
      + '.ks-overlay{position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.48);display:flex;align-items:flex-start;justify-content:center;padding:18px 12px;overflow-y:auto;-webkit-overflow-scrolling:touch}'
      + '.ks-overlay[hidden]{display:none}'
      + '.ks-modal{position:relative;width:100%;max-width:460px;margin:24px auto;background:#fff;color:#0f172a;border-radius:20px;box-shadow:0 24px 60px -20px rgba(15,23,42,.45);padding:18px 16px 16px;font-family:"Pretendard Variable",Pretendard,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:14px;line-height:1.45;text-align:left}'
      + '.ks-modal *{box-sizing:border-box}'
      + '.ks-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}'
      + '.ks-title{margin:0;font-size:16px;font-weight:800;letter-spacing:-.02em}'
      + '.ks-close{width:32px;height:32px;border-radius:10px;border:0;background:#f1f5f9;color:#334155;font-size:18px;font-weight:700;cursor:pointer;line-height:1;flex:none}'
      + '.ks-lead{margin:0 0 10px;font-size:13.5px;color:#334155;font-weight:600}'
      + '.ks-card{border:1px solid #e3e8f0;border-radius:14px;padding:10px 12px;margin-bottom:10px;background:#f8fafc}'
      + '.ks-email{font-weight:800;font-size:13.5px;overflow-wrap:anywhere}'
      + '.ks-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:8px}'
      + '.ks-grid div{background:#fff;border:1px solid #e8edf5;border-radius:10px;padding:7px 8px;min-width:0}'
      + '.ks-grid dt{margin:0;font-size:10.5px;font-weight:700;color:#64748b}'
      + '.ks-grid dd{margin:1px 0 0;font-size:12.5px;font-weight:800;overflow-wrap:anywhere}'
      + '.ks-actions{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 12px}'
      + '.ks-btn{display:inline-flex;align-items:center;justify-content:center;min-height:36px;padding:0 12px;border-radius:10px;border:1.2px solid #cbd5e1;background:#fff;color:#1e293b;font-size:12.5px;font-weight:800;cursor:pointer;white-space:nowrap}'
      + '.ks-btn:disabled{opacity:.55;cursor:default}'
      + '.ks-btn.ks-primary{background:#4f46e5;border-color:#4f46e5;color:#fff}'
      + '.ks-btn.ks-soft{background:#eef2ff;border-color:#c7d2fe;color:#3730a3}'
      + '.ks-btn.ks-danger{background:#fef2f2;border-color:#fca5a5;color:#b91c1c}'
      + '.ks-btn.ks-sm{min-height:30px;padding:0 9px;font-size:11.5px;border-radius:8px}'
      + '.ks-input{width:100%;min-height:42px;border:1.2px solid #cbd5e1;border-radius:12px;padding:0 12px;font-size:14px;font-weight:600;background:#fff;margin-bottom:8px;outline:none}'
      + '.ks-input:focus{border-color:#6366f1;box-shadow:0 0 0 3px rgba(99,102,241,.15)}'
      + '.ks-label{display:block;font-size:11.5px;font-weight:800;color:#475569;margin:0 0 4px}'
      + '.ks-sec-title{margin:12px 0 6px;font-size:13px;font-weight:800;display:flex;align-items:center;justify-content:space-between;gap:6px}'
      + '.ks-sec-title small{font-size:11px;font-weight:700;color:#64748b}'
      + '.ks-bk-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}'
      + '.ks-bk{display:flex;flex-wrap:wrap;align-items:center;gap:6px;border:1px solid #e3e8f0;border-radius:12px;padding:8px 9px;background:#fff}'
      + '.ks-kind{display:inline-flex;align-items:center;padding:2px 7px;border-radius:999px;font-size:10.5px;font-weight:800;flex:none}'
      + '.ks-kind-auto{background:#eef2ff;color:#3730a3}'
      + '.ks-kind-manual{background:#e6f7f0;color:#047857}'
      + '.ks-kind-pre_restore{background:#fff6e5;color:#b45309}'
      + '.ks-kind-conflict{background:#fef2f2;color:#b91c1c}'
      + '.ks-bk-meta{flex:1;min-width:110px;font-size:11.5px;color:#475569;font-weight:700;line-height:1.35}'
      + '.ks-bk-meta b{display:block;color:#0f172a;font-size:12px;font-weight:800}'
      + '.ks-bk-btns{display:flex;flex-wrap:wrap;gap:4px}'
      + '.ks-empty{font-size:12.5px;color:#64748b;font-weight:600;margin:2px 0}'
      + '.ks-note{margin:0 0 8px;padding:8px 10px;border-radius:10px;background:#eef2ff;color:#3730a3;font-size:12px;font-weight:700}'
      + '.ks-warn{margin:0 0 8px;padding:8px 10px;border-radius:10px;background:#fef2f2;color:#b91c1c;font-size:12px;font-weight:700;overflow-wrap:anywhere}'
      + '.ks-fine{margin:10px 0 0;font-size:11px;color:#64748b;line-height:1.5;font-weight:600}'
      + '.ks-link{color:#4338ca;font-weight:800;text-decoration:none;font-size:12px}'
      + '.ks-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px}'
      + '.ks-conflict-box{border:1px solid #e3e8f0;border-radius:12px;padding:10px 12px;margin-bottom:8px;background:#f8fafc}'
      + '.ks-conflict-box b{display:block;font-size:13px;margin-bottom:2px}'
      + '.ks-conflict-box span{font-size:12px;color:#475569;font-weight:600}'
      + '.ks-banner{position:fixed;left:50%;bottom:calc(14px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:9998;width:calc(100% - 24px);max-width:430px;background:#0f172a;color:#f8fafc;border-radius:16px;box-shadow:0 16px 40px -12px rgba(15,23,42,.55);padding:12px 14px;display:flex;flex-direction:column;gap:8px;font-family:"Pretendard Variable",Pretendard,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:13px;line-height:1.4;text-align:left;box-sizing:border-box}'
      + '.ks-banner[hidden]{display:none}'
      + '.ks-banner *{box-sizing:border-box}'
      + '.ks-banner-txt{font-weight:700;padding-right:20px;overflow-wrap:anywhere}'
      + '.ks-banner-x{position:absolute;top:6px;right:8px;width:26px;height:26px;border-radius:8px;border:0;background:rgba(255,255,255,.12);color:#e2e8f0;font-size:15px;font-weight:700;cursor:pointer;line-height:1}'
      + '.ks-banner-btns{display:flex;gap:6px;justify-content:flex-end}'
      + '.ks-banner .ks-btn{background:#1e293b;border-color:#475569;color:#e2e8f0}'
      + '.ks-banner .ks-btn.ks-primary{background:#4f46e5;border-color:#4f46e5;color:#fff}';
    var st = document.createElement('style');
    st.id = 'ks-style';
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  /* ------------------------------------------------------------------ */
  /* UI — 배지                                                            */
  /* ------------------------------------------------------------------ */

  function badgeInfo() {
    switch (S.status) {
      case 'synced': return { cls: 'ks-st-synced', ico: '☁️', txt: L('동기화됨', 'Synced') };
      case 'syncing': return { cls: 'ks-st-syncing', ico: '☁️', txt: L('저장 중…', 'Syncing…') };
      case 'offline': return { cls: 'ks-st-offline', ico: '☁️', txt: L('오프라인 (기기 보관)', 'Offline') };
      case 'conflict': return { cls: 'ks-st-conflict', ico: '⚠️', txt: L('동기화 충돌', 'Conflict') };
      case 'toolarge': return { cls: 'ks-st-toolarge', ico: '⚠️', txt: L('용량 초과', 'Too large') };
      default: return { cls: 'ks-st-local', ico: '☁️', txt: L('기기 저장', 'Local') };
    }
  }

  function buildBadge() {
    var b = document.createElement('button');
    b.type = 'button';
    b.id = 'ksBadge';
    b.className = 'ks-badge ks-st-local';
    b.setAttribute('data-ks-badge', '1');
    b.innerHTML = '<span class="ks-ico" aria-hidden="true">☁️</span><span class="ks-txt">기기 저장</span>';
    b.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      openModal();
    });
    return b;
  }

  function renderBadge() {
    if (!badgeEl) return;
    var info = badgeInfo();
    badgeEl.className = 'ks-badge ' + info.cls;
    var ico = badgeEl.querySelector('.ks-ico');
    var txt = badgeEl.querySelector('.ks-txt');
    if (ico) ico.textContent = info.ico;
    if (txt) txt.textContent = info.txt;
    var aria = L('클라우드 동기화 · 백업 관리', 'Cloud sync and backup') + ' — ' + info.txt;
    badgeEl.setAttribute('aria-label', aria);
    badgeEl.setAttribute('title', aria);
  }

  function ensureBadge() {
    if (!badgeEl) return;
    var host = document.querySelector('.top-right');
    if (!host) return;
    if (badgeEl.parentNode !== host) {
      host.appendChild(badgeEl);
      renderBadge();
    }
  }

  function startObserver() {
    var target = document.getElementById('app') || document.body;
    if (observer) observer.disconnect();
    observer = new MutationObserver(function () {
      if (badgeQueued) return;
      badgeQueued = true;
      (window.requestAnimationFrame || window.setTimeout)(function () {
        badgeQueued = false;
        ensureBadge();
      }, 0);
    });
    observer.observe(target, { childList: true, subtree: true });
    ensureBadge();
  }

  /* ------------------------------------------------------------------ */
  /* UI — 모달                                                            */
  /* ------------------------------------------------------------------ */

  function ensureOverlay() {
    if (overlayEl) return overlayEl;
    overlayEl = document.createElement('div');
    overlayEl.id = 'ksOverlay';
    overlayEl.className = 'ks-overlay';
    overlayEl.hidden = true;
    overlayEl.setAttribute('role', 'presentation');
    overlayEl.addEventListener('click', function (e) {
      if (e.target === overlayEl) { closeModal(); return; }
      var t = e.target.closest ? e.target.closest('[data-ks]') : null;
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
      handleAction(t.getAttribute('data-ks'), t);
    });
    overlayEl.addEventListener('submit', function (e) {
      var f = e.target;
      if (!f || f.getAttribute('data-ks-form') !== 'login') return;
      e.preventDefault();
      var em = f.querySelector('input[name="email"]');
      var pw = f.querySelector('input[name="password"]');
      loginWith((em && em.value || '').trim(), (pw && pw.value) || '');
    });
    document.body.appendChild(overlayEl);
    return overlayEl;
  }

  function kindLabel(kind) {
    if (kind === 'auto') return L('자동', 'Auto');
    if (kind === 'manual') return L('수동', 'Manual');
    if (kind === 'pre_restore') return L('복원 전', 'Pre-restore');
    if (kind === 'conflict') return L('충돌', 'Conflict');
    return kind || '';
  }

  function backupsHTML() {
    if (!S.backups.length) {
      return '<p class="ks-empty">' + L('아직 백업이 없어요. "지금 백업"을 누르거나 데이터가 바뀌면 자동으로 만들어져요.', 'No backups yet. Tap "Back up now" or let changes create one automatically.') + '</p>';
    }
    var h = '<ul class="ks-bk-list">';
    S.backups.slice(0, 5).forEach(function (b) {
      h += '<li class="ks-bk" data-bk="' + esc(b.id) + '">'
        + '<span class="ks-kind ks-kind-' + esc(b.kind || 'manual') + '">' + esc(kindLabel(b.kind)) + '</span>'
        + '<span class="ks-bk-meta"><b>' + esc(fmtTime(b.createdAt)) + '</b>#' + esc(b.rev || 0) + ' · ' + esc(fmtKb(b.sizeBytes)) + (b.label ? ' · ' + esc(b.label) : '') + '</span>'
        + '<span class="ks-bk-btns">'
        + '<button type="button" class="ks-btn ks-sm ks-soft" data-ks="restore-ask" data-id="' + esc(b.id) + '">' + L('복원', 'Restore') + '</button>'
        + '<button type="button" class="ks-btn ks-sm" data-ks="download" data-id="' + esc(b.id) + '">' + L('JSON 저장', 'Save JSON') + '</button>'
        + '<button type="button" class="ks-btn ks-sm" data-ks="delete" data-id="' + esc(b.id) + '">' + L('삭제', 'Delete') + '</button>'
        + '</span></li>';
    });
    h += '</ul>';
    return h;
  }

  function modalBodyHTML() {
    if (S.view === 'devrestore') return devRestoreListHTML();
    var h = '';
    if (S.note) h += '<p class="ks-note">' + esc(S.note) + '</p>';
    if (!S.token) {
      h += '<p class="ks-lead">' + L('로그인하면 태블릿·폰·PC 실시간 동기화 + 최근 5개 자동 백업', 'Log in to sync tablet · phone · PC in real time with 5 rolling auto backups') + '</p>';
      h += '<p class="ks-lead" style="font-weight:600;color:#475569">' + L('지금은 이 기기(브라우저)에만 저장되고 있어요. 로그인해도 기존 기록은 그대로 남아요.', 'Right now data is saved on this device only. Your existing records stay as they are after logging in.') + '</p>';
      if (S.authError) h += '<p class="ks-warn">' + esc(S.authError) + '</p>';
      h += '<form data-ks-form="login" autocomplete="on">'
        + '<label class="ks-label" for="ksLoginEmail">' + L('KKULTEM Studio 이메일', 'KKULTEM Studio email') + '</label>'
        + '<input class="ks-input" id="ksLoginEmail" name="email" type="email" inputmode="email" autocomplete="username" placeholder="you@example.com" value="' + esc(S.loginEmail || '') + '" required>'
        + '<label class="ks-label" for="ksLoginPw">' + L('비밀번호', 'Password') + '</label>'
        + '<input class="ks-input" id="ksLoginPw" name="password" type="password" autocomplete="current-password" placeholder="••••••" required>'
        + '<div class="ks-actions" style="margin-bottom:6px"><button type="submit" class="ks-btn ks-primary" ' + (S.authBusy ? 'disabled' : '') + '>' + (S.authBusy ? L('로그인 중…', 'Logging in…') : L('KKULTEM Studio 로그인', 'Log in')) + '</button>'
        + '<button type="button" class="ks-btn" data-ks="close">' + L('기기 저장만 사용', 'Keep on this device only') + '</button></div>'
        + '</form>'
        + '<div class="ks-row"><a class="ks-link" href="../../studio/" target="_blank" rel="noopener">' + L('계정이 없어요? KKULTEM Studio에서 무료로 시작 →', 'No account yet? Start free on KKULTEM Studio →') + '</a></div>'
        + '<p class="ks-fine">' + L('무료 체험·베타 구간은 공용 클라우드 저장 용량 한도 내에서 텍스트·예약·정산 데이터 위주로 동기화됩니다. 큰 원본 사진이 많은 경우 기기 저장/JSON 백업을 함께 이용해 주세요.', 'During the free trial and beta, text, booking and settlement data sync within the shared cloud storage limit. If you store many large photos, use local storage and JSON backups as well.') + '</p>';
      h += devSummaryHTML();
      return h;
    }
    if (S.view === 'conflict' && S.conflict) {
      var c = S.conflict;
      var localBytes = localSizeBytes();
      h += '<p class="ks-lead">' + L('다른 기기에서 먼저 저장된 최신 데이터가 있어요. 어느 쪽을 이 기기에 쓸까요?', 'A newer copy was saved on another device. Which one should this device use?') + '</p>';
      h += '<div class="ks-conflict-box"><b>' + L('서버(다른 기기) 데이터', 'Cloud (other device) copy') + '</b>'
        + '<span>#' + esc(c.serverRev) + ' · ' + esc(fmtTime(c.serverUpdatedAt)) + ' · ' + esc(fmtKb(c.serverSizeBytes)) + '</span></div>';
      h += '<div class="ks-conflict-box"><b>' + L('이 기기의 데이터 (아직 저장 안 됨)', 'This device\'s copy (not saved yet)') + '</b>'
        + '<span>' + esc(fmtKb(localBytes)) + '</span></div>';
      h += '<div class="ks-actions">'
        + '<button type="button" class="ks-btn ks-primary" data-ks="use-server">' + L('서버 데이터 사용', 'Use cloud copy') + '</button>'
        + '<button type="button" class="ks-btn ks-danger" data-ks="use-local">' + L('이 기기 데이터로 유지', 'Keep this device\'s copy') + '</button>'
        + '<button type="button" class="ks-btn" data-ks="close">' + L('나중에', 'Later') + '</button>'
        + '</div>'
        + '<p class="ks-fine">' + L('어느 쪽을 골라도 나머지 한쪽은 백업(최대 5개)에 자동으로 보관돼요.', 'Whichever you choose, the other copy is kept in the 5 rolling backups automatically.') + '</p>';
      return h;
    }
    if (S.view === 'restore' && S.restoreTarget) {
      var rt = S.restoreTarget;
      h += '<p class="ks-lead">' + L('이 백업으로 되돌릴까요?', 'Restore this backup?') + '</p>';
      h += '<div class="ks-conflict-box"><b>' + esc(kindLabel(rt.kind)) + ' · ' + esc(fmtTime(rt.createdAt)) + '</b>'
        + '<span>#' + esc(rt.rev || 0) + ' · ' + esc(fmtKb(rt.sizeBytes)) + (rt.label ? ' · ' + esc(rt.label) : '') + '</span></div>';
      h += '<p class="ks-lead" style="font-weight:600;color:#475569">' + L('지금 상태는 "복원 전" 백업으로 자동 보관된 뒤 되돌려요.', 'Your current state is saved as a "pre-restore" backup first.') + '</p>';
      h += '<div class="ks-actions">'
        + '<button type="button" class="ks-btn ks-primary" data-ks="restore-do" data-id="' + esc(rt.id) + '">' + L('복원 실행', 'Restore') + '</button>'
        + '<button type="button" class="ks-btn" data-ks="restore-cancel">' + L('취소', 'Cancel') + '</button>'
        + '</div>';
      return h;
    }

    /* main (logged in) */
    h += '<div class="ks-card">'
      + '<div class="ks-email">' + esc(S.email || '-') + '</div>'
      + '<dl class="ks-grid">'
      + '<div><dt>' + L('마지막 동기화', 'Last sync') + '</dt><dd>' + esc(S.lastSyncAt ? fmtTime(new Date(S.lastSyncAt).toISOString()) : '-') + '</dd></div>'
      + '<div><dt>' + L('사용 용량', 'Size') + '</dt><dd>' + esc(fmtKb(S.sizeBytes || localSizeBytes())) + '</dd></div>'
      + '<div><dt>' + L('리비전', 'Revision') + '</dt><dd>#' + esc(S.rev) + '</dd></div>'
      + '</dl>'
      + '</div>';
    if (S.blocked && S.blockedMsg) h += '<p class="ks-warn">' + esc(S.blockedMsg) + '</p>';
    h += '<div class="ks-actions">'
      + '<button type="button" class="ks-btn ks-primary" data-ks="sync-now">' + L('지금 동기화', 'Sync now') + '</button>'
      + '<button type="button" class="ks-btn ks-soft" data-ks="backup-now">' + L('지금 백업', 'Back up now') + '</button>'
      + '<button type="button" class="ks-btn" data-ks="logout">' + L('로그아웃', 'Log out') + '</button>'
      + '</div>';
    h += '<div class="ks-sec-title"><span>' + L('최근 백업', 'Recent backups') + '</span><small>' + L('최대 5개 자동 유지', 'Latest 5 kept') + '</small></div>';
    h += backupsHTML();
    h += '<p class="ks-fine">' + L('무료 체험·베타 구간은 공용 클라우드 저장 용량 한도 내에서 텍스트·예약·정산 데이터 위주로 동기화됩니다. 큰 원본 사진이 많은 경우 기기 저장/JSON 백업을 함께 이용해 주세요.', 'During the free trial and beta, text, booking and settlement data sync within the shared cloud storage limit. If you store many large photos, use local storage and JSON backups as well.') + '</p>';
    h += devSummaryHTML();
    return h;
  }

  function renderModal() {
    if (!overlayEl) return;
    var title = (config && APP_LABEL[S.app]) ? L(APP_LABEL[S.app].ko + ' · 클라우드', APP_LABEL[S.app].en + ' · Cloud') : L('클라우드 동기화 · 백업', 'Cloud sync & backup');
    overlayEl.innerHTML = '<div class="ks-modal" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">'
      + '<div class="ks-head"><h3 class="ks-title">☁️ ' + esc(title) + '</h3><button type="button" class="ks-close" data-ks="close" aria-label="' + esc(L('닫기', 'Close')) + '">×</button></div>'
      + modalBodyHTML()
      + '</div>';
  }

  function openModal() {
    ensureOverlay();
    S.modalOpen = true;
    S.note = '';
    if (S.status === 'conflict' && S.conflict) S.view = 'conflict';
    else if (S.view !== 'restore') S.view = 'main';
    overlayEl.hidden = false;
    renderModal();
    if (S.token && S.status !== 'conflict') doPull(true);
    try {
      devRefreshSnapshots().then(function () { if (S.modalOpen) renderModal(); });
    } catch (e) {}
  }

  function closeModal() {
    S.modalOpen = false;
    S.view = 'main';
    S.restoreTarget = null;
    S.authError = '';
    if (overlayEl) overlayEl.hidden = true;
  }

  function handleAction(action, el) {
    var id = el ? el.getAttribute('data-id') : '';
    if (action === 'close') { closeModal(); return; }
    if (action === 'sync-now') {
      S.note = '';
      if (S.dirty && !S.blocked) doPush(S.rev, false); else doPull(false);
      return;
    }
    if (action === 'backup-now') { doManualBackup(); return; }
    if (action === 'logout') { logout(); return; }
    if (action === 'restore-ask') {
      var t = null;
      for (var i = 0; i < S.backups.length; i++) { if (S.backups[i].id === id) { t = S.backups[i]; break; } }
      if (!t) return;
      S.restoreTarget = t;
      S.view = 'restore';
      renderModal();
      return;
    }
    if (action === 'restore-cancel') { S.view = 'main'; S.restoreTarget = null; renderModal(); return; }
    if (action === 'restore-do') { doRestore(id); return; }
    if (action === 'download') { doDownloadBackup(id); return; }
    if (action === 'delete') { doDeleteBackup(id); return; }
    if (action === 'use-server') { resolveUseServer(); return; }
    if (action === 'use-local') { resolveUseLocal(); return; }
    if (action === 'dev-export') { devDownloadFile(); return; }
    if (action === 'dev-restore-ask') { S.view = 'devrestore'; S.note = ''; renderModal(); return; }
    if (action === 'dev-restore-cancel') { S.view = 'main'; renderModal(); return; }
    if (action === 'dev-restore-do') { devRestoreById(id); return; }
  }

  /* ------------------------------------------------------------------ */
  /* localStorage 훅                                                      */
  /* ------------------------------------------------------------------ */

  function onStorageWrite(key) {
    if (!config) return;
    if (key === config.storeKey) {
      try { devScheduleSnapshot(); } catch (e) {}
      if (S.applying) return;
      markDirty();
      return;
    }
    if (key === ksoKey()) {
      if (S.applying) return;
      try { devScheduleSnapshot(); } catch (e) {}
      markDirty();
      return;
    }
    if (key === config.langKey) {
      S.lang = readLang();
      renderBadge();
      if (S.modalOpen) renderModal();
      return;
    }
    if (key === TOKEN_KEY) {
      var tok = lsGet(TOKEN_KEY) || '';
      if (tok && tok !== S.token) {
        S.token = tok;
        S.note = '';
        setStatus('syncing');
        doPull(false);
      } else if (!tok && S.token) {
        S.token = '';
        S.email = '';
        setStatus('local');
        if (S.modalOpen) renderModal();
      }
    }
  }

  function patchStorage() {
    if (Storage.prototype.setItem && Storage.prototype.setItem.__ksPatched) return;
    var patched = function (key, value) {
      origSet.call(this, key, value);
      if (this === window.localStorage) {
        try { onStorageWrite(String(key)); } catch (e) { /* never break the app */ }
      }
    };
    patched.__ksPatched = true;
    Storage.prototype.setItem = patched;
    Storage.prototype.__origSetItem = origSet;
  }

  /* ------------------------------------------------------------------ */
  /* 이벤트                                                               */
  /* ------------------------------------------------------------------ */

  function bindEvents() {
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { checkNow(); try { devMaybeWeekly(); } catch (e) {} }
      else { try { devTakeSnapshot('hidden'); } catch (e) {} }
    });
    window.addEventListener('pagehide', function () { try { devTakeSnapshot('pagehide'); } catch (e) {} });
    window.addEventListener('focus', function () { checkNow(); });
    window.addEventListener('online', function () {
      if (S.status === 'offline') setStatus(S.token ? 'syncing' : 'local');
      checkNow();
    });
    window.addEventListener('offline', function () {
      if (S.token && S.status !== 'conflict' && S.status !== 'toolarge') setStatus('offline');
    });
    window.addEventListener('storage', function (e) {
      if (!e) return;
      if (e.key === TOKEN_KEY) onStorageWrite(TOKEN_KEY);
      else if (e.key === config.storeKey && e.newValue && e.newValue !== e.oldValue) {
        try { devScheduleSnapshot(); } catch (err) {}
        if (S.token && !S.applying) markDirty();
      } else if (e.key === ksoKey() && e.newValue && e.newValue !== e.oldValue) {
        try { devScheduleSnapshot(); } catch (err) {}
        if (S.token && !S.applying) markDirty();
      } else if (e.key === config.langKey) {
        S.lang = readLang();
        renderBadge();
        if (S.modalOpen) renderModal();
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && S.modalOpen) closeModal();
    });
  }

  /* ------------------------------------------------------------------ */
  /* init                                                                */
  /* ------------------------------------------------------------------ */

  function init(cfg) {
    if (!cfg || !cfg.app || !cfg.storeKey) return;
    if (S.app) return; /* 한 번만 초기화 */
    config = cfg;
    S.app = String(cfg.app);
    S.clientId = clientId();
    S.lang = readLang();
    S.seeded = !!cfg.seeded;

    var m = readMetaLocal();
    if (m) {
      S.rev = Number(m.rev) || 0;
      S.dirty = m.dirty === true;
      S.email = String(m.email || '');
      S.lastSyncAt = Number(m.lastSyncAt) || 0;
      S.updatedAt = m.updatedAt || '';
    }
    patchStorage();
    injectStyle();
    badgeEl = buildBadge();
    ensureOverlay();
    ensureBadge();
    startObserver();
    bindEvents();

    S.token = lsGet(TOKEN_KEY) || '';
    if (S.token) {
      S.status = 'syncing';
      renderBadge();
      doPull(false);
    } else {
      S.status = 'local';
      renderBadge();
    }

    if (S.pollTimer) clearInterval(S.pollTimer);
    S.pollTimer = setInterval(pollTick, POLL_MS);

    try { devInit(); } catch (e) {}

    window.KKULTEM_SYNC.__ready = true;
    window.KKULTEM_SYNC.__state = function () {
      return {
        app: S.app, token: !!S.token, email: S.email, rev: S.rev, dirty: S.dirty, blocked: S.blocked,
        seeded: S.seeded, status: S.status, clientId: S.clientId, lastSyncAt: S.lastSyncAt,
        backups: S.backups.map(function (b) { return { id: b.id, kind: b.kind, rev: b.rev, createdAt: b.createdAt, sizeBytes: b.sizeBytes }; }),
        conflict: S.conflict ? { serverRev: S.conflict.serverRev, serverUpdatedAt: S.conflict.serverUpdatedAt } : null,
        modalOpen: S.modalOpen, view: S.view, lang: S.lang,
        deviceBackup: {
          snapshots: D.snapshots.map(function (s) { return { id: s.id, date: s.date, savedAt: s.savedAt, bytes: s.bytes }; }),
          lastFileBackup: D.lastFileBackup, firstUseAt: D.firstUseAt,
          banner: D.bannerMode
        }
      };
    };
    window.KKULTEM_SYNC.__pull = function () { return doPull(false); };
    window.KKULTEM_SYNC.__push = function () { return doPush(S.rev, false); };
    window.KKULTEM_SYNC.__snap = function (reason) { return devTakeSnapshot(reason || 'manual'); };
  }

  window.KKULTEM_SYNC = window.KKULTEM_SYNC || {};
  window.KKULTEM_SYNC.__ready = false;
  window.KKULTEM_SYNC.init = init;
  window.KKULTEM_SYNC.open = openModal;
  window.KKULTEM_SYNC.close = closeModal;
  window.KKULTEM_SYNC.state = function () { return window.KKULTEM_SYNC.__state ? window.KKULTEM_SYNC.__state() : null; };
})();


/* ===========================================================================
 * KKULTEM Studio 회원 전용 잠금 게이트 (비로그인 · 링크만 받은 다른 도구 차단)
 * ---------------------------------------------------------------------------
 * · /apps/<slug>/ 앱 페이지가 열리면 가장 먼저 회원 로그인 여부를 확인한다.
 * · 회원 세션 토큰(localStorage 'kkultem.studio.auth', 64자리 hex)이 있고
 *   https://mathon-web.vercel.app/api/studio-auth?action=me 로 유효함이 확인되면
 *   아무것도 하지 않고 앱을 그대로 연다. (로그인한 정식·체험 회원 100% 정상 이용)
 * · 토큰이 없거나 · 틀렸거나 · 만료됐으면 앱 화면 대신 로그인 잠금 오버레이를 띄운다.
 * · 로컬(file:// · localhost) 개발 환경에서도 잠그지 않는다.
 * · 앱이 자체 게이트(apps/shared/studio-gate.js · KK_STUDIO_GATE)를 이미 쓰는 경우
 *   (식당·뷰티·세탁 3종)에는 겹치지 않도록 이 게이트는 아무것도 하지 않는다.
 * · 정적 사이트(GitHub Pages) 특성상 소스 자체는 공개 — 이 게이트는 링크만 받은
 *   방문자 · 다른 도구가 앱 화면을 그대로 둘러보는 것을 막는 1차 잠금이다.
 * =========================================================================== */
(function () {
  'use strict';
  try {
    var TOKEN_KEY = 'kkultem.studio.auth';
    var VERIFY_KEY = 'kkultem.studio.lock.v1';
    var AUTH_ME_URL = 'https://mathon-web.vercel.app/api/studio-auth?action=me';
    var STUDIO_ROOT = 'https://kkultem.github.io/studio/';
    var TOKEN_RE = /^[0-9a-fA-F]{64}$/;
    var CACHE_FRESH_MS = 12 * 60 * 60 * 1000; /* 12시간 — 이 안이면 오프라인도 통과 */
    var ROOT_ID = 'kkultem-lock-root';
    var STYLE_ID = 'kkultem-lock-style';

    var phase = 'idle'; /* idle(앱 열림) | checking(확인 중) | locked(잠금) */
    var tokenFp = '';
    var verifying = false;
    var rootEl = null;
    var observer = null;

    function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
    function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

    function isLocal() {
      try {
        var h = location.hostname;
        return location.protocol === 'file:' || h === 'localhost' || h === '127.0.0.1' || h === '';
      } catch (e) { return false; }
    }
    function detectLang() {
      try {
        var q = new URLSearchParams(location.search).get('lang');
        if (q === 'en' || q === 'ko') return q;
        var m = /^\/apps\/([a-z0-9-]+)/i.exec(location.pathname || '');
        var slug = m ? m[1].toLowerCase() : '';
        if (slug) {
          var v = lsGet('kkultem_' + slug + '_lang');
          if (v === 'en' || v === 'ko') return v;
        }
        var d = String(document.documentElement.getAttribute('lang') || '').toLowerCase();
        if (d.indexOf('en') === 0) return 'en';
      } catch (e) {}
      return 'ko';
    }

    function readToken() {
      var t = lsGet(TOKEN_KEY) || '';
      return TOKEN_RE.test(t) ? t : '';
    }
    /* 토큰을 그대로 저장하지 않기 위한 짧은 지문 (FNV-1a 32bit + 길이) */
    function fingerprint(tok) {
      var h = 0x811c9dc5;
      for (var i = 0; i < tok.length; i++) {
        h ^= tok.charCodeAt(i);
        h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
      }
      return ('00000000' + h.toString(16)).slice(-8) + '-' + tok.length;
    }
    function readCache(fp) {
      try {
        var raw = lsGet(VERIFY_KEY);
        if (!raw) return null;
        var c = JSON.parse(raw);
        if (!c || c.fp !== fp) return null;
        return c;
      } catch (e) { return null; }
    }
    function writeCache(fp) { lsSet(VERIFY_KEY, JSON.stringify({ fp: fp, at: Date.now() })); }

    function verifyToken(token) {
      return new Promise(function (resolve) {
        var done = false;
        var timer = setTimeout(function () { if (!done) { done = true; resolve('error'); } }, 6000);
        try {
          fetch(AUTH_ME_URL, {
            method: 'GET',
            cache: 'no-store',
            headers: { 'Accept': 'application/json', 'Authorization': 'Bearer ' + token }
          }).then(function (res) {
            return res.json().catch(function () { return null; }).then(function (json) {
              if (done) return;
              done = true; clearTimeout(timer);
              if (res.status === 200 && json && json.ok === true) resolve('ok');
              else if (res.status === 401 || res.status === 403) resolve('invalid');
              else resolve('error');
            });
          }).catch(function () {
            if (!done) { done = true; clearTimeout(timer); resolve('error'); }
          });
        } catch (e) {
          if (!done) { done = true; clearTimeout(timer); resolve('error'); }
        }
      });
    }

    var LOCK_TXT = {
      ko: {
        checkingTitle: '로그인 확인 중…',
        checkingSub: '잠시만 기다려 주세요.',
        title: 'KKULTEM Studio 회원 로그인 후 이용 가능',
        sub: '이 앱은 KKULTEM Studio 회원 전용이에요. 계정이 없으면 7일 무료 체험으로 시작할 수 있어요.',
        login: 'KKULTEM Studio 로그인',
        retry: '다시 시도'
      },
      en: {
        checkingTitle: 'Checking your login…',
        checkingSub: 'One moment, please.',
        title: 'Log in to KKULTEM Studio to use this app',
        sub: 'This app is for KKULTEM Studio members. New here? Start a 7-day free trial.',
        login: 'Log in to KKULTEM Studio',
        retry: 'Try again'
      }
    };

    function ensureStyle() {
      if (document.getElementById(STYLE_ID)) return;
      var st = document.createElement('style');
      st.id = STYLE_ID;
      st.textContent = [
        'html.kkultem-lock,html.kkultem-lock body{overflow:hidden!important;height:100%!important}',
        'html.kkultem-lock body > *:not(#' + ROOT_ID + '){display:none!important}',
        '#' + ROOT_ID + '{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;background:#f6f7fb;color:#111827;font-family:Pretendard,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-sizing:border-box}',
        '#' + ROOT_ID + ' *{box-sizing:border-box}',
        '#' + ROOT_ID + ' .klock-card{width:100%;max-width:380px;background:#fff;border:1px solid #e5e7eb;border-radius:20px;padding:30px 24px 24px;text-align:center;box-shadow:0 18px 50px -28px rgba(15,23,42,.35)}',
        '#' + ROOT_ID + ' .klock-badge{width:52px;height:52px;margin:0 auto 10px;border-radius:15px;background:#0f172a;color:#fff;font-weight:800;font-size:24px;line-height:52px}',
        '#' + ROOT_ID + ' .klock-brand{font-size:13px;font-weight:700;letter-spacing:.02em;color:#64748b;margin-bottom:14px}',
        '#' + ROOT_ID + ' .klock-lock{font-size:32px;line-height:1;margin-bottom:10px}',
        '#' + ROOT_ID + ' h1{margin:0 0 8px;font-size:19px;line-height:1.4;font-weight:800;color:#0f172a}',
        '#' + ROOT_ID + ' .klock-sub{margin:0 0 18px;font-size:13.5px;line-height:1.55;color:#475569}',
        '#' + ROOT_ID + ' .klock-btn{display:block;width:100%;padding:14px 16px;border-radius:14px;font-size:15px;font-weight:700;text-decoration:none;cursor:pointer;border:0;font-family:inherit;line-height:1.3}',
        '#' + ROOT_ID + ' .klock-primary{background:#0f172a;color:#fff}',
        '#' + ROOT_ID + ' .klock-ghost{margin-top:9px;background:#f1f5f9;color:#334155}'
      ].join('');
      (document.head || document.documentElement).appendChild(st);
    }

    function render() {
      if (phase === 'idle') return;
      ensureStyle();
      var lang = detectLang();
      var t = LOCK_TXT[lang] || LOCK_TXT.ko;
      var body = document.body || document.documentElement;
      if (!rootEl) {
        rootEl = document.createElement('div');
        rootEl.id = ROOT_ID;
        rootEl.setAttribute('role', 'dialog');
        rootEl.setAttribute('aria-modal', 'true');
      }
      if (rootEl.parentNode !== body) body.appendChild(rootEl);
      var html;
      if (phase === 'checking') {
        html = '<div class="klock-card"><div class="klock-badge">K</div><div class="klock-brand">KKULTEM Studio</div><div class="klock-lock" aria-hidden="true">🔒</div><h1>' + t.checkingTitle + '</h1><p class="klock-sub">' + t.checkingSub + '</p></div>';
      } else {
        html = '<div class="klock-card"><div class="klock-badge">K</div><div class="klock-brand">KKULTEM Studio</div><div class="klock-lock" aria-hidden="true">🔒</div><h1>' + t.title + '</h1><p class="klock-sub">' + t.sub + '</p><a class="klock-btn klock-primary" href="' + STUDIO_ROOT + '?lang=' + lang + '" target="_blank" rel="noopener">' + t.login + '</a><button type="button" class="klock-btn klock-ghost" data-klock-retry="1">' + t.retry + '</button></div>';
      }
      if (rootEl.getAttribute('data-phase') !== phase) {
        rootEl.innerHTML = html;
        rootEl.setAttribute('data-phase', phase);
        var retry = rootEl.querySelector('[data-klock-retry]');
        if (retry) retry.addEventListener('click', function () { evaluate(); });
      }
    }

    function enterLock(nextPhase) {
      phase = nextPhase;
      try { document.documentElement.classList.add('kkultem-lock'); } catch (e) {}
      render();
      if (!observer && typeof MutationObserver === 'function' && document.body) {
        observer = new MutationObserver(function () {
          if (phase === 'idle') return;
          if (rootEl && rootEl.parentNode !== document.body) {
            try { document.body.appendChild(rootEl); } catch (e) {}
          }
        });
        try { observer.observe(document.body, { childList: true }); } catch (e) {}
      }
    }
    function leaveLock() {
      phase = 'idle';
      try { document.documentElement.classList.remove('kkultem-lock'); } catch (e) {}
      if (observer) { try { observer.disconnect(); } catch (e) {} observer = null; }
      if (rootEl && rootEl.parentNode) { try { rootEl.parentNode.removeChild(rootEl); } catch (e) {} }
      rootEl = null;
    }

    function revalidate(token, f) {
      if (verifying) return;
      verifying = true;
      verifyToken(token).then(function (r) {
        verifying = false;
        if (tokenFp !== f) return;
        if (r === 'ok') { writeCache(f); return; }
        if (r === 'invalid') enterLock('locked');
      });
    }

    function evaluate() {
      var token = readToken();
      if (!token) {
        tokenFp = '';
        enterLock('locked');
        return Promise.resolve();
      }
      var f = fingerprint(token);
      tokenFp = f;
      var cached = readCache(f);
      if (cached && (Date.now() - Number(cached.at || 0)) < CACHE_FRESH_MS) {
        leaveLock();
        revalidate(token, f);
        return Promise.resolve();
      }
      enterLock('checking');
      return verifyToken(token).then(function (r) {
        if (tokenFp !== f) return;
        if (r === 'ok') { writeCache(f); leaveLock(); return; }
        if (r === 'invalid') { enterLock('locked'); return; }
        if (cached) { leaveLock(); return; } /* 네트워크 오류 — 전에 확인된 기기라면 오프라인 허용 */
        enterLock('locked');
      });
    }

    function start() {
      /* 앱에 자체 회원 게이트(studio-gate.js)가 이미 있으면 겹치지 않게 맡긴다 */
      if (window.KK_STUDIO_GATE || isLocal()) { leaveLock(); return; }
      window.addEventListener('storage', function (e) {
        if (e && e.key && e.key !== TOKEN_KEY) return;
        evaluate();
      });
      document.addEventListener('visibilitychange', function () {
        if (!document.hidden && phase !== 'idle') evaluate();
      });
      window.addEventListener('focus', function () { if (phase !== 'idle') evaluate(); });
      evaluate();
    }

    window.KKULTEM_LOCK = {
      phase: function () { return phase; },
      evaluate: function () { return evaluate(); }
    };

    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start);
  } catch (e) {
    /* 잠금 게이트 오류가 앱 동작을 막지 않는다 */
  }
})();
