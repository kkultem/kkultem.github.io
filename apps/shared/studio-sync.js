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
    laundry: { ko: '세탁소·수선샵 OS', en: 'Laundry & Alterations OS' },
    carcare: { ko: '카케어·썬팅·세차샵 OS', en: 'Car Care OS' },
    beauty: { ko: '뷰티·네일·속눈썹샵 OS', en: 'Beauty Salon OS' },
    pet: { ko: '펫케어 OS', en: 'Pet Care OS' },
    field: { ko: '출장설비 OS', en: 'Field Service OS' },
    fitness: { ko: '필라테스·PT·요가 스튜디오 OS', en: 'Pilates · PT · Yoga Studio OS' },
    flower: { ko: '꽃집·주문케이크·디저트 OS', en: 'Flower Shop · Custom Cake · Dessert OS' },
    photo: { ko: '사진관·셀프스튜디오 OS', en: 'Photo Studio · Self Studio OS' },
    stay: { ko: '펜션·게스트하우스·독채 숙소 OS', en: 'Pension · Guesthouse · Stay OS' },
    tutor: { ko: '교습소·공부방·개인레슨 OS', en: 'Tutoring · Study Room · Private Lesson OS' },
    cafe: { ko: '카페·베이커리·소형식당 OS', en: 'Cafe · Bakery · Small Restaurant OS' },
    hair: { ko: '미용실·헤어·바버샵 OS', en: 'Hair Salon · Barber OS' },
    repair: { ko: '휴대폰·노트북·가전 수리점 OS', en: 'Phone · Laptop · Appliance Repair OS' },
    space: { ko: '스터디카페·공유오피스·연습실 공간대여 OS', en: 'Study Cafe · Coworking · Practice Room OS' },
    workshop: { ko: '공방·원데이클래스·체험 스튜디오 OS', en: 'Craft Workshop · One-day Class · Experience Studio OS' },
    rental: { ko: '카메라·캠핑·행사·악기 렌탈샵 OS', en: 'Camera · Camping · Event AV · Instrument Rental Shop OS' },
    bike: { ko: '자전거·전기자전거·전동킥보드 수리·대여·정기점검 OS', en: 'Bike · E-bike · Kick Scooter Repair · Rental OS' },
    dojo: { ko: '태권도·무술·격투기 도장 OS', en: 'Taekwondo · Martial Arts Dojang OS' },
    property: { ko: '임대관리·부동산 관리 OS', en: 'Property Management OS' },
    seller: { ko: '이커머스·스마트스토어·마켓 셀러 OS', en: 'E-commerce Seller OS' },
    agency: { ko: '영상·콘텐츠 제작 에이전시 OS', en: 'Video & Content Agency OS' },
    optical: { ko: '안경원·치과기공·광학랩 OS', en: 'Optical · Dental Lab OS' }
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
      return data;
    } catch (e) { return null; }
  }

  function localSizeBytes() {
    var raw = lsGet(config.storeKey);
    return raw ? raw.length : 0;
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
      + '.ks-conflict-box span{font-size:12px;color:#475569;font-weight:600}';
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
  }

  /* ------------------------------------------------------------------ */
  /* localStorage 훅                                                      */
  /* ------------------------------------------------------------------ */

  function onStorageWrite(key) {
    if (!config) return;
    if (key === config.storeKey) {
      if (S.applying) return;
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
      if (!document.hidden) checkNow();
    });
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
      else if (e.key === config.storeKey && e.newValue && e.newValue !== e.oldValue && S.token && !S.applying) {
        markDirty();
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

    window.KKULTEM_SYNC.__ready = true;
    window.KKULTEM_SYNC.__state = function () {
      return {
        app: S.app, token: !!S.token, email: S.email, rev: S.rev, dirty: S.dirty, blocked: S.blocked,
        seeded: S.seeded, status: S.status, clientId: S.clientId, lastSyncAt: S.lastSyncAt,
        backups: S.backups.map(function (b) { return { id: b.id, kind: b.kind, rev: b.rev, createdAt: b.createdAt, sizeBytes: b.sizeBytes }; }),
        conflict: S.conflict ? { serverRev: S.conflict.serverRev, serverUpdatedAt: S.conflict.serverUpdatedAt } : null,
        modalOpen: S.modalOpen, view: S.view, lang: S.lang
      };
    };
    window.KKULTEM_SYNC.__pull = function () { return doPull(false); };
    window.KKULTEM_SYNC.__push = function () { return doPush(S.rev, false); };
  }

  window.KKULTEM_SYNC = window.KKULTEM_SYNC || {};
  window.KKULTEM_SYNC.__ready = false;
  window.KKULTEM_SYNC.init = init;
  window.KKULTEM_SYNC.open = openModal;
  window.KKULTEM_SYNC.close = closeModal;
  window.KKULTEM_SYNC.state = function () { return window.KKULTEM_SYNC.__state ? window.KKULTEM_SYNC.__state() : null; };
})();
