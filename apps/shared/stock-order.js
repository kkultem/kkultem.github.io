/*!
 * 만능실장 — 공통 재고·자동 발주 플러그인 (stock-order.js)  ·  v1.0
 * ---------------------------------------------------------------------------
 * 한 줄로 붙이면 모든 업종 앱에 「📦 재고·발주」 무기 탭이 생긴다.
 *   <script src="../shared/stock-order.js" data-app="{slug}"></script>
 *   (또는 window.KKULTEM_STOCK.init({ app: 'laundry' }))
 *
 * 비침습(non-invasive) 원칙
 *   · 기존 앱의 비즈니스 로직 · localStorage · 디자인을 1줄도 건드리지 않는다.
 *   · 데이터는 독립 키(localStorage 'kso_v1_{slug}')에만 저장 → 앱 데이터와 충돌 0.
 *   · 화면은 우측 하단 플로팅 버튼(📦 재고·발주) + 자체 오버레이(#ksoModal)만 추가.
 *   · studio-sync.js 가 kso_v1_{slug} 를 앱 데이터와 함께 클라우드 동기화 · 백업한다.
 *
 * 기능
 *   1) 재고 — 거래처별(기본) / 품목별 · ⚡ 자동 발주(기준 이하 자동 담김, 기준·기본 수량 인라인 수정)
 *            / ✋ 수동 발주([＋ 발주에 담기] 원탭) 분리 · 큰 +/− 실사 · 품목·거래처 추가/수정/삭제
 *   2) 발주서 — 거래처별 자동/수동 분리 합산 · MOQ 경고 · [문구 복사] · [문자 보내기(sms:)] · [발주 확정 → 입고 대기]
 *   3) 입고 검수 — 전체 입고 / 일부 입고(누락 재요청 문자) / 미도착(독촉 문자) · 단가 인상 경고(+N%)
 *   4) 업종별 샘플 프리셋 자동 탑재 · KO/EN 완전 대응 · 모바일 390px
 */
(function () {
  'use strict';
  if (window.KKULTEM_STOCK && window.KKULTEM_STOCK.__ready) return;

  var scriptEl = (typeof document !== 'undefined') ? document.currentScript : null;
  var APP = scriptEl ? String(scriptEl.getAttribute('data-app') || '') : '';
  var USD_RATE = 1380;
  var LS_PREFIX = 'kso_v1_';
  var DB_VER = 1;
  var MAX_ORDERS = 120;

  /* ------------------------------------------------------------------ */
  /* 기본 유틸                                                            */
  /* ------------------------------------------------------------------ */
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { d = (d instanceof Date) ? d : new Date(d); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function todayYmd() { return ymd(new Date()); }
  function addDays(dateYmd, n) { var d = new Date(dateYmd + 'T00:00:00'); d.setDate(d.getDate() + n); return ymd(d); }
  function nowISO() { return new Date().toISOString(); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function uid(p) { return p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function intOf(v, d) { var n = parseInt(String(v == null ? '' : v).replace(/[^0-9\-]/g, ''), 10); return isNaN(n) ? d : n; }
  function numOf(v, d) { var n = Number(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isNaN(n) ? d : n; }
  function round2(n) { return Math.round(Number(n || 0) * 100) / 100; }
  function qtyText(n) { var v = round2(n); return (Math.abs(v - Math.round(v)) < 0.005) ? String(Math.round(v)) : String(v); }
  function pctText(n) { var v = Math.round(Number(n || 0) * 10) / 10; return (v > 0 ? '+' : '') + v.toFixed(1) + '%'; }

  /* ------------------------------------------------------------------ */
  /* 상태                                                                 */
  /* ------------------------------------------------------------------ */
  var st = {
    app: APP,
    lang: 'ko',
    db: null,
    open: false,
    mounted: false,
    ui: {
      tab: 'stock',
      view: 'supplier',
      sup: 'all',
      q: '',
      sub: null,          /* { type:'item'|'sup'|'recv'|'msg'|'confirm', ... } */
      confirmBack: null,  /* 확인 모달을 취소했을 때 되돌아갈 입력 화면 */
      flash: null,        /* { kind:'warn'|'ok'|'blue', text:'' } */
      recv: null          /* { orderId, qty:{idx:val}, price:{idx:val} } */
    },
    prevOverflow: null
  };

  function L(ko, en) { return st.lang === 'en' ? en : ko; }

  function detectLang() {
    /* 앱이 지금 보여주는 언어를 그대로 따라간다: 앱은 렌더할 때마다 <html lang> 을 바꿔요 */
    try { var dl = String(document.documentElement.lang || '').toLowerCase().slice(0, 2); if (dl === 'ko' || dl === 'en') return dl; } catch (e) {}
    try { var own = lsGet('kkultem_' + st.app + '_lang'); if (own === 'ko' || own === 'en') return own; } catch (e) {}
    try { var q = new URLSearchParams(location.search).get('lang'); if (q === 'ko' || q === 'en') return q; } catch (e) {}
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i) || '';
        if (/_?lang$/i.test(k)) { var v = lsGet(k); if (v === 'ko' || v === 'en') return v; }
      }
    } catch (e) {}
    try { if (String(navigator.language || '').toLowerCase().indexOf('ko') === 0) return 'ko'; } catch (e) {}
    try { if (Intl.DateTimeFormat().resolvedOptions().timeZone === 'Asia/Seoul') return 'ko'; } catch (e) {}
    return 'en';
  }

  /* ------------------------------------------------------------------ */
  /* 표기 유틸                                                            */
  /* ------------------------------------------------------------------ */
  function money(krw) {
    var n = Math.round(Number(krw) || 0);
    if (st.lang === 'en') {
      var u = Math.abs(n) / USD_RATE;
      var s = u >= 100 ? Math.round(u).toLocaleString('en-US') : u.toFixed(2);
      return (n < 0 ? '-' : '') + '$' + s;
    }
    return (n < 0 ? '-' : '') + '₩' + Math.abs(n).toLocaleString('ko-KR');
  }
  var MON_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DAY_KO = ['일', '월', '화', '수', '목', '금', '토'];
  var DAY_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function dowOf(dateYmd) { var p = String(dateYmd).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]).getDay(); }
  function fmtDate(dateYmd, withWd) {
    if (!dateYmd) return '-';
    var p = String(dateYmd).split('-').map(Number);
    if (p.length < 3 || isNaN(p[0])) return String(dateYmd);
    var wd = dowOf(dateYmd);
    if (st.lang === 'en') return (MON_EN[p[1] - 1] || p[1]) + ' ' + p[2] + (withWd ? ' (' + DAY_EN[wd] + ')' : '');
    return p[1] + '.' + p[2] + (withWd ? ' (' + DAY_KO[wd] + ')' : '');
  }
  function daysBetween(a, b) { var A = new Date(a + 'T00:00:00'), B = new Date(b + 'T00:00:00'); return Math.round((B - A) / 86400000); }

  /* ------------------------------------------------------------------ */
  /* 업종별 샘플 프리셋                                                    */
  /*   suppliers: [nameKo, nameEn, phone, moq, memoKo, memoEn]            */
  /*   items: [ko, en, supIdx, unitKo, unitEn, oUnitKo, oUnitEn,          */
  /*           packQty, stock, reorderAt, orderQty, price, 'm'?]          */
  /* ------------------------------------------------------------------ */
  var PRESETS = {
    laundry: {
      sup: [
        ['세탁용품 도매', 'Laundry Supply Wholesale', '010-3111-2201', 50000, '오전 11시 마감 · 다음 날 배송', 'Cut-off 11 AM · next-day delivery'],
        ['포장·소모품마트', 'Packaging & Supplies Mart', '010-3111-2202', 30000, '오후 4시 마감 · 당일 배송', 'Cut-off 4 PM · same-day delivery']
      ],
      items: [
        ['드라이 세제', 'Dry-cleaning detergent', 0, 'L', 'L', '통', 'tub', 1, 3, 5, 2, 42000],
        ['퍼크렌 솔벤트', 'Perchloroethylene solvent', 0, 'L', 'L', '말통', 'drum', 1, 2, 4, 1, 68000],
        ['얼룩 제거제', 'Stain remover', 0, '병', 'bottle', '박스', 'case', 12, 14, 6, 1, 96000],
        ['옷걸이', 'Hangers', 1, '개', 'pc', '묶음', 'bundle', 50, 60, 100, 2, 18000],
        ['비닐 롤백', 'Plastic roll bags', 1, '롤', 'roll', '박스', 'case', 10, 8, 10, 1, 32000],
        ['포장 비닐 (대형)', 'Large garment bags', 1, '장', 'sheet', '묶음', 'bundle', 100, 20, 0, 3, 24000, 'm']
      ]
    },
    carcare: {
      sup: [
        ['썬팅·코팅 자재상', 'Film & Coating Supply', '010-3122-3301', 100000, '오후 3시 마감 · 다음 날 배송', 'Cut-off 3 PM · next-day delivery'],
        ['세차용품 도매', 'Car Wash Supply', '010-3122-3302', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['썬팅 필름 (15%)', 'Window tint film 15%', 0, '롤', 'roll', '롤', 'roll', 1, 1, 2, 2, 180000],
        ['세라믹 코팅제', 'Ceramic coating', 0, '병', 'bottle', '박스', 'case', 6, 3, 4, 1, 132000],
        ['PPF 필름', 'PPF film', 0, '롤', 'roll', '롤', 'roll', 1, 2, 1, 1, 240000],
        ['컴파운드 (광택제)', 'Compound polish', 0, '병', 'bottle', '박스', 'case', 6, 4, 0, 1, 78000, 'm'],
        ['극세사 타월', 'Microfiber towels', 1, '장', 'pc', '묶음', 'bundle', 10, 25, 40, 4, 28000],
        ['세차 샴푸', 'Car wash shampoo', 1, 'L', 'L', '통', 'tub', 1, 2, 3, 2, 24000],
        ['실내 광택제', 'Interior dressing', 1, '병', 'bottle', '박스', 'case', 12, 15, 6, 1, 72000]
      ]
    },
    beauty: {
      sup: [
        ['네일·속눈썹 도매', 'Nail & Lash Supply', '010-3133-4401', 50000, '오후 2시 마감 · 다음 날 배송', 'Cut-off 2 PM · next-day delivery'],
        ['위생·소모품몰', 'Hygiene & Supplies', '010-3133-4402', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['젤 네일 컬러', 'Gel nail colour', 0, '병', 'bottle', '박스', 'case', 6, 4, 6, 2, 54000],
        ['속눈썹 글루', 'Lash glue', 0, '개', 'pc', '박스', 'case', 5, 2, 3, 1, 45000],
        ['하드 왁스', 'Hard wax', 0, '개', 'pc', '박스', 'case', 6, 12, 6, 1, 66000],
        ['네일 리무버', 'Nail remover', 0, '병', 'bottle', '박스', 'case', 12, 5, 0, 1, 36000, 'm'],
        ['일회용 퍼프', 'Disposable puffs', 1, '봉', 'pack', '박스', 'case', 10, 6, 10, 2, 30000],
        ['손소독제', 'Hand sanitiser', 1, '병', 'bottle', '박스', 'case', 12, 3, 6, 1, 42000],
        ['눈썹 칼날', 'Brow blades', 1, '팩', 'pack', '박스', 'case', 20, 40, 20, 1, 24000]
      ]
    },
    hair: {
      sup: [
        ['미용 재료 도매', 'Salon Product Wholesale', '010-3144-5501', 60000, '오전 11시 마감 · 다음 날 배송', 'Cut-off 11 AM · next-day delivery'],
        ['살롱 소모품 도매', 'Salon Supplies', '010-3144-5502', 30000, '오후 4시 마감 · 당일 배송', 'Cut-off 4 PM · same-day delivery']
      ],
      items: [
        ['염색약', 'Hair colour cream', 0, '튜브', 'tube', '박스', 'case', 12, 8, 12, 2, 48000],
        ['펌제 (1제)', 'Perm lotion', 0, '병', 'bottle', '박스', 'case', 12, 5, 6, 1, 54000],
        ['산화제 (6%)', 'Developer 6%', 0, '병', 'bottle', '박스', 'case', 12, 2, 3, 1, 36000],
        ['탈색제', 'Bleach powder', 0, '통', 'tub', '박스', 'case', 6, 8, 4, 1, 60000],
        ['샴푸 (대용량)', 'Shampoo (bulk)', 1, '통', 'tub', '박스', 'case', 4, 2, 4, 1, 72000],
        ['살롱 타월', 'Salon towels', 1, '장', 'pc', '묶음', 'bundle', 20, 30, 40, 2, 36000],
        ['일회용 가운', 'Disposable gowns', 1, '장', 'pc', '박스', 'case', 50, 20, 0, 1, 45000, 'm']
      ]
    },
    cafe: {
      sup: [
        ['커피 원두 도매', 'Coffee Roaster', '010-3155-6601', 50000, '매일 새벽 로스팅 · 당일 배송', 'Roasted daily · same-day delivery'],
        ['카페 식자재·소모품', 'Cafe Supplies Mart', '010-3155-6602', 40000, '오후 6시 마감 · 다음 날 배송', 'Cut-off 6 PM · next-day delivery']
      ],
      items: [
        ['원두 (하우스 블렌드)', 'House blend beans', 0, 'kg', 'kg', '봉', 'bag', 1, 3, 6, 4, 28000],
        ['디카페인 원두', 'Decaf beans', 0, 'kg', 'kg', '봉', 'bag', 1, 4, 2, 1, 32000],
        ['우유 (1L)', 'Milk 1L', 1, '개', 'ea', '박스', 'case', 12, 8, 12, 2, 26400],
        ['테이크아웃 컵 (16oz)', 'Takeout cups 16oz', 1, '개', 'ea', '박스', 'case', 500, 300, 500, 2, 42000],
        ['빨대', 'Straws', 1, '개', 'ea', '박스', 'case', 1000, 400, 300, 1, 18000],
        ['바닐라 시럽', 'Vanilla syrup', 1, '병', 'bottle', '박스', 'case', 6, 4, 0, 1, 48000, 'm']
      ]
    },
    pet: {
      sup: [
        ['반려동물 용품 도매', 'Pet Grooming Supply', '010-3166-7701', 50000, '오후 3시 마감 · 다음 날 배송', 'Cut-off 3 PM · next-day delivery'],
        ['위생·소모품몰', 'Hygiene & Supplies', '010-3166-7702', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['반려견 샴푸', 'Dog shampoo', 0, '통', 'tub', '박스', 'case', 6, 2, 4, 1, 54000],
        ['미용 가위 날', 'Grooming blade', 0, '개', 'ea', '박스', 'case', 10, 3, 3, 1, 48000],
        ['디탱글러 스프레이', 'Detangling spray', 0, '병', 'bottle', '박스', 'case', 6, 5, 2, 1, 42000],
        ['배변 패드', 'Pee pads', 1, '장', 'ea', '박스', 'case', 100, 120, 200, 3, 36000],
        ['소독 티슈', 'Disinfectant wipes', 1, '통', 'tub', '박스', 'case', 12, 6, 8, 1, 30000],
        ['목욕 타월', 'Bath towels', 1, '장', 'ea', '묶음', 'bundle', 10, 20, 0, 1, 24000, 'm']
      ]
    },
    flower: {
      sup: [
        ['꽃포장 자재상', 'Floral Supply House', '010-3177-8801', 40000, '오전 10시 마감 · 다음 날 배송', 'Cut-off 10 AM · next-day delivery'],
        ['부자재·화훼 도매', 'Florist Sundries', '010-3177-8802', 30000, '오후 4시 마감 · 당일 배송', 'Cut-off 4 PM · same-day delivery']
      ],
      items: [
        ['포장지 (크라프트)', 'Kraft wrapping paper', 0, '장', 'ea', '묶음', 'bundle', 20, 30, 60, 3, 18000],
        ['오아시스 (플로럴 폼)', 'Floral foam', 0, '개', 'ea', '박스', 'case', 20, 8, 10, 1, 24000],
        ['리본 (새틴 25mm)', 'Satin ribbon 25mm', 0, '롤', 'roll', '박스', 'case', 10, 12, 5, 1, 32000],
        ['유리 화병 (중)', 'Glass vase (M)', 1, '개', 'ea', '박스', 'case', 12, 10, 6, 1, 60000],
        ['조화 (시즌)', 'Artificial flowers (seasonal)', 1, '송이', 'sprig', '단', 'bundle', 10, 20, 0, 2, 15000, 'm'],
        ['포장 테이프', 'Packing tape', 1, '롤', 'roll', '박스', 'case', 12, 4, 6, 1, 18000]
      ]
    },
    repair: {
      sup: [
        ['부품 도매 (액정·배터리)', 'Parts Wholesale (Screens · Batteries)', '010-3188-9901', 200000, '오후 2시 마감 · 다음 날 배송', 'Cut-off 2 PM · next-day delivery'],
        ['수리 소모품', 'Repair Consumables', '010-3188-9902', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['액정 (A급)', 'LCD screen (A-grade)', 0, '개', 'ea', '박스', 'case', 10, 3, 5, 1, 380000],
        ['배터리 (정품)', 'Battery (genuine)', 0, '개', 'ea', '박스', 'case', 10, 4, 6, 1, 120000],
        ['강화유리 필름', 'Tempered glass', 0, '장', 'ea', '묶음', 'bundle', 50, 30, 40, 2, 45000],
        ['충전 포트', 'Charging port', 0, '개', 'ea', '박스', 'case', 20, 12, 6, 1, 90000],
        ['방수 접착 테이프', 'Waterproof adhesive tape', 1, '롤', 'roll', '박스', 'case', 10, 4, 6, 1, 24000],
        ['알코올 세정제', 'Alcohol cleaner', 1, '통', 'tub', '박스', 'case', 12, 5, 0, 1, 30000, 'm'],
        ['니트릴 장갑', 'Nitrile gloves', 1, '박스', 'box', '박스', 'case', 10, 6, 8, 1, 36000]
      ]
    },
    agency: {
      sup: [
        ['영상장비 렌탈샵', 'Video Gear Rental', '010-3199-1101', 100000, '오전 10시 마감 · 당일 픽업', 'Cut-off 10 AM · same-day pickup'],
        ['문구·소모품마트', 'Office & Grip Supplies', '010-3199-1102', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['V마운트 배터리', 'V-mount battery', 0, '개', 'ea', '개', 'ea', 1, 2, 3, 2, 89000],
        ['LED 조명 패널', 'LED panel light', 0, '대', 'ea', '대', 'ea', 1, 1, 1, 1, 150000],
        ['삼각대', 'Tripod', 0, '개', 'ea', '개', 'ea', 1, 4, 2, 1, 120000],
        ['마스킹 테이프', 'Gaffer tape', 1, '롤', 'roll', '박스', 'case', 12, 5, 8, 1, 36000],
        ['SD카드 128GB', 'SD card 128GB', 1, '개', 'ea', '박스', 'case', 10, 2, 0, 1, 250000, 'm'],
        ['메모리 리더', 'Card reader', 1, '개', 'ea', '박스', 'case', 10, 4, 3, 1, 80000]
      ]
    },
    bike: {
      sup: [
        ['자전거 부품 도매', 'Bike Parts Wholesale', '010-3211-2201', 50000, '오후 3시 마감 · 다음 날 배송', 'Cut-off 3 PM · next-day delivery'],
        ['자전거 용품 도매', 'Bike Accessories', '010-3211-2202', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['브레이크 패드', 'Brake pads', 0, '세트', 'set', '박스', 'case', 10, 4, 6, 1, 45000],
        ['튜브 (26인치)', 'Inner tube 26"', 0, '개', 'ea', '박스', 'case', 10, 3, 5, 1, 35000],
        ['체인 오일', 'Chain lube', 0, '병', 'bottle', '박스', 'case', 12, 8, 4, 1, 60000],
        ['변속 케이블', 'Shift cable', 0, '개', 'ea', '박스', 'case', 20, 10, 0, 1, 30000, 'm'],
        ['헬멧 (성인)', 'Helmet (adult)', 1, '개', 'ea', '박스', 'case', 6, 5, 3, 1, 90000],
        ['자전거 장갑', 'Cycling gloves', 1, '켤레', 'pair', '박스', 'case', 12, 6, 8, 1, 48000],
        ['펑크 패치', 'Puncture patch kit', 1, '세트', 'set', '박스', 'case', 20, 12, 15, 1, 40000]
      ]
    },
    dojo: {
      sup: [
        ['도장 용품 도매', 'Martial Arts Supply', '010-3222-3301', 50000, '오후 3시 마감 · 다음 날 배송', 'Cut-off 3 PM · next-day delivery'],
        ['위생·소모품몰', 'Hygiene & Supplies', '010-3222-3302', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['줄넘기', 'Jump rope', 0, '개', 'ea', '박스', 'case', 20, 8, 10, 1, 40000],
        ['미트 (발차기)', 'Kick pads', 0, '개', 'ea', '박스', 'case', 10, 4, 6, 1, 80000],
        ['도복 (성인)', 'Uniform (adult)', 0, '벌', 'set', '박스', 'case', 10, 12, 6, 1, 250000],
        ['소독제', 'Sanitiser', 1, '통', 'tub', '박스', 'case', 12, 5, 6, 1, 36000],
        ['테이핑 붕대', 'Taping bandage', 1, '롤', 'roll', '박스', 'case', 24, 30, 0, 2, 48000, 'm'],
        ['매트 스프레이', 'Mat spray', 1, '캔', 'can', '박스', 'case', 12, 4, 3, 1, 54000]
      ]
    },
    field: {
      sup: [
        ['설비 부품 도매', 'HVAC Parts Wholesale', '010-3233-4401', 80000, '오후 2시 마감 · 다음 날 배송', 'Cut-off 2 PM · next-day delivery'],
        ['공구·소모품', 'Tools & Supplies', '010-3233-4402', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['에어컨 필터', 'AC filter', 0, '장', 'ea', '박스', 'case', 10, 4, 6, 1, 50000],
        ['냉매 (R410A)', 'Refrigerant R410A', 0, '통', 'cyl', '통', 'cyl', 1, 2, 3, 1, 120000],
        ['드레인 호스', 'Drain hose', 0, '롤', 'roll', '롤', 'roll', 1, 3, 2, 1, 35000],
        ['실리콘 (방수)', 'Silicone sealant', 1, '개', 'ea', '박스', 'case', 10, 5, 8, 1, 40000],
        ['작업 장갑', 'Work gloves', 1, '켤레', 'pair', '박스', 'case', 12, 10, 0, 1, 36000, 'm'],
        ['부직포 시트', 'Non-woven sheet', 1, '장', 'ea', '박스', 'case', 50, 30, 25, 1, 45000]
      ]
    },
    fitness: {
      sup: [
        ['필라테스 기구·용품', 'Pilates Equipment Supply', '010-3244-5501', 60000, '오후 3시 마감 · 다음 날 배송', 'Cut-off 3 PM · next-day delivery'],
        ['위생·소모품몰', 'Hygiene & Supplies', '010-3244-5502', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['링 (매직서클)', 'Pilates ring', 0, '개', 'ea', '박스', 'case', 10, 4, 6, 1, 90000],
        ['세라밴드', 'Resistance band', 0, '개', 'ea', '박스', 'case', 10, 3, 5, 1, 70000],
        ['소프트볼', 'Soft ball', 0, '개', 'ea', '박스', 'case', 10, 8, 4, 1, 50000],
        ['소독 티슈', 'Disinfectant wipes', 1, '통', 'tub', '박스', 'case', 12, 6, 8, 1, 36000],
        ['매트 세정제', 'Mat cleaner', 1, '병', 'bottle', '박스', 'case', 12, 5, 0, 1, 48000, 'm'],
        ['일회용 양말', 'Disposable socks', 1, '켤레', 'pair', '박스', 'case', 50, 30, 25, 1, 45000]
      ]
    },
    optical: {
      sup: [
        ['안경 부품 도매', 'Optical Parts Wholesale', '010-3255-6601', 40000, '오후 3시 마감 · 다음 날 배송', 'Cut-off 3 PM · next-day delivery'],
        ['렌즈 가공 자재', 'Lens Lab Materials', '010-3255-6602', 50000, '오후 4시 마감 · 당일 배송', 'Cut-off 4 PM · same-day delivery']
      ],
      items: [
        ['안경 코받침', 'Nose pads', 0, '개', 'ea', '박스', 'case', 100, 40, 60, 1, 40000],
        ['안경 나사 세트', 'Screw kit', 0, '세트', 'set', '박스', 'case', 10, 4, 6, 1, 30000],
        ['렌즈 크리너', 'Lens cleaner', 0, '병', 'bottle', '박스', 'case', 12, 8, 4, 1, 36000],
        ['안경 케이스', 'Eyeglass case', 0, '개', 'ea', '박스', 'case', 12, 10, 0, 1, 60000, 'm'],
        ['블로킹 패드', 'Blocking pads', 1, '팩', 'pack', '박스', 'case', 10, 3, 6, 1, 55000],
        ['엣지 폴리싱 휠', 'Edge polishing wheel', 1, '개', 'ea', '박스', 'case', 10, 6, 4, 1, 70000],
        ['세척 알코올', 'Cleaning alcohol', 1, 'L', 'L', '말통', 'drum', 4, 2, 3, 1, 48000]
      ]
    },
    photo: {
      sup: [
        ['사진 인화·앨범 제작', 'Print & Album Lab', '010-3266-7701', 50000, '오후 1시 마감 · 다음 날 배송', 'Cut-off 1 PM · next-day delivery'],
        ['촬영 소모품', 'Studio Consumables', '010-3266-7702', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['인화지 (4x6)', 'Photo paper 4x6', 0, '장', 'ea', '박스', 'case', 100, 40, 60, 2, 55000],
        ['앨범 (30p)', 'Album 30p', 0, '권', 'ea', '박스', 'case', 5, 3, 5, 1, 150000],
        ['액자 (A4)', 'Frame A4', 0, '개', 'ea', '박스', 'case', 10, 8, 4, 1, 90000],
        ['배경지 (흰색)', 'Backdrop paper (white)', 1, '롤', 'roll', '롤', 'roll', 1, 2, 3, 1, 45000],
        ['렌즈 클리너', 'Lens wipes', 1, '통', 'tub', '박스', 'case', 12, 5, 0, 1, 30000, 'm'],
        ['모델링 램프', 'Modelling lamp', 1, '개', 'ea', '박스', 'case', 6, 4, 2, 1, 120000]
      ]
    },
    property: {
      sup: [
        ['부동산 사무 용품', 'Property Office Supplies', '010-3277-8801', 30000, '오후 4시 마감 · 다음 날 배송', 'Cut-off 4 PM · next-day delivery'],
        ['청소·관리 용품', 'Cleaning & Maintenance', '010-3277-8802', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['임대차 계약서 양식', 'Lease contract forms', 0, '부', 'pack', '박스', 'case', 20, 6, 10, 1, 30000],
        ['도장 잉크', 'Stamp ink', 0, '개', 'ea', '박스', 'case', 12, 4, 6, 1, 24000],
        ['명함', 'Business cards', 0, '박스', 'box', '박스', 'case', 10, 8, 4, 1, 50000],
        ['도어락 배터리', 'Door lock batteries', 1, '개', 'ea', '박스', 'case', 24, 10, 24, 1, 36000],
        ['종량제 봉투', 'Garbage bags', 1, '장', 'ea', '묶음', 'bundle', 100, 40, 0, 2, 30000, 'm'],
        ['LED 전구 (20W)', 'LED bulb 20W', 1, '개', 'ea', '박스', 'case', 10, 4, 6, 1, 45000]
      ]
    },
    rental: {
      sup: [
        ['렌탈 장비 도매', 'Rental Gear Supply', '010-3288-9901', 100000, '오후 3시 마감 · 다음 날 배송', 'Cut-off 3 PM · next-day delivery'],
        ['위생·소모품몰', 'Hygiene & Supplies', '010-3288-9902', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['텐트 (4인용)', 'Tent (4P)', 0, '개', 'ea', '개', 'ea', 1, 2, 3, 1, 180000],
        ['캠핑 의자', 'Camping chair', 0, '개', 'ea', '개', 'ea', 1, 4, 5, 2, 45000],
        ['버너', 'Stove', 0, '개', 'ea', '개', 'ea', 1, 6, 3, 1, 70000],
        ['장비 소독 세정제', 'Gear sanitiser', 1, '통', 'tub', '박스', 'case', 12, 5, 8, 1, 36000],
        ['부탄 가스', 'Butane gas', 1, '개', 'ea', '박스', 'case', 12, 10, 0, 1, 30000, 'm'],
        ['침낭 세탁 시트', 'Sleeping bag wash sheets', 1, '장', 'ea', '박스', 'case', 24, 20, 12, 1, 42000]
      ]
    },
    seller: {
      sup: [
        ['포장·배송 용품', 'Packing & Shipping Supply', '010-3299-1101', 50000, '오후 2시 마감 · 다음 날 배송', 'Cut-off 2 PM · next-day delivery'],
        ['상품 부자재', 'Product Packaging', '010-3299-1102', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['택배 상자 (3호)', 'Shipping box #3', 0, '장', 'ea', '묶음', 'bundle', 20, 40, 80, 3, 22000],
        ['에어캡 랩', 'Bubble wrap', 0, '롤', 'roll', '롤', 'roll', 1, 2, 4, 2, 28000],
        ['OPP 테이프', 'OPP tape', 0, '롤', 'roll', '박스', 'case', 20, 30, 20, 1, 30000],
        ['택배 라벨 용지', 'Shipping labels', 0, '팩', 'pack', '박스', 'case', 10, 4, 0, 1, 40000, 'm'],
        ['지퍼백 (중)', 'Zipper bags (M)', 1, '장', 'ea', '묶음', 'bundle', 100, 60, 100, 2, 18000],
        ['감사 카드', 'Thank-you cards', 1, '장', 'ea', '묶음', 'bundle', 100, 40, 30, 1, 25000],
        ['스티커 라벨', 'Sticker labels', 1, '장', 'ea', '묶음', 'bundle', 100, 80, 100, 2, 20000]
      ]
    },
    space: {
      sup: [
        ['공간 비품 도매', 'Space Supplies Wholesale', '010-3311-2201', 40000, '오후 4시 마감 · 다음 날 배송', 'Cut-off 4 PM · next-day delivery'],
        ['청소·위생용품', 'Cleaning & Hygiene', '010-3311-2202', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['종이컵', 'Paper cups', 0, '개', 'ea', '박스', 'case', 500, 200, 400, 2, 35000],
        ['화장지', 'Toilet paper', 0, '롤', 'roll', '박스', 'case', 30, 18, 30, 1, 42000],
        ['핸드 타월', 'Paper towels', 0, '장', 'ea', '박스', 'case', 20, 12, 8, 1, 48000],
        ['바닥 세정제', 'Floor cleaner', 1, '통', 'tub', '박스', 'case', 6, 2, 4, 1, 36000],
        ['쓰레기 봉투', 'Garbage bags', 1, '장', 'ea', '묶음', 'bundle', 100, 40, 0, 2, 25000, 'm'],
        ['소독 스프레이', 'Disinfectant spray', 1, '병', 'bottle', '박스', 'case', 12, 7, 5, 1, 40000],
        ['물티슈 (캡형)', 'Wet wipes (flip-top)', 1, '개', 'ea', '박스', 'case', 10, 4, 6, 1, 22000],
        ['건전지 AA', 'AA batteries', 0, '개', 'ea', '묶음', 'bundle', 20, 8, 12, 1, 18000],
        ['생수 500ml', 'Water 500ml', 0, '병', 'bottle', '박스', 'case', 20, 10, 20, 1, 12000],
        ['방향제 (리필)', 'Air freshener refill', 1, '개', 'ea', '박스', 'case', 6, 3, 4, 1, 30000]
      ]
    },
    stay: {
      sup: [
        ['객실 어메니티 도매', 'Guest Amenities Wholesale', '010-3322-3301', 60000, '오후 3시 마감 · 다음 날 배송', 'Cut-off 3 PM · next-day delivery'],
        ['세탁·소모품', 'Laundry & Supplies', '010-3322-3302', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['일회용 슬리퍼', 'Disposable slippers', 0, '켤레', 'pair', '박스', 'case', 50, 30, 50, 2, 40000],
        ['어메니티 세트', 'Amenity kit', 0, '세트', 'set', '박스', 'case', 100, 60, 100, 2, 55000],
        ['수건 (40수)', 'Bath towels', 0, '장', 'ea', '묶음', 'bundle', 20, 25, 20, 1, 60000],
        ['세탁 세제 (대용량)', 'Laundry detergent (bulk)', 1, '통', 'tub', '박스', 'case', 4, 2, 4, 1, 48000],
        ['베개 커버', 'Pillow covers', 1, '장', 'ea', '묶음', 'bundle', 10, 12, 0, 1, 32000, 'm'],
        ['쓰레기 봉투', 'Garbage bags', 1, '장', 'ea', '묶음', 'bundle', 100, 50, 40, 1, 25000]
      ]
    },
    tutor: {
      sup: [
        ['학습 교재 도매', 'Textbook Wholesale', '010-3333-4401', 80000, '오후 2시 마감 · 다음 날 배송', 'Cut-off 2 PM · next-day delivery'],
        ['문구·소모품', 'Stationery & Supplies', '010-3333-4402', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['교재 (수학 기본)', 'Math workbook (basic)', 0, '권', 'ea', '묶음', 'bundle', 10, 6, 10, 2, 90000],
        ['교재 (과학 심화)', 'Science workbook (advanced)', 0, '권', 'ea', '묶음', 'bundle', 10, 4, 5, 1, 95000],
        ['연습장', 'Practice notebooks', 0, '권', 'ea', '묶음', 'bundle', 20, 25, 10, 1, 40000],
        ['화이트보드 마커', 'Whiteboard markers', 1, '자루', 'ea', '박스', 'case', 12, 5, 10, 1, 24000],
        ['테스트지 (A4)', 'Test paper A4', 1, '장', 'ea', '박스', 'case', 2500, 1200, 0, 1, 35000, 'm'],
        ['지우개', 'Erasers', 1, '개', 'ea', '박스', 'case', 20, 15, 10, 1, 20000]
      ]
    },
    workshop: {
      sup: [
        ['공예 재료 도매', 'Craft Materials Wholesale', '010-3344-5501', 60000, '오후 3시 마감 · 다음 날 배송', 'Cut-off 3 PM · next-day delivery'],
        ['포장·소모품몰', 'Packaging & Supplies', '010-3344-5502', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['레진 (1kg)', 'Resin 1kg', 0, '통', 'tub', '박스', 'case', 4, 2, 3, 1, 88000],
        ['점토 (5kg)', 'Clay 5kg', 0, '박스', 'box', '박스', 'case', 4, 1, 2, 1, 60000],
        ['안료 세트', 'Pigment set', 0, '세트', 'set', '박스', 'case', 6, 5, 3, 1, 72000],
        ['포장 박스', 'Gift boxes', 1, '개', 'ea', '묶음', 'bundle', 20, 12, 20, 2, 30000],
        ['니트릴 장갑', 'Nitrile gloves', 1, '팩', 'pack', '박스', 'case', 10, 4, 0, 1, 40000, 'm'],
        ['크라프트 종이봉투', 'Kraft paper bags', 1, '장', 'ea', '묶음', 'bundle', 50, 40, 30, 1, 25000]
      ]
    },
    _default: {
      sup: [
        ['종합 도매', 'General Wholesale', '010-3000-1001', 50000, '오후 3시 마감 · 다음 날 배송', 'Cut-off 3 PM · next-day delivery'],
        ['소모품 마트', 'Supplies Mart', '010-3000-1002', 30000, '오후 5시 마감 · 당일 배송', 'Cut-off 5 PM · same-day delivery']
      ],
      items: [
        ['주요 소모품 A', 'Core supply A', 0, '개', 'ea', '박스', 'case', 20, 4, 10, 2, 40000],
        ['주요 소모품 B', 'Core supply B', 0, '개', 'ea', '박스', 'case', 10, 3, 5, 1, 35000],
        ['정기 비품 C', 'Regular item C', 0, '개', 'ea', '박스', 'case', 10, 12, 5, 1, 50000],
        ['현장 용품 D', 'Field item D', 1, '장', 'ea', '묶음', 'bundle', 50, 30, 40, 2, 25000],
        ['필요할 때 E', 'As-needed item E', 1, '개', 'ea', '박스', 'case', 10, 6, 0, 1, 30000, 'm']
      ]
    }
  };

  /* ------------------------------------------------------------------ */
  /* 데이터 모델                                                          */
  /* ------------------------------------------------------------------ */
  function emptyDB() {
    return { v: DB_VER, shop: '', suppliers: [], items: [], orders: [], draft: {}, log: [] };
  }
  function normSupplier(s) {
    s = s || {};
    var o = {
      id: String(s.id || uid('sup')),
      name: String(s.name || '').slice(0, 60),
      nameEn: String(s.nameEn || '').slice(0, 60),
      phone: String(s.phone || '').slice(0, 30),
      contact: String(s.contact || '').slice(0, 30),
      moq: Math.max(0, intOf(s.moq, 0)),
      memo: String(s.memo || '').slice(0, 120),
      memoEn: String(s.memoEn || '').slice(0, 120)
    };
    if (!o.nameEn) o.nameEn = o.name;
    return o;
  }
  function normItem(it) {
    it = it || {};
    var o = {
      id: String(it.id || uid('it')),
      name: String(it.name || '').slice(0, 60),
      nameEn: String(it.nameEn || '').slice(0, 60),
      supplierId: String(it.supplierId || ''),
      unit: String(it.unit || '개').slice(0, 12),
      unitEn: String(it.unitEn || '').slice(0, 12),
      orderUnit: String(it.orderUnit || '').slice(0, 12),
      orderUnitEn: String(it.orderUnitEn || '').slice(0, 12),
      packQty: Math.max(1, intOf(it.packQty, 1)),
      stock: Math.max(0, round2(numOf(it.stock, 0))),
      reorderAt: Math.max(0, round2(numOf(it.reorderAt, 0))),
      orderQty: Math.max(1, intOf(it.orderQty, 1)),
      price: Math.max(0, Math.round(numOf(it.price, 0))),
      prevPrice: Math.max(0, Math.round(numOf(it.prevPrice, 0))),
      orderMode: it.orderMode === 'manual' ? 'manual' : 'auto',
      manualQty: Math.max(0, intOf(it.manualQty, 0))
    };
    if (!o.nameEn) o.nameEn = o.name;
    if (!o.unitEn) o.unitEn = o.unit;
    if (!o.orderUnit) o.orderUnit = o.unit;
    if (!o.orderUnitEn) o.orderUnitEn = o.orderUnitEn || o.orderUnit;
    return o;
  }
  function normOrder(o) {
    o = o || {};
    var out = {
      id: String(o.id || uid('ord')),
      no: String(o.no || ''),
      supplierId: String(o.supplierId || ''),
      date: String(o.date || todayYmd()),
      sentAt: String(o.sentAt || ''),
      deliveryDue: String(o.deliveryDue || ''),
      status: (o.status === 'partial' || o.status === 'received') ? o.status : 'sent',
      receivedAt: String(o.receivedAt || ''),
      chasedAt: String(o.chasedAt || ''),
      total: 0,
      lines: []
    };
    out.lines = (Array.isArray(o.lines) ? o.lines : []).map(function (l) {
      l = l || {};
      return {
        itemId: String(l.itemId || ''),
        name: String(l.name || ''),
        nameEn: String(l.nameEn || l.name || ''),
        qty: Math.max(0, round2(numOf(l.qty, 0))),
        price: Math.max(0, Math.round(numOf(l.price, 0))),
        receivedQty: Math.max(0, round2(numOf(l.receivedQty, 0))),
        receivedPrice: (l.receivedPrice == null || l.receivedPrice === '') ? null : Math.max(0, Math.round(numOf(l.receivedPrice, 0)))
      };
    });
    out.total = Math.round(out.lines.reduce(function (a, l) { return a + l.qty * l.price; }, 0));
    return out;
  }
  function normalizeDB(db) {
    db = db || {};
    var out = emptyDB();
    out.shop = String(db.shop || '').slice(0, 40);
    out.suppliers = (Array.isArray(db.suppliers) ? db.suppliers : []).map(normSupplier);
    out.items = (Array.isArray(db.items) ? db.items : []).map(normItem);
    out.orders = (Array.isArray(db.orders) ? db.orders : []).map(normOrder);
    out.draft = (db.draft && typeof db.draft === 'object' && !Array.isArray(db.draft)) ? db.draft : {};
    out.log = Array.isArray(db.log) ? db.log.slice(-MAX_ORDERS) : [];
    return out;
  }
  function buildSeed(slug) {
    var p = PRESETS[slug] || PRESETS._default;
    var db = emptyDB();
    db.suppliers = p.sup.map(function (s, i) {
      return normSupplier({ id: 'sup_' + slug + '_' + (i + 1), name: s[0], nameEn: s[1], phone: s[2], moq: s[3], memo: s[4], memoEn: s[5] });
    });
    db.items = p.items.map(function (t, i) {
      return normItem({
        id: 'it_' + slug + '_' + (i + 1), name: t[0], nameEn: t[1], supplierId: db.suppliers[t[2]].id,
        unit: t[3], unitEn: t[4], orderUnit: t[5], orderUnitEn: t[6], packQty: t[7],
        stock: t[8], reorderAt: t[9], orderQty: t[10], price: t[11],
        orderMode: t[12] === 'm' ? 'manual' : 'auto'
      });
    });
    return db;
  }
  function dbKey() { return LS_PREFIX + st.app; }
  function loadDB() {
    var raw = lsGet(dbKey());
    if (!raw) return null;
    try { return normalizeDB(JSON.parse(raw)); } catch (e) { return null; }
  }
  function save() {
    if (!st.db) return;
    if (st.db.orders && st.db.orders.length > MAX_ORDERS) st.db.orders = st.db.orders.slice(-MAX_ORDERS);
    lsSet(dbKey(), JSON.stringify(st.db));
  }
  function addLog(text) {
    try {
      st.db.log.push({ at: nowISO(), text: String(text) });
      if (st.db.log.length > MAX_ORDERS) st.db.log = st.db.log.slice(-MAX_ORDERS);
    } catch (e) {}
  }

  /* ------------------------------------------------------------------ */
  /* 도메인 로직                                                          */
  /* ------------------------------------------------------------------ */
  function findSup(id) {
    if (!id || !st.db) return null;
    for (var i = 0; i < st.db.suppliers.length; i++) if (st.db.suppliers[i].id === id) return st.db.suppliers[i];
    return null;
  }
  function findItem(id) {
    if (!id || !st.db) return null;
    for (var i = 0; i < st.db.items.length; i++) if (st.db.items[i].id === id) return st.db.items[i];
    return null;
  }
  function findOrder(id) {
    if (!id || !st.db) return null;
    for (var i = 0; i < st.db.orders.length; i++) if (st.db.orders[i].id === id) return st.db.orders[i];
    return null;
  }
  function supName(s) { if (!s) return L('거래처 미지정', 'No supplier'); return L(s.name || s.nameEn || '', s.nameEn || s.name || ''); }
  function itemName(it) { return L(it.name || it.nameEn || '', it.nameEn || it.name || ''); }
  function itemUnit(it) { return L(it.unit || it.unitEn || '', it.unitEn || it.unit || ''); }
  function itemOrderUnit(it) { return L(it.orderUnit || it.orderUnitEn || '', it.orderUnitEn || it.orderUnit || ''); }
  function shopName() { return String(st.db.shop || '').trim() || L('우리 매장', 'Our shop'); }
  function pendingOrders() {
    return st.db.orders.filter(function (o) { return o.status === 'sent' || o.status === 'partial'; })
      .sort(function (a, b) { return String(a.deliveryDue).localeCompare(String(b.deliveryDue)); });
  }
  function pendingItemIds() {
    var m = {};
    pendingOrders().forEach(function (o) {
      (o.lines || []).forEach(function (l) { if (round2(l.qty - (l.receivedQty || 0)) > 0.001) m[l.itemId] = 1; });
    });
    return m;
  }
  /* ⚡ 자동: 발주 기준(reorderAt, 실사 단위) 이하로 떨어지면 기본 발주 수량(orderQty, 발주 단위)이 자동 담김 */
  function suggestQty(it) {
    if ((it.orderMode || 'auto') === 'manual') return 0;
    if (Number(it.reorderAt) > 0) {
      if (Number(it.stock) <= Number(it.reorderAt)) return Math.max(1, Math.round(Number(it.orderQty) || 1));
      return 0;
    }
    return 0;
  }
  function isTriggered(it) { return it.orderMode !== 'manual' && suggestQty(it) > 0; }
  function effLine(it, pend) {
    if (it.orderMode === 'manual') {
      var mq = Math.max(0, intOf(it.manualQty, 0));
      if (!(mq > 0)) return null;
      return { item: it, qty: mq, manual: true, price: it.price, subtotal: mq * it.price };
    }
    if (pend && pend[it.id]) return null;
    var q;
    if (st.db.draft && st.db.draft[it.id] != null) q = Math.max(0, intOf(st.db.draft[it.id], 0));
    else q = suggestQty(it);
    if (!(q > 0)) return null;
    return { item: it, qty: q, manual: false, price: it.price, subtotal: q * it.price };
  }
  function buildBundles() {
    var pend = pendingItemIds();
    var groups = {};
    var order = [];
    st.db.items.forEach(function (it) {
      var ln = effLine(it, pend);
      if (!ln) return;
      var key = findSup(it.supplierId) ? it.supplierId : '';
      if (!groups[key]) { groups[key] = { supplierId: key, supplier: findSup(key), lines: [] }; order.push(key); }
      groups[key].lines.push(ln);
    });
    var list = order.map(function (k) {
      var g = groups[k];
      var autoLines = g.lines.filter(function (l) { return !l.manual; });
      var manualLines = g.lines.filter(function (l) { return l.manual; });
      var total = Math.round(g.lines.reduce(function (a, l) { return a + l.subtotal; }, 0));
      var moq = g.supplier ? Number(g.supplier.moq || 0) : 0;
      var today = todayYmd();
      var sentToday = st.db.orders.filter(function (o) { return (o.supplierId || '') === k && o.date === today; });
      return {
        supplierId: k, supplier: g.supplier, lines: g.lines, autoLines: autoLines, manualLines: manualLines,
        total: total, moq: moq, moqShort: Math.max(0, moq - total), sentToday: sentToday
      };
    });
    list.sort(function (a, b) { if (!a.supplier) return 1; if (!b.supplier) return -1; return supName(a.supplier).localeCompare(supName(b.supplier)); });
    return list;
  }
  function counts() {
    var pend = pendingItemIds();
    var trig = 0;
    st.db.items.forEach(function (it) { if (!pend[it.id] && isTriggered(it)) trig++; });
    return { triggered: trig, bundles: buildBundles().length, pending: pendingOrders().length };
  }
  function setLineQty(id, qty, manual) {
    var it = findItem(id);
    if (!it) return;
    qty = Math.max(0, Math.round(Number(qty) || 0));
    if (manual || it.orderMode === 'manual') {
      it.manualQty = qty;
    } else {
      if (qty <= 0) qty = 1;
      if (!st.db.draft) st.db.draft = {};
      st.db.draft[id] = qty;
    }
    save();
  }
  function toggleManual(id) {
    var it = findItem(id);
    if (!it) return;
    if (intOf(it.manualQty, 0) > 0) it.manualQty = 0;
    else it.manualQty = Math.max(1, intOf(it.orderQty, 0) || 1);
    save();
  }
  function lineQtyOf(id, manual) {
    var it = findItem(id);
    if (!it) return 0;
    if (manual || it.orderMode === 'manual') return Math.max(0, intOf(it.manualQty, 0));
    if (st.db.draft && st.db.draft[id] != null) return Math.max(0, intOf(st.db.draft[id], 0));
    return suggestQty(it);
  }
  function nextOrderNo() {
    var t = todayYmd();
    var n = st.db.orders.filter(function (o) { return o.date === t; }).length + 1;
    return 'ORD-' + t.replace(/-/g, '') + '-' + pad2(n);
  }
  function confirmOrder(supId) {
    var b = null;
    buildBundles().forEach(function (x) { if ((x.supplierId || '') === (supId || '')) b = x; });
    if (!b || !b.lines.length) { toast(L('보낼 품목이 없어요.', 'Nothing to order.')); return null; }
    var today = todayYmd();
    var order = normOrder({
      id: uid('ord'), no: nextOrderNo(), supplierId: b.supplierId, date: today, sentAt: nowISO(),
      deliveryDue: addDays(today, 1), status: 'sent',
      lines: b.lines.map(function (l) {
        return { itemId: l.item.id, name: l.item.name, nameEn: l.item.nameEn, qty: l.qty, price: l.price, receivedQty: 0, receivedPrice: null };
      }),
      total: b.total
    });
    st.db.orders.push(order);
    b.lines.forEach(function (l) {
      if (st.db.draft) delete st.db.draft[l.item.id];
      if (l.manual || l.item.orderMode === 'manual') l.item.manualQty = 0;
    });
    addLog('order ' + order.no + ' ' + supName(b.supplier) + ' ' + order.total);
    save();
    return order;
  }
  function orderRemaining(o) {
    return (o.lines || []).reduce(function (a, l) { return a + Math.max(0, round2(l.qty - (l.receivedQty || 0))); }, 0);
  }
  function orderShortLines(o) {
    return (o.lines || []).filter(function (l) { return round2(l.qty - (l.receivedQty || 0)) > 0.001; });
  }
  function applyReceipt(order, map) {
    var warnings = [];
    (order.lines || []).forEach(function (l, idx) {
      var rem = Math.max(0, round2(l.qty - (l.receivedQty || 0)));
      if (rem <= 0) return;
      var qty = (map && map[idx] && map[idx].qty != null) ? map[idx].qty : rem;
      qty = Math.max(0, Math.min(rem, round2(numOf(qty, 0))));
      if (!(qty > 0)) return;
      var price = (map && map[idx] && map[idx].price != null) ? Math.round(numOf(map[idx].price, l.price)) : l.price;
      var it = findItem(l.itemId);
      if (it) {
        /* 입고 수량은 발주 단위 → 실사 단위(1발주단위 = packQty 실사단위)로 환산해 재고에 반영 */
        it.stock = round2(Number(it.stock || 0) + qty * Math.max(1, Number(it.packQty || 1)));
        if (price > 0 && price !== l.price) {
          var old = Number(it.price || 0);
          if (old > 0 && price > old) warnings.push(itemName(it) + ' ' + pctText((price - old) / old * 100));
          it.prevPrice = old;
          it.price = price;
        }
      }
      l.receivedQty = round2(Number(l.receivedQty || 0) + qty);
      l.receivedPrice = price;
    });
    var shortN = orderShortLines(order).length;
    order.status = shortN ? 'partial' : 'received';
    if (!shortN) order.receivedAt = nowISO();
    save();
    return { warnings: warnings, shortCount: shortN };
  }
  function bundleMessage(b) {
    var lines = b.autoLines.concat(b.manualLines).map(function (l) {
      return '- ' + itemName(l.item) + ' ' + l.qty + itemOrderUnit(l.item);
    }).join('\n');
    if (st.lang === 'en') {
      return '[' + shopName() + '] Order (' + fmtDate(todayYmd(), false) + ')\n' + lines + '\nTotal: ' + money(b.total) + '\nPlease confirm. Thank you.';
    }
    return '[' + shopName() + '] 발주서 (' + fmtDate(todayYmd(), false) + ')\n' + lines + '\n합계: ' + money(b.total) + '\n확인 부탁드립니다. 감사합니다.';
  }
  function chaseMessage(o) {
    var names = (o.lines || []).map(function (l) {
      var it = findItem(l.itemId);
      return (it ? itemName(it) : L(l.name, l.nameEn || l.name)) + ' ' + qtyText(l.qty) + (it ? itemOrderUnit(it) : '');
    }).join(', ');
    var d = fmtDate(o.date, false);
    if (st.lang === 'en') return '[' + shopName() + '] The order from ' + d + ' (' + names + ') has not arrived yet (expected ' + fmtDate(o.deliveryDue, false) + '). Please check if it can be delivered today.';
    return '[' + shopName() + '] ' + d + ' 발주한 [' + names + '] 아직 입고되지 않았습니다. (배송 예정 ' + fmtDate(o.deliveryDue, false) + ') 오늘 배송 가능하신지 확인 부탁드립니다.';
  }
  function shortMessage(o) {
    var yest = addDays(todayYmd(), -1);
    var when = o.date === yest ? L('어제', 'yesterday') : fmtDate(o.date, false);
    var shorts = orderShortLines(o);
    if (st.lang === 'en') {
      var rows = shorts.map(function (l) {
        var it = findItem(l.itemId);
        var nm = it ? itemName(it) : L(l.name, l.nameEn || l.name);
        var u = it ? itemOrderUnit(it) : '';
        return nm + ' ' + qtyText(l.qty) + ' ' + u + ' ordered, only ' + qtyText(l.receivedQty || 0) + ' ' + u + ' arrived — ' + qtyText(l.qty - (l.receivedQty || 0)) + ' ' + u + ' missing';
      }).join('; ');
      return '[' + shopName() + '] Of the order sent ' + when + ': ' + rows + '. Please check the missing items.';
    }
    if (shorts.length === 1) {
      var l = shorts[0];
      var it = findItem(l.itemId);
      var u1 = it ? itemOrderUnit(it, l) : '';
      return '[' + shopName() + '] ' + when + ' 발주한 ' + (it ? itemName(it) : L(l.name, l.nameEn || l.name)) + ' ' + qtyText(l.qty) + u1 + ' 중 ' + qtyText(l.receivedQty || 0) + u1 + '만 입고됐습니다. 미입고 ' + qtyText(l.qty - (l.receivedQty || 0)) + u1 + ' 확인 부탁드립니다.';
    }
    var rowsKo = shorts.map(function (l) {
      var it = findItem(l.itemId);
      var nm = it ? itemName(it) : L(l.name, l.nameEn || l.name);
      var u = it ? itemOrderUnit(it) : '';
      return '- ' + nm + ' ' + qtyText(l.qty) + u + ' 중 ' + qtyText(l.receivedQty || 0) + u + '만 입고됐습니다. 미입고 ' + qtyText(l.qty - (l.receivedQty || 0)) + u + ' 확인 부탁드립니다.';
    }).join('\n');
    return '[' + shopName() + '] ' + when + ' 발주한 품목 중 일부만 입고됐습니다.\n' + rowsKo + '\n확인 부탁드립니다.';
  }
  function smsHref(phone, body) {
    var p = String(phone || '').replace(/[^0-9+]/g, '');
    return 'sms:' + p + '?body=' + encodeURIComponent(body);
  }

  /* ------------------------------------------------------------------ */
  /* CSS                                                                 */
  /* ------------------------------------------------------------------ */
  function injectStyle() {
    if (document.getElementById('ksoStyle')) return;
    var css = ''
      + '#ksoRoot,#ksoRoot *{box-sizing:border-box}'
      + '#ksoRoot{font-family:"Pretendard Variable",Pretendard,-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR","Segoe UI",Roboto,Arial,sans-serif;font-size:14px;line-height:1.45;color:#0A0D14;text-align:left;-webkit-text-size-adjust:100%}'
      + '#ksoRoot button{font-family:inherit;font-size:inherit;color:inherit;cursor:pointer;margin:0}'
      + '#ksoRoot input,#ksoRoot select{font-family:inherit}'
      + '#ksoRoot a{text-decoration:none}'
      + '.kso-fab{position:fixed;right:14px;bottom:calc(16px + env(safe-area-inset-bottom,0px));z-index:1490;display:inline-flex;align-items:center;gap:6px;border:1px solid #4338CA;background:#4338CA;color:#fff;border-radius:999px;padding:0 3px;height:46px;font-weight:800;font-size:13.5px;letter-spacing:-.01em;box-shadow:0 10px 24px -8px rgba(67,56,202,.55),0 2px 6px rgba(10,13,20,.14);white-space:nowrap}'
      + '.kso-fab:hover{filter:brightness(1.06)}'
      + '.kso-fab-in{display:inline-flex;align-items:center;gap:6px;padding:0 11px;color:#fff}'
      + '.kso-fab-i{font-size:16px;line-height:1}'
      + '@media(max-width:640px){.kso-fab{bottom:calc(80px + env(safe-area-inset-bottom,0px));height:44px;font-size:13px}}'
      + '.kso-overlay{position:fixed;inset:0;z-index:1600;background:rgba(11,16,32,.55);display:flex;align-items:flex-start;justify-content:center;padding:14px 10px calc(24px + env(safe-area-inset-bottom,0px));overflow-y:auto;-webkit-overflow-scrolling:touch}'
      + '.kso-overlay[hidden]{display:none}'
      + '.kso-sheet{position:relative;width:100%;max-width:740px;background:#F6F7FA;border-radius:20px;box-shadow:0 30px 70px -24px rgba(28,32,80,.5);overflow:hidden}'
      + '.kso-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:11px 14px 9px;background:#fff;border-bottom:1px solid #E3E6EC}'
      + '.kso-head h2{margin:0;font-size:18px;font-weight:800;letter-spacing:-.02em;line-height:1.3}'
      + '.kso-head .kso-hsub{font-size:11.5px;color:#596273;font-weight:600;margin-top:3px;line-height:1.4}'
      + '.kso-x{width:34px;height:34px;flex:none;border:1px solid #E3E6EC;background:#fff;border-radius:10px;font-size:19px;line-height:1;font-weight:700;padding:0}'
      + '.kso-tabs{display:flex;gap:2px;background:#fff;border-bottom:1px solid #E3E6EC;padding:0 8px;overflow-x:auto;scrollbar-width:none}'
      + '.kso-tabs::-webkit-scrollbar{display:none}'
      + '.kso-tab{display:inline-flex;align-items:center;gap:5px;border:0;background:transparent;padding:10px 10px 9px;font-size:13px;font-weight:800;color:#596273;border-bottom:3px solid transparent;white-space:nowrap}'
      + '.kso-tab.on{color:#4338CA;border-bottom-color:#4338CA}'
      + '.kso-tb{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:#EEF0FF;color:#4338CA;font-size:10.5px;font-weight:800}'
      + '.kso-tb.warn{background:#FEF3F2;color:#B42318}'
      + '.kso-body{padding:12px 12px 86px;background:#F6F7FA;min-width:0}'
      + '.kso-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;border:1px solid #E3E6EC;background:#fff;color:#0A0D14;border-radius:10px;padding:7px 11px;font-size:12.5px;font-weight:800;min-height:34px;white-space:nowrap;line-height:1.2}'
      + '.kso-btn.sm{padding:3px 7px;min-height:26px;font-size:11.5px;border-radius:8px}'
      + '.kso-primary{background:#4338CA;border-color:#4338CA;color:#fff}'
      + '.kso-soft{background:#EEF0FF;border-color:#C7D2FE;color:#3730A3}'
      + '.kso-green{background:#ECFDF3;border-color:#A7E3C8;color:#067647}'
      + '.kso-danger{background:#FEF3F2;border-color:#FECDCA;color:#B42318}'
      + '.kso-amber{background:#FFFAEB;border-color:#FDE68A;color:#B54708}'
      + '.kso-pill{display:inline-flex;align-items:center;gap:3px;border-radius:999px;padding:2px 7px;font-size:10.5px;font-weight:800;white-space:nowrap;border:1px solid transparent;line-height:1.35}'
      + '.kso-pill.red{background:#FEF3F2;color:#B42318;border-color:#FECDCA}'
      + '.kso-pill.amber{background:#FFFAEB;color:#B54708;border-color:#FDE68A}'
      + '.kso-pill.blue{background:#EFF6FF;color:#1D4ED8;border-color:#BFDBFE}'
      + '.kso-pill.green{background:#ECFDF3;color:#067647;border-color:#A7E3C8}'
      + '.kso-pill.gray{background:#F1F3F6;color:#475569;border-color:#E3E6EC}'
      + '.kso-pill.violet{background:#F3EEFF;color:#6D28D9;border-color:#DDD6FE}'
      + '.kso-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}'
      + '.kso-seg{display:inline-flex;background:#E9ECF2;border-radius:12px;padding:3px;gap:3px}'
      + '.kso-seg button{border:0;background:transparent;border-radius:9px;padding:6px 12px;font-size:12.5px;font-weight:800;color:#596273;white-space:nowrap}'
      + '.kso-seg button.on{background:#fff;color:#3730A3;box-shadow:0 1px 3px rgba(10,13,20,.12)}'
      + '.kso-bacts{display:flex;gap:6px;flex-wrap:wrap}'
      + '.kso-chips{display:flex;gap:6px;overflow-x:auto;padding:2px 0 8px;scrollbar-width:none}'
      + '.kso-chips::-webkit-scrollbar{display:none}'
      + '.kso-chip{display:inline-flex;align-items:center;gap:5px;border:1px solid #E3E6EC;background:#fff;border-radius:999px;padding:6px 11px;font-size:12px;font-weight:800;color:#475569;white-space:nowrap;flex:none}'
      + '.kso-chip.on{background:#4338CA;border-color:#4338CA;color:#fff}'
      + '.kso-cnt{display:inline-grid;place-items:center;min-width:17px;height:17px;padding:0 4px;border-radius:999px;background:#EEF0FF;color:#3730A3;font-size:10px;font-weight:800}'
      + '.kso-chip.on .kso-cnt{background:rgba(255,255,255,.25);color:#fff}'
      + '.kso-sup,.kso-bn{background:#fff;border:1px solid #E3E6EC;border-radius:16px;padding:10px;margin-bottom:9px;box-shadow:0 1px 2px rgba(10,13,20,.04);min-width:0}'
      + '.kso-sup-h,.kso-bn-h{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:4px}'
      + '.kso-sup-h h3,.kso-bn-h h3{margin:0;font-size:15px;font-weight:800;letter-spacing:-.01em;line-height:1.3}'
      + '.kso-phone{font-size:11.5px;font-weight:800;color:#4338CA}'
      + '.kso-sp{margin-left:auto;display:inline-flex;gap:5px;flex-wrap:wrap}'
      + '.kso-hs{font-size:10.5px;color:#8A93A3;font-weight:600}'
      + '.kso-grp{border:1px solid #EEF0F4;border-radius:12px;margin-top:8px;overflow:hidden}'
      + '.kso-grp.auto{border-color:#DBEAFE;background:#F8FBFF}'
      + '.kso-grp.manual{border-color:#FDE68A;background:#FFFDF5}'
      + '.kso-grp-h{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:5px 9px;font-size:11px;font-weight:800;border-bottom:1px solid #EEF0F4}'
      + '.kso-grp.auto .kso-grp-h{color:#1D4ED8;background:#EFF6FF}'
      + '.kso-grp.manual .kso-grp-h{color:#B54708;background:#FFFAEB}'
      + '.kso-grp-h .kso-gh{font-weight:600;color:#596273;font-size:10.5px}'
      + '.kso-grp-h .kso-gc{margin-left:auto;font-weight:700;color:#596273;font-size:10.5px}'
      + '.kso-row{padding:5px 9px;border-top:1px solid #F1F3F6;min-width:0}'
      + '.kso-grp .kso-row:first-of-type{border-top:0}'
      + '.kso-row-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}'
      + '.kso-row-nm{min-width:0;flex:1 1 140px}'
      + '.kso-row-nm b{font-size:13.5px;font-weight:800}'
      + '.kso-pills{display:inline-flex;flex-wrap:wrap;gap:3px;vertical-align:middle;margin-left:3px}'
      + '.kso-row-bot{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:3px;font-size:11px;color:#475569;font-weight:600}'
      + '.kso-stepper{display:inline-flex;align-items:center;gap:4px;flex:none}'
      + '.kso-stp{width:30px;height:30px;border-radius:9px;border:1px solid #E3E6EC;background:#fff;font-size:16px;font-weight:800;line-height:1;display:inline-grid;place-items:center;padding:0}'
      + '.kso-stp.plus{background:#EEF0FF;border-color:#C7D2FE;color:#3730A3}'
      + '.kso-sq{display:inline-flex;align-items:baseline;gap:2px;min-width:46px;justify-content:center}'
      + '.kso-sq b{font-size:14.5px;font-weight:800;letter-spacing:-.01em}'
      + '.kso-sq span{font-size:10.5px;color:#596273;font-weight:700}'
      + '.kso-min{display:inline-flex;align-items:center;gap:2px;font-size:10.5px;font-weight:700;color:#475569;white-space:nowrap}'
      + '.kso-num{width:44px;min-width:0;border:1.2px solid #E3E6EC;border-radius:8px;padding:2px 3px;font-size:11.5px;font-weight:800;text-align:center;background:#fff;outline:none;color:#0A0D14}'
      + '.kso-num:focus{border-color:#4338CA;box-shadow:0 0 0 2px rgba(67,56,202,.12)}'
      + '.kso-meta{font-size:10px;color:#8A93A3;font-weight:600}'
      + '.kso-row-bot .kso-meta,.kso-sc-m .kso-meta{flex:1 1 60px;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
      + '.kso-row-acts{margin-left:auto;display:inline-flex;gap:5px;flex-wrap:wrap}'
      + '.kso-empty{padding:22px 12px;text-align:center;font-size:12.5px;color:#596273;font-weight:600;background:#fff;border:1px dashed #CBD5E1;border-radius:14px}'
      + '.kso-search{display:flex;align-items:center;gap:6px;background:#fff;border:1.2px solid #E3E6EC;border-radius:12px;padding:0 10px;margin-bottom:8px}'
      + '.kso-search input{flex:1;min-width:0;border:0;outline:none;padding:9px 0;font-size:13px;font-weight:600;background:transparent;color:#0A0D14}'
      + '.kso-sc{background:#fff;border:1px solid #E3E6EC;border-radius:14px;padding:7px 10px;margin-bottom:7px;min-width:0}'
      + '.kso-sc-h{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}'
      + '.kso-sc-h b{font-size:13.5px;font-weight:800}'
      + '.kso-sc-m{font-size:11px;color:#596273;font-weight:600;margin-top:2px;display:flex;flex-wrap:wrap;gap:4px;align-items:center}'
      + '.kso-sc-a{display:flex;align-items:center;gap:6px;margin-top:4px;flex-wrap:wrap}'
      + '.kso-sc-a .kso-hs{flex:1 1 120px;min-width:0}'
      + '.kso-cartbar{position:fixed;left:50%;bottom:calc(10px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);width:min(720px,calc(100% - 20px));z-index:1650;padding:8px 10px;background:rgba(255,255,255,.98);border:1px solid #E3E6EC;border-radius:14px;display:flex;align-items:center;gap:8px;box-shadow:0 10px 30px -10px rgba(10,13,20,.35)}'
      + '.kso-cart-chips{display:flex;gap:5px;overflow-x:auto;flex:1;min-width:0;padding:1px 0;scrollbar-width:none}'
      + '.kso-cart-chips::-webkit-scrollbar{display:none}'
      + '.kso-cart-chip{display:inline-flex;align-items:center;gap:4px;flex:none;border:1px solid #C7D2FE;background:#EEF0FF;color:#3730A3;border-radius:999px;padding:4px 4px 4px 9px;font-size:11.5px;font-weight:800;white-space:nowrap}'
      + '.kso-cart-chip.auto{border-color:#BFDBFE;background:#EFF6FF;color:#1D4ED8;padding:4px 9px}'
      + '.kso-cart-x{width:20px;height:20px;border-radius:999px;border:0;background:#fff;color:#4338CA;font-size:12px;font-weight:800;padding:0;line-height:1;display:inline-grid;place-items:center}'
      + '.kso-cart-go{flex:none;border:0;border-radius:12px;background:#4338CA;color:#fff;font-size:13px;font-weight:800;padding:0 14px;min-height:42px;white-space:nowrap;display:inline-flex;align-items:center;gap:4px}'
      + '.kso-shopbar{background:#fff;border:1px solid #E3E6EC;border-radius:14px;padding:10px 11px;margin-bottom:10px}'
      + '.kso-line{display:flex;align-items:center;gap:6px;padding:7px 0;border-top:1px solid #F1F3F6;flex-wrap:wrap;min-width:0}'
      + '.kso-line:first-child{border-top:0}'
      + '.kso-ln{flex:1 1 110px;min-width:0;font-size:13px;font-weight:800}'
      + '.kso-ls{font-size:10.5px;color:#596273;font-weight:600;display:block;margin-top:1px}'
      + '.kso-qctl{display:inline-flex;align-items:center;gap:3px;flex:none}'
      + '.kso-qbtn{width:28px;height:28px;border-radius:8px;border:1px solid #E3E6EC;background:#fff;font-size:15px;font-weight:800;padding:0;display:inline-grid;place-items:center}'
      + '.kso-qin{width:46px;border:1.2px solid #E3E6EC;border-radius:8px;padding:4px 2px;font-size:12.5px;font-weight:800;text-align:center;background:#fff;outline:none;color:#0A0D14}'
      + '.kso-ot{min-width:66px;text-align:right;font-size:12.5px;font-weight:800;white-space:nowrap;margin-left:auto}'
      + '.kso-msg{white-space:pre-wrap;word-break:break-word;background:#0B1020;color:#E6E9F5;border-radius:12px;padding:10px 11px;font-size:11.5px;line-height:1.55;margin:8px 0 0;overflow-wrap:anywhere;font-family:inherit}'
      + '.kso-bacts2{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}'
      + '.kso-warn{display:flex;gap:6px;align-items:flex-start;border-radius:11px;padding:8px 10px;font-size:11.5px;font-weight:700;margin:0 0 8px;line-height:1.45}'
      + '.kso-warn.warn{background:#FEF3F2;color:#B42318;border:1px solid #FECDCA}'
      + '.kso-warn.ok{background:#ECFDF3;color:#067647;border:1px solid #A7E3C8}'
      + '.kso-warn.blue{background:#EFF6FF;color:#1D4ED8;border:1px solid #BFDBFE}'
      + '.kso-subwrap{position:fixed;inset:0;z-index:1700;background:rgba(11,16,32,.5);display:flex;align-items:flex-start;justify-content:center;padding:18px 10px 28px;overflow-y:auto;-webkit-overflow-scrolling:touch}'
      + '.kso-subc{width:100%;max-width:540px;background:#fff;border-radius:18px;padding:14px;box-shadow:0 30px 70px -24px rgba(28,32,80,.5);min-width:0}'
      + '.kso-subc h3{margin:0 0 2px;font-size:16px;font-weight:800;letter-spacing:-.02em}'
      + '.kso-subc .kso-subt{font-size:11.5px;color:#596273;font-weight:600;margin-bottom:10px}'
      + '.kso-field{display:flex;flex-direction:column;gap:4px;font-size:11px;font-weight:800;color:#475569;min-width:0}'
      + '.kso-in{width:100%;min-width:0;border:1.3px solid #E3E6EC;border-radius:10px;background:#fff;padding:8px 10px;font-size:13px;font-weight:600;color:#0A0D14;outline:none;min-height:38px}'
      + '.kso-in:focus{border-color:#4338CA;box-shadow:0 0 0 3px rgba(67,56,202,.12)}'
      + '.kso-g2{display:grid;grid-template-columns:1fr 1fr;gap:8px}'
      + '.kso-g3{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}'
      + '.kso-sec{margin-top:10px}'
      + '.kso-foot{display:flex;gap:6px;margin-top:12px;align-items:center;flex-wrap:wrap}'
      + '.kso-confirm{max-width:440px}'
      + '.kso-danger-solid{background:#B42318;border-color:#B42318;color:#fff}'
      + '.kso-toast{display:inline-flex;align-items:center;gap:10px}'
      + '.kso-toast[hidden]{display:none}'
      + '.kso-toast-act{border:0;background:rgba(255,255,255,.18);color:#fff;border-radius:8px;padding:4px 9px;font-size:12px;font-weight:800;white-space:nowrap;cursor:pointer}'
      + '.kso-grow{flex:1;min-width:0}'
      + '.kso-toast{position:fixed;left:50%;bottom:calc(26px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:1800;background:#0B1020;color:#fff;border-radius:12px;padding:9px 13px;font-size:12.5px;font-weight:700;max-width:min(92vw,430px);box-shadow:0 12px 30px -10px rgba(0,0,0,.5);text-align:center}'
      + '.kso-toast[hidden]{display:none}'
      + '@media(max-width:480px){.kso-g3{grid-template-columns:1fr 1fr}.kso-overlay{padding:8px 6px 20px}.kso-sheet{border-radius:16px}.kso-body{padding:10px 9px 80px}.kso-sup,.kso-bn,.kso-sc{padding:8px}.kso-head{padding:10px 12px 8px}.kso-head h2{font-size:17px}}';
    var el = document.createElement('style');
    el.id = 'ksoStyle';
    el.appendChild(document.createTextNode(css));
    (document.head || document.documentElement).appendChild(el);
  }

  /* ------------------------------------------------------------------ */
  /* 렌더 — 공통 조각                                                      */
  /* ------------------------------------------------------------------ */
  function pill(txt, cls) { return '<span class="kso-pill ' + (cls || 'gray') + '">' + txt + '</span>'; }
  function tabBtn(id, ico, label, n) {
    var on = st.ui.tab === id;
    return '<button type="button" class="kso-tab' + (on ? ' on' : '') + '" role="tab" aria-selected="' + on + '" data-kso-act="tab" data-v="' + id + '">' + ico + ' ' + esc(label) + (n ? '<span class="kso-tb' + (id === 'stock' ? ' warn' : '') + '">' + n + '</span>' : '') + '</button>';
  }
  function headHTML() {
    return '<div class="kso-head"><div><h2>📦 ' + esc(L('재고·발주', 'Stock & Order')) + '</h2>'
      + '</div>'
      + '<button type="button" class="kso-x" data-kso-act="close" aria-label="' + esc(L('닫기', 'Close')) + '">×</button></div>';
  }
  function cartBarHTML() {
    if (st.ui.tab !== 'stock') return '';
    var bundles = buildBundles();
    if (!bundles.length) return '';
    var chips = '';
    bundles.forEach(function (b) {
      b.manualLines.forEach(function (l) {
        chips += '<span class="kso-cart-chip">' + esc(itemName(l.item)) + ' ' + esc(l.qty + itemOrderUnit(l.item))
          + '<button type="button" class="kso-cart-x" data-kso-act="cart-remove" data-id="' + esc(l.item.id) + '" aria-label="' + esc(itemName(l.item) + ' ' + L('빼기', 'remove')) + '">×</button></span>';
      });
      if (b.autoLines.length) chips += '<span class="kso-cart-chip auto">⚡ ' + esc(b.supplier ? supName(b.supplier) : L('거래처 미지정', 'No supplier')) + ' ' + b.autoLines.length + '</span>';
    });
    return '<div class="kso-cartbar"><div class="kso-cart-chips">' + chips + '</div>'
      + '<button type="button" class="kso-cart-go" data-kso-act="tab" data-v="order">' + esc(L('발주하기', 'Order')) + ' →</button></div>';
  }
  function modalHTML() {
    var c = counts();
    var body = st.ui.tab === 'order' ? orderHTML() : (st.ui.tab === 'receive' ? receiveHTML() : stockHTML());
    return '<div class="kso-sheet" role="dialog" aria-modal="true" aria-label="' + esc(L('재고·발주', 'Stock & Order')) + '">'
      + headHTML()
      + '<div class="kso-tabs" role="tablist">'
      + tabBtn('stock', '📦', L('재고', 'Stock'), c.triggered)
      + tabBtn('order', '🧾', L('발주서', 'Order'), c.bundles)
      + tabBtn('receive', '🚚', L('입고 검수', 'Receiving'), c.pending)
      + '</div>'
      + '<div class="kso-body">' + body + cartBarHTML() + '</div>'
      + '</div>';
  }

  /* ------------------------------------------------------------------ */
  /* 렌더 — 재고 탭                                                        */
  /* ------------------------------------------------------------------ */
  function stockHTML() {
    var bar = '<div class="kso-bar">'
      + '<div class="kso-seg" role="tablist" aria-label="' + esc(L('재고 보기', 'Stock view')) + '">'
      + '<button type="button" class="' + (st.ui.view !== 'item' ? 'on' : '') + '" role="tab" aria-selected="' + (st.ui.view !== 'item') + '" data-kso-act="view" data-v="supplier">🏪 ' + esc(L('거래처별', 'By supplier')) + '</button>'
      + '<button type="button" class="' + (st.ui.view === 'item' ? 'on' : '') + '" role="tab" aria-selected="' + (st.ui.view === 'item') + '" data-kso-act="view" data-v="item">📦 ' + esc(L('품목별', 'By item')) + '</button>'
      + '</div>'
      + '<div class="kso-bacts"><button type="button" class="kso-btn kso-primary sm" data-kso-act="item-new">＋ ' + esc(L('품목 추가', 'Add item')) + '</button>'
      + '<button type="button" class="kso-btn sm" data-kso-act="sup-new">＋ ' + esc(L('거래처 추가', 'Add supplier')) + '</button></div>'
      + '</div>';
    var body = st.ui.view === 'item' ? itemViewHTML() : supplierViewHTML();
    return bar + body;
  }

  function supplierViewHTML() {
    var sups = st.db.suppliers;
    var hasUn = st.db.items.some(function (it) { return !findSup(it.supplierId); });
    var pend = pendingItemIds();
    var cur = st.ui.sup || 'all';
    if (cur !== 'all' && cur !== '__none' && !findSup(cur)) cur = 'all';

    function linesCount(sid) {
      var n = 0;
      st.db.items.forEach(function (it) {
        var mine = (findSup(it.supplierId) ? it.supplierId : '') === sid;
        if (!mine) return;
        if (it.orderMode === 'manual') { if (intOf(it.manualQty, 0) > 0) n++; }
        else if (!pend[it.id] && isTriggered(it)) n++;
      });
      return n;
    }
    var chips = '<div class="kso-chips" role="tablist" aria-label="' + esc(L('거래처', 'Suppliers')) + '">';
    chips += '<button type="button" class="kso-chip' + (cur === 'all' ? ' on' : '') + '" data-kso-act="sup-pick" data-id="all">' + esc(L('전체', 'All')) + '</button>';
    sups.forEach(function (s) {
      var n = linesCount(s.id);
      chips += '<button type="button" class="kso-chip' + (cur === s.id ? ' on' : '') + '" data-kso-act="sup-pick" data-id="' + esc(s.id) + '">' + esc(supName(s)) + (n ? '<span class="kso-cnt">' + n + '</span>' : '') + '</button>';
    });
    if (hasUn) chips += '<button type="button" class="kso-chip' + (cur === '__none' ? ' on' : '') + '" data-kso-act="sup-pick" data-id="__none">' + esc(L('미지정', 'Unassigned')) + '</button>';
    chips += '</div>';

    var blocks = '';
    if (!st.db.items.length && !sups.length) {
      blocks = '<div class="kso-empty">' + esc(L('거래처·품목이 없어요', 'No suppliers or items yet')) + '</div>';
    } else if (cur === 'all') {
      blocks = sups.map(function (s) { return supBlockHTML(s); }).join('');
      if (hasUn) blocks += supBlockHTML(null);
    } else if (cur === '__none') {
      blocks = supBlockHTML(null);
    } else {
      blocks = supBlockHTML(findSup(cur));
    }
    return chips + blocks;
  }

  function stockStepper(it) {
    return '<div class="kso-stepper">'
      + '<button type="button" class="kso-stp" data-kso-act="stock-step" data-id="' + esc(it.id) + '" data-v="-1" aria-label="' + esc(itemName(it) + ' ' + L('빼기', 'minus')) + '">−</button>'
      + '<span class="kso-sq"><b id="ksoStk-' + esc(it.id) + '">' + qtyText(it.stock) + '</b><span>' + esc(itemUnit(it)) + '</span></span>'
      + '<button type="button" class="kso-stp plus" data-kso-act="stock-step" data-id="' + esc(it.id) + '" data-v="1" aria-label="' + esc(itemName(it) + ' ' + L('더하기', 'plus')) + '">＋</button>'
      + '</div>';
  }
  function itemMeta(it) {
    var out = [];
    if (it.packQty > 1) out.push('1' + itemOrderUnit(it) + ' = ' + it.packQty + itemUnit(it));
    out.push(money(it.price) + '/' + itemOrderUnit(it));
    return out.join(' · ');
  }
  function supAutoRowHTML(it, pend) {
    var triggered = !pend[it.id] && isTriggered(it);
    var waiting = !!pend[it.id];
    var pills = '';
    if (triggered) pills += pill('⚡ ' + esc(L('자동 담김', 'Auto-added')), 'amber');
    else if (waiting) pills += pill('🚚 ' + esc(L('입고 대기 중', 'Awaiting delivery')), 'blue');
    else pills += pill(esc(L('기준 초과', 'Above threshold')), 'gray');
    if (it.price > it.prevPrice && it.prevPrice > 0) pills += pill('↑ ' + esc(L('단가', 'Price') + ' ' + pctText((it.price - it.prevPrice) / it.prevPrice * 100)), 'red');
    return '<div class="kso-row" data-kso-row="' + esc(it.id) + '" data-mode="auto">'
      + '<div class="kso-row-top"><div class="kso-row-nm"><b>' + esc(itemName(it)) + '</b> <span class="kso-pills">' + pills + '</span></div>' + stockStepper(it) + '</div>'
      + '<div class="kso-row-bot">'
      + '<label class="kso-min">' + esc(L('기준', 'At ≤')) + ' <input class="kso-num" type="number" min="0" step="0.1" inputmode="decimal" data-kso-in="reorderAt" data-id="' + esc(it.id) + '" value="' + esc(it.reorderAt) + '" aria-label="' + esc(itemName(it) + ' ' + L('발주 기준 수량', 'reorder point')) + '"> ' + esc(itemUnit(it)) + ' ' + esc(L('이하', 'or less')) + '</label>'
      + '<span class="kso-arrow">→</span>'
      + '<label class="kso-min">' + esc(L('자동', 'auto')) + ' <input class="kso-num" type="number" min="1" step="1" inputmode="numeric" data-kso-in="orderQty" data-id="' + esc(it.id) + '" value="' + esc(it.orderQty) + '" aria-label="' + esc(itemName(it) + ' ' + L('기본 발주 수량', 'default order qty')) + '"> ' + esc(itemOrderUnit(it)) + '</label>'
      + '<span class="kso-meta">' + esc(itemMeta(it)) + '</span>'
      + '<span class="kso-row-acts"><button type="button" class="kso-btn sm kso-soft" data-kso-act="item-edit" data-id="' + esc(it.id) + '">' + esc(L('수정', 'Edit')) + '</button></span>'
      + '</div></div>';
  }
  function supManualRowHTML(it) {
    var inB = intOf(it.manualQty, 0) > 0;
    var pills = pill('✋ ' + esc(L('수동', 'Manual')), 'violet');
    if (inB) pills += pill('✓ ' + esc(L('담김', 'Added') + ' ' + it.manualQty + itemOrderUnit(it)), 'green');
    return '<div class="kso-row" data-kso-row="' + esc(it.id) + '" data-mode="manual">'
      + '<div class="kso-row-top"><div class="kso-row-nm"><b>' + esc(itemName(it)) + '</b> <span class="kso-pills">' + pills + '</span></div>' + stockStepper(it) + '</div>'
      + '<div class="kso-row-bot"><span class="kso-meta">' + esc(itemMeta(it)) + '</span>'
      + '<span class="kso-row-acts">'
      + '<button type="button" class="kso-btn sm ' + (inB ? 'kso-green' : 'kso-primary') + '" data-kso-act="manual-toggle" data-id="' + esc(it.id) + '" aria-pressed="' + inB + '">' + (inB ? esc(L('담김 ✓', 'Added ✓')) : esc(L('＋ 발주에 담기', '+ Add to order'))) + '</button>'
      + '<button type="button" class="kso-btn sm kso-soft" data-kso-act="item-edit" data-id="' + esc(it.id) + '">' + esc(L('수정', 'Edit')) + '</button>'
      + '</span></div></div>';
  }
  function supBlockHTML(sup) {
    var sid = sup ? sup.id : '';
    var pend = pendingItemIds();
    var items = st.db.items.filter(function (it) { return (findSup(it.supplierId) ? it.supplierId : '') === sid; });
    var autos = items.filter(function (it) { return it.orderMode !== 'manual'; });
    var manuals = items.filter(function (it) { return it.orderMode === 'manual'; });
    var trigN = autos.filter(function (it) { return !pend[it.id] && isTriggered(it); }).length;
    var manIn = manuals.filter(function (it) { return intOf(it.manualQty, 0) > 0; }).length;
    var head = '<div class="kso-sup-h"><h3>' + esc(sup ? supName(sup) : L('거래처 미지정', 'No supplier')) + '</h3>'
      + (sup && sup.phone ? '<a class="kso-phone" href="tel:' + esc(String(sup.phone).replace(/[^0-9+]/g, '')) + '">📞 ' + esc(sup.phone) + '</a>' : '')
      + (sup && sup.contact ? '<span class="kso-hs">' + esc(L('담당 ', 'Contact ') + sup.contact) + '</span>' : '')
      + (sup && sup.moq ? pill('MOQ ' + money(sup.moq), 'gray') : '')
      + '<span class="kso-sp">'
      + (sup ? '<button type="button" class="kso-btn sm" data-kso-act="sup-edit" data-id="' + esc(sup.id) + '">✏️ ' + esc(L('거래처', 'Supplier')) + '</button>' : '')
      + '<button type="button" class="kso-btn sm kso-soft" data-kso-act="item-new" data-sup="' + esc(sid) + '">＋ ' + esc(L('품목 추가', 'Add item')) + '</button>'
      + '</span></div>'
      + (sup && (sup.memo || sup.memoEn) ? '<div class="kso-hs" style="margin:-2px 0 4px">' + esc(L(sup.memo, sup.memoEn || sup.memo)) + '</div>' : '');

    var autoRows = autos.map(function (it) { return supAutoRowHTML(it, pend); }).join('')
      || '<div class="kso-empty" style="margin:8px 10px">' + esc(L('자동 발주 품목 없음', 'No auto items')) + '</div>';
    var manualRows = manuals.map(supManualRowHTML).join('')
      || '<div class="kso-empty" style="margin:8px 10px">' + esc(L('수동 발주 품목 없음', 'No manual items')) + '</div>';

    return '<section class="kso-sup" data-kso-sup="' + esc(sid) + '">'
      + head
      + '<div class="kso-grp auto"><div class="kso-grp-h"><span>⚡ ' + esc(L('자동 발주 품목', 'Auto order items')) + '</span><span class="kso-gc">' + esc(L('자동 담김 ' + trigN + ' · 전체 ' + autos.length, trigN + ' triggered · ' + autos.length + ' total')) + '</span></div>' + autoRows + '</div>'
      + '<div class="kso-grp manual"><div class="kso-grp-h"><span>✋ ' + esc(L('수동 발주 품목', 'Manual order items')) + '</span><span class="kso-gc">' + esc(L('담김 ' + manIn + ' · 전체 ' + manuals.length, manIn + ' added · ' + manuals.length + ' total')) + '</span></div>' + manualRows + '</div>'
      + '</section>';
  }

  function itemViewHTML() {
    var q = String(st.ui.q || '').trim().toLowerCase();
    var pend = pendingItemIds();
    var list = st.db.items.filter(function (it) {
      if (!q) return true;
      var hay = (it.name + ' ' + (it.nameEn || '') + ' ' + it.unit + ' ' + (it.unitEn || '') + ' ' + supName(findSup(it.supplierId))).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    var search = '<div class="kso-search"><span>🔍</span><input id="ksoQ" type="search" autocomplete="off" value="' + esc(st.ui.q || '') + '" placeholder="' + esc(L('품목 검색', 'Search items')) + '" aria-label="' + esc(L('품목 검색', 'Search items')) + '">' + (st.ui.q ? '<button type="button" class="kso-btn sm" data-kso-act="q-clear">×</button>' : '') + '</div>';
    if (!list.length) return search + '<div class="kso-empty">' + esc(L('조건에 맞는 품목이 없어요', 'No items match')) + '</div>';
    var cards = list.map(function (it) {
      var isMan = it.orderMode === 'manual';
      var pills = isMan ? pill('✋ ' + esc(L('수동', 'Manual')), 'violet') : pill('⚡ ' + esc(L('자동', 'Auto')), 'blue');
      if (pend[it.id]) pills += pill('🚚 ' + esc(L('입고 대기', 'Awaiting')), 'blue');
      else if (!isMan && isTriggered(it)) pills += pill(esc(L('기준 이하 · 자동 담김', 'At or below · auto-added')), 'amber');
      if (it.price > it.prevPrice && it.prevPrice > 0) pills += pill('↑ ' + esc(pctText((it.price - it.prevPrice) / it.prevPrice * 100)), 'red');
      var threshold = isMan
        ? L('담으면 ' + it.orderQty + itemOrderUnit(it), '' + it.orderQty + ' ' + itemOrderUnit(it) + ' when added')
        : L('기준 ' + qtyText(it.reorderAt) + itemUnit(it) + ' 이하 → 자동 ' + it.orderQty + itemOrderUnit(it), 'At ≤ ' + qtyText(it.reorderAt) + ' ' + itemUnit(it) + ' → auto ' + it.orderQty + ' ' + itemOrderUnit(it));
      return '<div class="kso-sc" data-kso-sc="' + esc(it.id) + '">'
        + '<div class="kso-sc-h"><b>' + esc(itemName(it)) + '</b>' + stockStepper(it) + '</div>'
        + '<div class="kso-sc-m">' + pills + '<span class="kso-meta">' + esc(supName(findSup(it.supplierId))) + ' · ' + esc(itemMeta(it)) + '</span></div>'
        + '<div class="kso-sc-a">'
        + '<span class="kso-hs">' + esc(threshold) + '</span>'
        + (isMan ? '<button type="button" class="kso-btn sm ' + (intOf(it.manualQty, 0) > 0 ? 'kso-green' : 'kso-primary') + '" data-kso-act="manual-toggle" data-id="' + esc(it.id) + '">' + (intOf(it.manualQty, 0) > 0 ? esc(L('담김 ✓', 'Added ✓')) : esc(L('＋ 발주에 담기', '+ Add to order'))) + '</button>' : '')
        + '<button type="button" class="kso-btn sm kso-soft" data-kso-act="item-edit" data-id="' + esc(it.id) + '">' + esc(L('수정', 'Edit')) + '</button>'
        + '</div></div>';
    }).join('');
    return search + cards;
  }

  /* ------------------------------------------------------------------ */
  /* 렌더 — 발주서 탭                                                      */
  /* ------------------------------------------------------------------ */
  function orderHTML() {
    var shop = '<div class="kso-shopbar"><label class="kso-field">' + esc(L('상호명', 'Shop name'))
      + '<input class="kso-in" type="text" maxlength="40" data-kso-in="shop" value="' + esc(st.db.shop || '') + '" placeholder="' + esc(L('우리 매장', 'Our shop')) + '"></label></div>';
    var bundles = buildBundles();
    if (!bundles.length) {
      return shop + '<div class="kso-empty">' + esc(L('담긴 발주 품목이 없어요', 'No items in the order yet')) + '</div>';
    }
    return shop + bundles.map(bundleHTML).join('');
  }
  function lineQtyCtl(l) {
    var it = l.item;
    var mode = l.manual ? 'manual' : 'auto';
    return '<div class="kso-qctl">'
      + '<button type="button" class="kso-qbtn" data-kso-act="line-step" data-id="' + esc(it.id) + '" data-mode="' + mode + '" data-v="-1" aria-label="' + esc(itemName(it) + ' ' + L('빼기', 'minus')) + '">−</button>'
      + '<input class="kso-qin" type="number" min="0" step="1" inputmode="numeric" data-kso-in="line-qty" data-id="' + esc(it.id) + '" data-mode="' + mode + '" value="' + esc(l.qty) + '" aria-label="' + esc(itemName(it) + ' ' + L('발주 수량', 'order qty')) + '">'
      + '<button type="button" class="kso-qbtn" data-kso-act="line-step" data-id="' + esc(it.id) + '" data-mode="' + mode + '" data-v="1" aria-label="' + esc(itemName(it) + ' ' + L('더하기', 'plus')) + '">＋</button>'
      + '</div>';
  }
  function bundleLineHTML(l) {
    var it = l.item;
    var ul = itemOrderUnit(it);
    var hint = l.manual
      ? L(money(l.price) + '/' + ul, money(l.price) + '/' + ul)
      : L('기준 ' + qtyText(it.reorderAt) + itemUnit(it) + ' 이하 → ' + it.orderQty + ul, 'At ≤ ' + qtyText(it.reorderAt) + ' ' + itemUnit(it) + ' → ' + it.orderQty + ' ' + ul);
    var over = l.qty >= Math.max(1, it.orderQty || 1) * 3 && l.qty > 3;
    return '<div class="kso-line">'
      + '<div class="kso-ln">' + esc(itemName(it)) + ' ' + (l.manual ? pill('✋ ' + esc(L('수동', 'Manual')), 'amber') : pill('⚡ ' + esc(L('자동', 'Auto')), 'blue')) + '<span class="kso-ls">' + esc(hint) + '</span></div>'
      + lineQtyCtl(l)
      + '<span class="kso-ls" style="flex:none">' + esc(ul) + '</span>'
      + '<span class="kso-ot">' + money(l.subtotal) + '</span>'
      + (over ? '<div class="kso-warn warn" style="width:100%;margin-top:4px">⚠️ ' + esc(L('과다 발주 확인 — 평소 ' + (it.orderQty || 1) + ul + '인데 ' + l.qty + ul + '예요.', 'Over-order check — usually ' + (it.orderQty || 1) + ' ' + ul + ', now ' + l.qty + ' ' + ul + '.')) + '</div>' : '')
      + '</div>';
  }
  function bundleHTML(b) {
    var sup = b.supplier;
    var sid = b.supplierId || '';
    var msg = bundleMessage(b);
    var moqBlock = '';
    if (b.moq > 0) {
      moqBlock = b.moqShort > 0
        ? '<div class="kso-warn warn">⚠️ ' + esc(L('최소주문금액 ' + money(b.moq) + ' 미달 — 지금 ' + money(b.total) + ', ' + money(b.moqShort) + ' 더 담아야 해요.', 'Below minimum order ' + money(b.moq) + ' — now ' + money(b.total) + ', add ' + money(b.moqShort) + ' more.')) + '</div>'
        : '<div class="kso-warn ok">✓ ' + esc(L('최소주문금액 ' + money(b.moq) + ' 충족', 'Minimum order ' + money(b.moq) + ' met')) + '</div>';
    }
    var todayOrders = b.sentToday || [];
    return '<div class="kso-bn" data-kso-bundle="' + esc(sid) + '">'
      + '<div class="kso-bn-h"><h3>' + esc(sup ? supName(sup) : L('거래처 미지정', 'No supplier')) + '</h3>'
      + (sup && sup.phone ? '<a class="kso-phone" href="tel:' + esc(String(sup.phone).replace(/[^0-9+]/g, '')) + '">📞 ' + esc(sup.phone) + '</a>' : '')
      + (todayOrders.length ? pill('✓ ' + esc(L('오늘 발주 완료', 'Ordered today')), 'green') : pill('🚚 ' + esc(L('배송 예정 ', 'Delivery ') + fmtDate(addDays(todayYmd(), 1), true)), 'blue'))
      + pill(esc(L('자동 ' + b.autoLines.length + ' · 수동 ' + b.manualLines.length + ' 품목 · 합계 ', 'auto ' + b.autoLines.length + ' · manual ' + b.manualLines.length + ' · total ') + money(b.total)), 'gray')
      + '</div>'
      + moqBlock
      + '<div class="kso-grp auto"><div class="kso-grp-h"><span>⚡ ' + esc(L('자동 발주', 'Auto order')) + '</span><span class="kso-gc">' + b.autoLines.length + '</span></div>'
      + (b.autoLines.length ? b.autoLines.map(bundleLineHTML).join('') : '<div class="kso-empty" style="margin:8px 10px">' + esc(L('자동 품목 없음', 'No auto items')) + '</div>')
      + '</div>'
      + '<div class="kso-grp manual"><div class="kso-grp-h"><span>✋ ' + esc(L('수동 발주', 'Manual order')) + '</span><span class="kso-gc">' + b.manualLines.length + '</span></div>'
      + (b.manualLines.length ? b.manualLines.map(bundleLineHTML).join('') : '<div class="kso-empty" style="margin:8px 10px">' + esc(L('수동 묶음 없음', 'No manual items')) + '</div>')
      + '</div>'
      + '<pre class="kso-msg" id="ksoMsg-' + esc(sid) + '">' + esc(msg) + '</pre>'
      + '<div class="kso-bacts2">'
      + '<button type="button" class="kso-btn sm kso-soft" data-kso-act="bundle-copy" data-id="' + esc(sid) + '">📋 ' + esc(L('문구 복사', 'Copy message')) + '</button>'
      + '<button type="button" class="kso-btn sm" data-kso-act="bundle-sms" data-id="' + esc(sid) + '">💬 ' + esc(L('문자 보내기', 'Send SMS')) + '</button>'
      + '<button type="button" class="kso-btn sm kso-primary" data-kso-act="bundle-confirm" data-id="' + esc(sid) + '">✅ ' + esc(L('발주 확정 → 입고 대기', 'Confirm → awaiting delivery')) + '</button>'
      + '</div>'
      + '</div>';
  }

  /* ------------------------------------------------------------------ */
  /* 렌더 — 입고 검수 탭                                                    */
  /* ------------------------------------------------------------------ */
  function statusPill(o) {
    var T = todayYmd();
    if (o.status === 'received') return pill('✓ ' + esc(L('입고 완료', 'Received')), 'green');
    if (o.status === 'partial') return pill(esc(L('일부 입고 · 미입고 ' + orderShortLines(o).length + '품목', 'Partial · ' + orderShortLines(o).length + ' short')), 'red');
    if (o.deliveryDue && o.deliveryDue < T) return pill(esc(L('미도착 지연 D+' + Math.abs(daysBetween(T, o.deliveryDue)), 'Late D+' + Math.abs(daysBetween(T, o.deliveryDue)))), 'red');
    if (o.deliveryDue === T) return pill(esc(L('오늘 입고 예정', 'Due today')), 'blue');
    if (o.deliveryDue && o.deliveryDue > T) return pill(esc(L('배송 예정 D-' + daysBetween(T, o.deliveryDue), 'Due in ' + daysBetween(T, o.deliveryDue) + 'd')), 'amber');
    return pill(esc(L('입고 대기', 'Awaiting')), 'gray');
  }
  function receiptLinesHTML(o) {
    return (o.lines || []).map(function (l) {
      var it = findItem(l.itemId);
      var ul = it ? itemOrderUnit(it) : L('개', 'ea');
      var short = Math.max(0, round2(l.qty - (l.receivedQty || 0)));
      var pct = (it && l.price && it.price) ? (l.price - it.price) / it.price * 100 : 0;
      var rp = l.receivedPrice;
      var priceUp = (rp != null && l.price > 0 && rp > l.price) ? (rp - l.price) / l.price * 100 : 0;
      return '<div class="kso-line">'
        + '<div class="kso-ln">' + esc(it ? itemName(it) : L(l.name, l.nameEn || l.name)) + ' '
        + (short > 0
          ? ((l.receivedQty || 0) > 0
            ? pill(esc(L('미입고 ' + qtyText(short) + ul, 'Short ' + qtyText(short) + ' ' + ul)), 'red')
            : pill(esc(L('입고 대기 ' + qtyText(short) + ul, 'Awaiting ' + qtyText(short) + ' ' + ul)), 'blue'))
          : pill('✓ ' + esc(L('입고 완료', 'Received')), 'green'))
        + (priceUp >= 0.05 ? pill(esc(L('단가', 'Price') + ' ' + pctText(priceUp)), priceUp >= 5 ? 'red' : 'amber') : '')
        + '<span class="kso-ls">' + esc(L('발주 ', 'ordered ') + qtyText(l.qty) + ul + ' · ' + money(l.price) + '/' + ul + (l.receivedQty ? ' · ' + L('입고 ', 'received ') + qtyText(l.receivedQty) + ul : '') + (rp != null && rp !== l.price ? ' · ' + L('입고 단가 ', 'received at ') + money(rp) : '')) + '</span></div>'
        + '<span class="kso-ot">' + money(l.qty * l.price) + '</span>'
        + '</div>';
    }).join('');
  }
  function receiptCardHTML(o) {
    var sup = findSup(o.supplierId);
    var T = todayYmd();
    var part = o.status === 'partial';
    var late = o.status === 'sent' && o.deliveryDue && o.deliveryDue < T;
    var dueTxt = o.deliveryDue ? fmtDate(o.deliveryDue, true) : '-';
    return '<div class="kso-bn" data-kso-order="' + esc(o.id) + '">'
      + '<div class="kso-bn-h"><h3>' + esc(sup ? supName(sup) : L('거래처 미지정', 'No supplier')) + '</h3>' + statusPill(o)
      + pill(esc(o.no || ''), 'gray')
      + (sup && sup.phone ? '<a class="kso-phone" href="tel:' + esc(String(sup.phone).replace(/[^0-9+]/g, '')) + '">📞 ' + esc(sup.phone) + '</a>' : '')
      + '</div>'
      + '<div class="kso-sc-m" style="margin-bottom:4px">' + pill('🚚 ' + esc(L('배송 예정 ', 'Delivery due ') + dueTxt), 'blue') + pill(esc(L('발주일 ', 'ordered ') + fmtDate(o.date, false) + ' · ' + L('합계 ', 'total ') + money(o.total)), 'gray') + '</div>'
      + '<div>' + receiptLinesHTML(o) + '</div>'
      + (part ? '<div class="kso-warn warn" style="margin-top:6px">⚠️ ' + esc(L('미입고 ' + orderShortLines(o).length + '품목 — 받은 만큼만 재고에 올렸어요. 아래 [누락 재요청 문자]로 거래처에 확인을 요청하세요.', orderShortLines(o).length + ' short item(s) — only received quantities were added to stock. Use [Short re-request] below.')) + '</div>' : '')
      + (late ? '<div class="kso-warn warn" style="margin-top:6px">🚨 ' + esc(L('배송 예정일이 지났는데 입고 확인이 안 됐어요 — [미도착(지연)]으로 거래처에 독촉 문자를 보내세요.', 'Delivery date has passed with no check-in — use [Not arrived] to chase the supplier.')) + '</div>' : '')
      + '<div class="kso-bacts2">'
      + '<button type="button" class="kso-btn sm kso-green" data-kso-act="recv-all" data-id="' + esc(o.id) + '">✅ ' + esc(L('전체 입고', 'Receive all')) + '</button>'
      + '<button type="button" class="kso-btn sm kso-soft" data-kso-act="recv-partial" data-id="' + esc(o.id) + '">✏️ ' + esc(L('일부 입고 / 누락', 'Partial / short')) + '</button>'
      + '<button type="button" class="kso-btn sm ' + (late ? 'kso-danger' : '') + '" data-kso-act="recv-late" data-id="' + esc(o.id) + '">⏰ ' + esc(L('미도착(지연)', 'Not arrived (late)')) + '</button>'
      + (part ? '<button type="button" class="kso-btn sm kso-danger" data-kso-act="short-msg" data-id="' + esc(o.id) + '">📋 ' + esc(L('누락 재요청 문자', 'Short re-request')) + '</button>' : '')
      + '<button type="button" class="kso-btn sm" data-kso-act="recv-cancel" data-id="' + esc(o.id) + '">↩️ ' + esc(L('입고 대기 취소', 'Cancel order')) + '</button>'
      + '</div></div>';
  }
  function receiveHTML() {
    var flash = '';
    if (st.ui.flash && st.ui.flash.text) flash = '<div class="kso-warn ' + (st.ui.flash.kind || 'blue') + '">' + esc(st.ui.flash.text) + '</div>';
    var pend = pendingOrders();
    var done = st.db.orders.filter(function (o) { return o.status === 'received'; })
      .sort(function (a, b) { return String(b.receivedAt || b.date).localeCompare(String(a.receivedAt || a.date)); }).slice(0, 5);
    var pendHTML = pend.length ? pend.map(receiptCardHTML).join('')
      : '<div class="kso-empty">' + esc(L('입고 대기 중인 발주가 없어요', 'No orders awaiting delivery')) + '</div>';
    var doneHTML = done.length
      ? '<div class="kso-hs" style="margin:14px 2px 6px;font-weight:800">' + esc(L('최근 입고 완료', 'Recently received')) + '</div>'
        + done.map(function (o) {
          var sup = findSup(o.supplierId);
          return '<div class="kso-sc"><div class="kso-sc-h"><b>' + esc(sup ? supName(sup) : L('거래처 미지정', 'No supplier')) + '</b>' + pill('✓ ' + esc(L('입고 완료', 'Received')), 'green') + '</div>'
            + '<div class="kso-sc-m"><span class="kso-hs">' + esc((o.no || '') + ' · ' + fmtDate(o.receivedAt ? String(o.receivedAt).slice(0, 10) : o.date, false) + ' · ' + money(o.total)) + '</span></div></div>';
        }).join('')
      : '';
    return flash + pendHTML + doneHTML;
  }

  /* ------------------------------------------------------------------ */
  /* 렌더 — 서브 모달 (품목·거래처 편집 / 일부 입고 / 문자 문구)            */
  /* ------------------------------------------------------------------ */
  function subHTML() {
    var s = st.ui.sub;
    if (!s) return '';
    if (s.type === 'item') return itemSubHTML(s);
    if (s.type === 'sup') return supSubHTML(s);
    if (s.type === 'recv') return recvSubHTML(s);
    if (s.type === 'msg') return msgSubHTML(s);
    if (s.type === 'confirm') return confirmSubHTML(s);
    return '';
  }
  function confirmSubHTML(s) {
    return '<div class="kso-subwrap" data-kso-act="sub-backdrop"><div class="kso-subc kso-confirm" role="alertdialog" aria-modal="true" aria-label="' + esc(s.title || L('확인', 'Confirm')) + '">'
      + '<h3>❓ ' + esc(s.title || L('확인', 'Confirm')) + '</h3>'
      + (s.text ? '<div class="kso-subt" style="white-space:pre-line;font-size:12.5px;color:#252C3B;line-height:1.55">' + esc(s.text) + '</div>' : '')
      + '<div class="kso-foot"><span class="kso-grow"></span>'
      + '<button type="button" class="kso-btn" data-kso-act="confirm-cancel">' + esc(L('취소', 'Cancel')) + '</button>'
      + '<button type="button" class="kso-btn ' + (s.danger ? 'kso-danger-solid' : 'kso-primary') + '" data-kso-act="confirm-ok">' + esc(s.okLabel || L('확인', 'Confirm')) + '</button>'
      + '</div></div></div>';
  }
  /* 모든 추가·수정 저장·삭제는 이 확인 모달을 거친다 (취소하면 하던 입력은 그대로 남아요) */
  function askConfirm(o) {
    var prev = (st.ui.sub && st.ui.sub.type !== 'confirm') ? st.ui.sub : (st.ui.confirmBack || null);
    setTimeout(function () {
      st.ui.confirmBack = prev;
      st.ui.sub = { type: 'confirm', title: o.title, text: o.text || '', okLabel: o.okLabel || '', danger: !!o.danger, run: o.run };
      render();
    }, 0);
  }
  function optSup(selected) {
    var h = '<option value="">' + esc(L('거래처 미지정', 'No supplier')) + '</option>';
    st.db.suppliers.forEach(function (s) {
      h += '<option value="' + esc(s.id) + '"' + (selected === s.id ? ' selected' : '') + '>' + esc(supName(s)) + '</option>';
    });
    return h;
  }
  function itemSubHTML(s) {
    var d = s.draft;
    var isNew = !s.id;
    var modeAuto = d.orderMode !== 'manual';
    return '<div class="kso-subwrap" data-kso-act="sub-backdrop"><div class="kso-subc" role="dialog" aria-modal="true" aria-label="' + esc(isNew ? L('품목 추가', 'Add item') : L('품목 수정', 'Edit item')) + '">'
      + '<h3>' + esc(isNew ? L('품목 추가', 'Add item') : L('품목 수정', 'Edit item')) + '</h3>'
      + '<div class="kso-g2"><label class="kso-field">' + esc(L('품목명 (한글) *', 'Item name *')) + '<input class="kso-in" id="ksoFName" data-kso-field="name" value="' + esc(d.name) + '" maxlength="60"></label>'
      + '<label class="kso-field">' + esc(L('품목명 (영문)', 'Item name (EN)')) + '<input class="kso-in" id="ksoFNameEn" data-kso-field="nameEn" value="' + esc(d.nameEn) + '" maxlength="60"></label></div>'
      + '<div class="kso-g2 kso-sec"><label class="kso-field">' + esc(L('거래처', 'Supplier')) + '<select class="kso-in" id="ksoFSup" data-kso-field="supplierId">' + optSup(d.supplierId) + '</select></label>'
      + '<label class="kso-field">' + esc(L('단가 (원 / 발주 단위)', 'Price (per order unit)')) + '<input class="kso-in" id="ksoFPrice" type="number" min="0" step="100" inputmode="numeric" data-kso-field="price" value="' + esc(d.price) + '"></label></div>'
      + '<div class="kso-sec"><div class="kso-field">' + esc(L('발주 방식', 'Order mode')) + '</div>'
      + '<div class="kso-seg" style="margin-top:5px">'
      + '<button type="button" class="' + (modeAuto ? 'on' : '') + '" data-kso-act="item-mode" data-v="auto">⚡ ' + esc(L('자동', 'Auto')) + '</button>'
      + '<button type="button" class="' + (!modeAuto ? 'on' : '') + '" data-kso-act="item-mode" data-v="manual">✋ ' + esc(L('수동', 'Manual')) + '</button>'
      + '</div></div>'
      + '<div class="kso-g3 kso-sec"><label class="kso-field">' + esc(L('실사 단위', 'Count unit')) + '<input class="kso-in" id="ksoFUnit" data-kso-field="unit" value="' + esc(d.unit) + '" maxlength="12"></label>'
      + '<label class="kso-field">' + esc(L('발주 단위', 'Order unit')) + '<input class="kso-in" id="ksoFOU" data-kso-field="orderUnit" value="' + esc(d.orderUnit) + '" maxlength="12"></label>'
      + '<label class="kso-field">' + esc(L('1발주단위 = 실사단위', '1 order unit = count units')) + '<input class="kso-in" id="ksoFPack" type="number" min="1" step="1" inputmode="numeric" data-kso-field="packQty" value="' + esc(d.packQty) + '"></label></div>'
      + '<div class="kso-g3 kso-sec"><label class="kso-field">' + esc(L('현재고 (실사 단위)', 'Stock (count units)')) + '<input class="kso-in" id="ksoFStock" type="number" min="0" step="0.1" inputmode="decimal" data-kso-field="stock" value="' + esc(d.stock) + '"></label>'
      + '<label class="kso-field">' + esc(L('발주 기준 (이하면 자동)', 'Reorder point (at or below)')) + '<input class="kso-in" id="ksoFReorder" type="number" min="0" step="0.1" inputmode="decimal" data-kso-field="reorderAt" value="' + esc(d.reorderAt) + '"></label>'
      + '<label class="kso-field">' + esc(L('기본 발주 수량 (발주 단위)', 'Default order qty (order units)')) + '<input class="kso-in" id="ksoFOrderQty" type="number" min="1" step="1" inputmode="numeric" data-kso-field="orderQty" value="' + esc(d.orderQty) + '"></label></div>'
      + '<div class="kso-foot">'
      + (isNew ? '' : '<button type="button" class="kso-btn kso-danger" data-kso-act="item-del" data-id="' + esc(s.id) + '">' + esc(L('삭제', 'Delete')) + '</button>')
      + '<span class="kso-grow"></span>'
      + '<button type="button" class="kso-btn" data-kso-act="sub-close">' + esc(L('취소', 'Cancel')) + '</button>'
      + '<button type="button" class="kso-btn kso-primary" data-kso-act="item-save">' + esc(L('저장', 'Save')) + '</button>'
      + '</div></div></div>';
  }
  function supSubHTML(s) {
    var d = s.draft;
    var isNew = !s.id;
    return '<div class="kso-subwrap" data-kso-act="sub-backdrop"><div class="kso-subc" role="dialog" aria-modal="true" aria-label="' + esc(isNew ? L('거래처 추가', 'Add supplier') : L('거래처 수정', 'Edit supplier')) + '">'
      + '<h3>' + esc(isNew ? L('거래처 추가', 'Add supplier') : L('거래처 수정', 'Edit supplier')) + '</h3>'
      + '<div class="kso-g2"><label class="kso-field">' + esc(L('거래처명 (한글) *', 'Supplier name *')) + '<input class="kso-in" id="ksoGSupName" data-kso-field="name" value="' + esc(d.name) + '" maxlength="60"></label>'
      + '<label class="kso-field">' + esc(L('거래처명 (영문)', 'Supplier name (EN)')) + '<input class="kso-in" id="ksoGSupNameEn" data-kso-field="nameEn" value="' + esc(d.nameEn) + '" maxlength="60"></label></div>'
      + '<div class="kso-g3 kso-sec"><label class="kso-field">' + esc(L('연락처 (문자·전화)', 'Phone (SMS · call)')) + '<input class="kso-in" id="ksoGPhone" data-kso-field="phone" value="' + esc(d.phone) + '" maxlength="30" placeholder="010-0000-0000"></label>'
      + '<label class="kso-field">' + esc(L('담당자 (선택)', 'Contact (optional)')) + '<input class="kso-in" id="ksoGContact" data-kso-field="contact" value="' + esc(d.contact || '') + '" maxlength="30"></label>'
      + '<label class="kso-field">' + esc(L('최소주문금액 (MOQ, 원)', 'Minimum order (MOQ, KRW)')) + '<input class="kso-in" id="ksoGMoq" type="number" min="0" step="1000" inputmode="numeric" data-kso-field="moq" value="' + esc(d.moq) + '"></label></div>'
      + '<label class="kso-field kso-sec">' + esc(L('메모 (한글)', 'Note')) + '<input class="kso-in" id="ksoGMemo" data-kso-field="memo" value="' + esc(d.memo) + '" maxlength="120"></label>'
      + '<div class="kso-foot">'
      + (isNew ? '' : '<button type="button" class="kso-btn kso-danger" data-kso-act="sup-del" data-id="' + esc(s.id) + '">' + esc(L('삭제', 'Delete')) + '</button>')
      + '<span class="kso-grow"></span>'
      + '<button type="button" class="kso-btn" data-kso-act="sub-close">' + esc(L('취소', 'Cancel')) + '</button>'
      + '<button type="button" class="kso-btn kso-primary" data-kso-act="sup-save">' + esc(L('저장', 'Save')) + '</button>'
      + '</div></div></div>';
  }
  function recvSubHTML(s) {
    var o = findOrder(s.orderId);
    if (!o) return '';
    var sup = findSup(o.supplierId);
    var rows = (o.lines || []).map(function (l, idx) {
      var it = findItem(l.itemId);
      var ul = it ? itemOrderUnit(it) : L('개', 'ea');
      var rem = Math.max(0, round2(l.qty - (l.receivedQty || 0)));
      if (rem <= 0) return '';
      var q = (s.qty && s.qty[idx] != null) ? s.qty[idx] : rem;
      var p = (s.price && s.price[idx] != null) ? s.price[idx] : l.price;
      return '<div class="kso-sec" style="border-top:1px solid #EEF0F4;padding-top:8px">'
        + '<b style="font-size:13px">' + esc(it ? itemName(it) : L(l.name, l.nameEn || l.name)) + '</b> <span class="kso-hs">' + esc(L('발주 ' + qtyText(l.qty) + ul + ' · 남은 ' + qtyText(rem) + ul, 'ordered ' + qtyText(l.qty) + ' ' + ul + ' · remaining ' + qtyText(rem) + ' ' + ul)) + '</span>'
        + '<div class="kso-g2 kso-sec"><label class="kso-field">' + esc(L('실제 받은 수량 (' + ul + ')', 'Actually received (' + ul + ')')) + '<input class="kso-in" type="number" min="0" max="' + qtyText(l.qty) + '" step="1" inputmode="numeric" data-kso-field="rq:' + idx + '" value="' + esc(q) + '"></label>'
        + '<label class="kso-field">' + esc(L('입고 단가 (원/' + ul + ')', 'Received price (per ' + ul + ')')) + '<input class="kso-in" type="number" min="0" step="100" inputmode="numeric" data-kso-field="rp:' + idx + '" value="' + esc(p) + '"></label></div>'
        + '</div>';
    }).join('');
    return '<div class="kso-subwrap" data-kso-act="sub-backdrop"><div class="kso-subc" role="dialog" aria-modal="true" aria-label="' + esc(L('일부 입고 / 누락 검수', 'Partial delivery / short check')) + '">'
      + '<h3>' + esc(L('일부 입고 / 누락 검수', 'Partial delivery / short check')) + '</h3>'
      + '<div class="kso-subt">' + esc(supName(sup) + ' · ' + (o.no || '') + ' · ' + L('배송 예정 ', 'due ') + fmtDate(o.deliveryDue, true)) + '</div>'
      + rows
      + '<div class="kso-foot"><span class="kso-grow"></span>'
      + '<button type="button" class="kso-btn" data-kso-act="sub-close">' + esc(L('취소', 'Cancel')) + '</button>'
      + '<button type="button" class="kso-btn kso-primary" data-kso-act="recv-save" data-id="' + esc(o.id) + '">' + esc(L('입고 반영', 'Apply receipt')) + '</button></div>'
      + '</div></div>';
  }
  function msgSubHTML(s) {
    return '<div class="kso-subwrap" data-kso-act="sub-backdrop"><div class="kso-subc" role="dialog" aria-modal="true" aria-label="' + esc(s.title || '') + '">'
      + '<h3>' + esc(s.title || '') + '</h3><div class="kso-subt">' + esc(s.sub || '') + '</div>'
      + '<pre class="kso-msg" style="margin-top:0">' + esc(s.text || '') + '</pre>'
      + '<div class="kso-bacts2">'
      + '<button type="button" class="kso-btn sm kso-soft" data-kso-act="msg-copy">📋 ' + esc(L('문구 복사', 'Copy message')) + '</button>'
      + (s.phone ? '<a class="kso-btn sm" href="' + esc(smsHref(s.phone, s.text || '')) + '">💬 ' + esc(L('문자 보내기', 'Send SMS')) + '</a>' : '')
      + '<span class="kso-grow"></span><button type="button" class="kso-btn sm" data-kso-act="sub-close">' + esc(L('닫기', 'Close')) + '</button>'
      + '</div></div></div>';
  }

  /* ------------------------------------------------------------------ */
  /* 토스트 · 클립보드                                                     */
  /* ------------------------------------------------------------------ */
  var toastTimer = null;
  var toastAction = null;
  function toast(msg, kind, action) {
    var el = document.getElementById('ksoToast');
    if (!el) {
      var host = document.getElementById('ksoRoot') || document.body;
      el = document.createElement('div');
      el.id = 'ksoToast';
      el.className = 'kso-toast';
      host.appendChild(el);
    }
    el.innerHTML = '<span class="kso-toast-t">' + esc(msg) + '</span>' + (action ? '<button type="button" class="kso-toast-act" data-kso-act="toast-act">' + esc(action.label) + '</button>' : '');
    el.hidden = false;
    el.style.background = kind === 'err' ? '#B42318' : '#0B1020';
    toastAction = action ? action.run : null;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; toastAction = null; }, action ? 5200 : 2600);
  }
  function copyText(text) {
    return new Promise(function (resolve) {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { resolve(true); }, function () { resolve(legacyCopy(text)); });
          return;
        }
      } catch (e) {}
      resolve(legacyCopy(text));
    });
  }
  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand && document.execCommand('copy');
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
  }

  /* ------------------------------------------------------------------ */
  /* 열기 / 닫기 / 렌더                                                    */
  /* ------------------------------------------------------------------ */
  function lockScroll(on) {
    try {
      if (on) {
        st.prevOverflow = { html: document.documentElement.style.overflow, body: document.body.style.overflow };
        document.documentElement.style.overflow = 'hidden';
        document.body.style.overflow = 'hidden';
      } else if (st.prevOverflow) {
        document.documentElement.style.overflow = st.prevOverflow.html || '';
        document.body.style.overflow = st.prevOverflow.body || '';
        st.prevOverflow = null;
      }
    } catch (e) {}
  }
  function open() {
    if (!st.mounted) mount();
    if (!st.db) { st.db = loadDB() || buildSeed(st.app); save(); }
    st.lang = detectLang();
    st.open = true;
    st.ui.sub = null;
    st.ui.confirmBack = null;
    st.ui.recv = null;
    lockScroll(true);
    render();
  }
  function close() {
    st.open = false;
    st.ui.sub = null;
    st.ui.confirmBack = null;
    st.ui.recv = null;
    st.ui.flash = null;
    lockScroll(false);
    render();
  }
  function reload() {
    st.db = loadDB() || st.db;
    if (st.open) render();
  }
  function render() {
    if (!st.mounted) return;
    var fab = document.getElementById('ksoFab');
    if (fab) {
      fab.setAttribute('aria-label', L('재고·발주 열기', 'Open Stock & Order'));
      fab.setAttribute('title', L('재고·발주', 'Stock & Order'));
      fab.innerHTML = '<span class="kso-fab-in"><span class="kso-fab-i">📦</span><span class="kso-fab-t">' + esc(L('재고·발주', 'Stock & Order')) + '</span></span>';
    }
    var modal = document.getElementById('ksoModal');
    if (!modal) return;
    if (!st.open) {
      modal.hidden = true;
      modal.innerHTML = '';
      return;
    }
    var bodyEl = modal.querySelector('.kso-body');
    var sc = bodyEl ? bodyEl.scrollTop : 0;
    var winSc = modal.scrollTop || 0;
    modal.hidden = false;
    modal.innerHTML = modalHTML() + (st.ui.sub ? subHTML() : '');
    var bodyEl2 = modal.querySelector('.kso-body');
    if (bodyEl2 && sc) bodyEl2.scrollTop = sc;
    try { modal.scrollTop = winSc; } catch (e) {}
  }

  /* ------------------------------------------------------------------ */
  /* 이벤트                                                              */
  /* ------------------------------------------------------------------ */
  function syncField(el) {
    var f = el.getAttribute('data-kso-field');
    var s = st.ui.sub;
    if (!f || !s) return;
    if (f.indexOf('rq:') === 0) {
      var i = f.slice(3);
      if (!s.qty) s.qty = {};
      s.qty[i] = numOf(el.value, 0);
      return;
    }
    if (f.indexOf('rp:') === 0) {
      var j = f.slice(3);
      if (!s.price) s.price = {};
      s.price[j] = numOf(el.value, 0);
      return;
    }
    if (!s.draft) return;
    if (f === 'price' || f === 'packQty' || f === 'stock' || f === 'reorderAt' || f === 'orderQty' || f === 'moq') {
      s.draft[f] = numOf(el.value, 0);
    } else {
      s.draft[f] = el.value;
    }
  }

  function onClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var el = t.closest('[data-kso-act]');
    if (!el) return;
    var act = el.getAttribute('data-kso-act');
    var id = el.getAttribute('data-id') || '';
    var v = el.getAttribute('data-v') || '';

    if (act === 'backdrop') { if (t === el) close(); return; }
    if (act === 'sub-backdrop') { if (t === el) { st.ui.sub = null; st.ui.confirmBack = null; st.ui.recv = null; render(); } return; }

    switch (act) {
      case 'open': open(); break;
      case 'close': close(); break;
      case 'tab': st.ui.tab = v; st.ui.flash = null;  render(); break;
      case 'view': st.ui.view = v; render(); break;
      case 'sup-pick': st.ui.sup = id; render(); break;
      case 'q-clear': st.ui.q = ''; render(); break;

      case 'stock-step': {
        var it = findItem(id);
        if (!it) break;
        var d = Number(v) || 0;
        var prevStock = Number(it.stock || 0);
        var nextStock = Math.max(0, round2(prevStock + d));
        if (nextStock === prevStock) break;
        it.stock = nextStock;
        save();
        render();
        toast(L('재고 ' + qtyText(prevStock) + ' → ' + qtyText(nextStock) + itemUnit(it), 'Stock ' + qtyText(prevStock) + ' → ' + qtyText(nextStock) + ' ' + itemUnit(it)), '', { label: L('되돌리기', 'Undo'), run: function () { var x = findItem(id); if (!x) return; x.stock = prevStock; save(); render(); toast(L('재고를 되돌렸어요.', 'Stock restored.')); } });
        break;
      }
      case 'toast-act': { var fnT = toastAction; toastAction = null; var tEl = document.getElementById('ksoToast'); if (tEl) tEl.hidden = true; if (typeof fnT === 'function') { try { fnT(); } catch (e) {} } break; }
      case 'manual-toggle': toggleManual(id); render(); break;
      case 'cart-remove': {
        var itC = findItem(id);
        if (!itC) break;
        itC.manualQty = 0; save(); render();
        toast(L(itemName(itC) + '을 발주에서 뺐어요.', itemName(itC) + ' removed from the order.'));
        break;
      }

      case 'line-step': {
        var manual = el.getAttribute('data-mode') === 'manual';
        var cur = lineQtyOf(id, manual);
        var nv = cur + (Number(v) || 0);
        if (manual) nv = Math.max(0, nv);
        else nv = Math.max(1, nv);
        setLineQty(id, nv, manual);
        render();
        break;
      }
      case 'bundle-copy': {
        var txt = '';
        var pre = document.getElementById('ksoMsg-' + id);
        if (pre) txt = pre.textContent;
        copyText(txt).then(function (ok) { toast(ok ? L('발주 문구를 복사했어요!', 'Order message copied!') : L('복사에 실패했어요.', 'Copy failed.'), ok ? '' : 'err'); });
        break;
      }
      case 'bundle-sms': {
        var bSms = null;
        buildBundles().forEach(function (x) { if ((x.supplierId || '') === (id || '')) bSms = x; });
        if (!bSms || !bSms.lines.length) { toast(L('보낼 품목이 없어요.', 'Nothing to order.')); break; }
        var hrefSms = smsHref(bSms.supplier ? bSms.supplier.phone : '', bundleMessage(bSms));
        var supSms = bSms.supplier;
        askConfirm({
          title: L('발주 확정 + 문자 보내기', 'Confirm order + send SMS'),
          text: supName(supSms) + '\n' + L('자동 ' + bSms.autoLines.length + ' · 수동 ' + bSms.manualLines.length + ' 품목 · 합계 ' + money(bSms.total), 'auto ' + bSms.autoLines.length + ' · manual ' + bSms.manualLines.length + ' · total ' + money(bSms.total)) + '\n' + L('발주를 확정하고 문자 앱을 열까요?', 'Confirm the order and open your SMS app?'),
          okLabel: L('발주 확정 · 문자 열기', 'Confirm · open SMS'),
          run: function () {
            var ord = confirmOrder(id);
            if (ord) {
              toast(L('발주 확정 → 입고 대기 (배송 예정 ' + fmtDate(ord.deliveryDue, false) + ') · 문자 앱에서 보내기를 눌러 주세요', 'Order confirmed → awaiting delivery ' + fmtDate(ord.deliveryDue, false) + ' · press send in your SMS app'));
              try { window.location.href = hrefSms; } catch (e) {}
            }
          }
        });
        break;
      }
      case 'bundle-confirm': {
        var bC = null;
        buildBundles().forEach(function (x) { if ((x.supplierId || '') === (id || '')) bC = x; });
        if (!bC || !bC.lines.length) { toast(L('보낼 품목이 없어요.', 'Nothing to order.')); break; }
        askConfirm({
          title: L('발주 확정 확인', 'Confirm order'),
          text: supName(bC.supplier) + '\n' + L('자동 ' + bC.autoLines.length + ' · 수동 ' + bC.manualLines.length + ' 품목 · 합계 ' + money(bC.total), 'auto ' + bC.autoLines.length + ' · manual ' + bC.manualLines.length + ' · total ' + money(bC.total)) + '\n' + L('이 발주를 확정하고 입고 대기로 옮길까요?', 'Confirm this order and move it to awaiting delivery?'),
          okLabel: L('발주 확정', 'Confirm order'),
          run: function () {
            var ord2 = confirmOrder(id);
            if (ord2) toast(L('발주 확정 → 입고 대기로 옮겼어요 · 배송 예정 ' + fmtDate(ord2.deliveryDue, false), 'Order confirmed → awaiting delivery ' + fmtDate(ord2.deliveryDue, false)));
          }
        });
        break;
      }

      case 'recv-all': {
        var o = findOrder(id);
        if (!o) break;
        if (!orderShortLines(o).length) { toast(L('이미 입고 완료됐어요.', 'Already received.')); break; }
        var linesAll = orderShortLines(o);
        var sumAll = linesAll.reduce(function (a, l) { return a + round2(l.qty - (l.receivedQty || 0)); }, 0);
        askConfirm({
          title: L('전체 입고 확인', 'Confirm receive all'),
          text: supName(findSup(o.supplierId)) + ' · ' + (o.no || '') + '\n' + L('남은 ' + linesAll.length + '품목 · ' + qtyText(sumAll) + ' 전체를 입고 처리하고 재고에 반영할까요?', 'Receive all remaining ' + linesAll.length + ' item(s) and add them to stock?'),
          okLabel: L('전체 입고', 'Receive all'),
          run: function () {
            var res = applyReceipt(o, null);
            st.ui.flash = res.warnings.length
              ? { kind: 'warn', text: '⚠️ ' + L('단가 인상 경고: ', 'Price alert: ') + res.warnings.join(', ') }
              : { kind: 'ok', text: '✅ ' + L('입고 완료 — 재고에 반영했어요.', 'Received — stock updated.') };
            toast(res.warnings.length ? L('입고 완료 · ⚠️ 단가 인상 경고: ', 'Received · ⚠️ Price alert: ') + res.warnings.join(', ') : L('입고 완료 — 재고에 반영했어요.', 'Received — stock updated.'));
          }
        });
        break;
      }
      case 'recv-cancel': {
        var oc = findOrder(id);
        if (!oc) break;
        var remC = round2(orderRemaining(oc));
        askConfirm({
          title: L('입고 대기 취소', 'Cancel order'),
          text: supName(findSup(oc.supplierId)) + ' · ' + (oc.no || '') + '\n' + L('이 발주를 취소할까요? 남은 ' + qtyText(remC) + ' 수량이 발주서(수동 묶음·발주 수량)로 되돌아가요.', 'Cancel this order? The remaining ' + qtyText(remC) + ' goes back to the order sheet.'),
          okLabel: L('발주 취소', 'Cancel order'), danger: true,
          run: function () {
            (oc.lines || []).forEach(function (l) {
              var itL = findItem(l.itemId); if (!itL) return;
              var rem = round2(l.qty - (l.receivedQty || 0)); if (rem <= 0) return;
              if (itL.orderMode === 'manual') { itL.manualQty = Math.round(intOf(itL.manualQty, 0) + rem); }
              else { if (!st.db.draft) st.db.draft = {}; st.db.draft[itL.id] = Math.round(numOf(st.db.draft[itL.id], 0) + rem); }
            });
            st.db.orders = st.db.orders.filter(function (x) { return x.id !== oc.id; });
            addLog('cancel ' + oc.no);
            save();
            st.ui.flash = { kind: 'blue', text: '↩️ ' + L('발주를 취소했어요 — 품목이 발주서로 돌아왔어요.', 'Order cancelled — items are back on the order sheet.') };
            toast(L('발주를 취소했어요', 'Order cancelled'));
          }
        });
        break;
      }
      case 'recv-partial': {
        var o2 = findOrder(id);
        if (!o2) break;
        var qmap = {}, pmap = {};
        (o2.lines || []).forEach(function (l, idx) {
          qmap[idx] = Math.max(0, round2(l.qty - (l.receivedQty || 0)));
          pmap[idx] = l.price;
        });
        st.ui.sub = { type: 'recv', orderId: id, qty: qmap, price: pmap };
        render();
        break;
      }
      case 'recv-save': {
        var o3 = findOrder(id);
        var s = st.ui.sub;
        if (!o3 || !s) break;
        var map = {};
        var sumQ = 0, priceNotes = [];
        (o3.lines || []).forEach(function (l, idx) {
          var rem = Math.max(0, round2(l.qty - (l.receivedQty || 0)));
          var q = (s.qty && s.qty[idx] != null) ? s.qty[idx] : rem;
          var p = (s.price && s.price[idx] != null) ? s.price[idx] : l.price;
          map[idx] = { qty: q, price: p };
          var itQ = findItem(l.itemId);
          sumQ += Math.min(rem, Math.max(0, round2(numOf(q, 0))));
          if (itQ && p !== l.price) priceNotes.push((st.lang === 'en' ? itQ.nameEn || itQ.name : itQ.name) + ' ' + money(l.price) + ' → ' + money(p));
        });
        askConfirm({
          title: L('입고 반영 확인', 'Confirm receipt'),
          text: supName(findSup(o3.supplierId)) + ' · ' + (o3.no || '') + '\n' + L('받은 수량 합계 ' + qtyText(sumQ) + ' 을 재고에 반영할까요?', 'Add received quantities (total ' + qtyText(sumQ) + ') to stock?') + (priceNotes.length ? '\n' + L('단가 변경: ', 'Price change: ') + priceNotes.join(', ') : ''),
          okLabel: L('입고 반영', 'Apply receipt'),
          run: function () {
            var res2 = applyReceipt(o3, map);
            st.ui.flash = res2.warnings.length
              ? { kind: 'warn', text: '⚠️ ' + L('단가 인상 경고: ', 'Price alert: ') + res2.warnings.join(', ') }
              : (res2.shortCount ? { kind: 'blue', text: '✏️ ' + L('일부 입고 — 받은 만큼만 재고에 올랐어요. 미입고 ' + res2.shortCount + '품목은 [누락 재요청 문자]로 확인하세요.', 'Partial delivery — received quantities added. ' + res2.shortCount + ' short item(s) — use [Short re-request].') }
                : { kind: 'ok', text: '✅ ' + L('입고 완료 — 재고에 반영했어요.', 'Received — stock updated.') });
            toast(res2.shortCount ? L('일부 입고 — 미입고 ' + res2.shortCount + '품목', 'Partial delivery — ' + res2.shortCount + ' short') : L('입고 완료 — 재고에 반영했어요.', 'Received — stock updated.'));
            render();
          }
        });
        break;
      }
      case 'recv-late': {
        var o4 = findOrder(id);
        if (!o4) break;
        o4.chasedAt = nowISO();
        save();
        var sup4 = findSup(o4.supplierId);
        st.ui.sub = { type: 'msg', title: L('미도착(지연) — 거래처 독촉 문자', 'Not arrived (late) — chase message'), sub: supName(sup4) + (sup4 && sup4.phone ? ' · ' + sup4.phone : '') + ' · ' + L('배송 예정 ', 'due ') + fmtDate(o4.deliveryDue, true), text: chaseMessage(o4), phone: sup4 ? sup4.phone : '' };
        render();
        break;
      }
      case 'short-msg': {
        var o5 = findOrder(id);
        if (!o5) break;
        var sup5 = findSup(o5.supplierId);
        st.ui.sub = { type: 'msg', title: L('누락 재요청 문자', 'Short delivery re-request'), sub: supName(sup5) + (sup5 && sup5.phone ? ' · ' + sup5.phone : '') + ' · ' + L('미입고 ' + orderShortLines(o5).length + '품목', orderShortLines(o5).length + ' short item(s)'), text: shortMessage(o5), phone: sup5 ? sup5.phone : '' };
        render();
        break;
      }
      case 'msg-copy': {
        var m = st.ui.sub;
        if (m && m.text) {
          copyText(m.text).then(function (ok) { toast(ok ? L('복사했어요!', 'Copied!') : L('복사에 실패했어요.', 'Copy failed.'), ok ? '' : 'err'); });
        }
        break;
      }

      case 'item-new': {
        var defSup = el.getAttribute('data-sup') || '';
        if (!defSup) { var first = st.db.suppliers[0]; defSup = first ? first.id : ''; }
        st.ui.sub = { type: 'item', id: '', draft: { name: '', nameEn: '', supplierId: defSup, orderMode: 'auto', unit: L('개', 'ea'), orderUnit: L('개', 'ea'), packQty: 1, stock: 0, reorderAt: 0, orderQty: 1, price: 0 } };
        
        render();
        break;
      }
      case 'item-edit': {
        var it2 = findItem(id);
        if (!it2) break;
        st.ui.sub = { type: 'item', id: it2.id, draft: { name: it2.name, nameEn: it2.nameEn, supplierId: it2.supplierId, orderMode: it2.orderMode, unit: it2.unit, orderUnit: it2.orderUnit, packQty: it2.packQty, stock: it2.stock, reorderAt: it2.reorderAt, orderQty: it2.orderQty, price: it2.price } };
        
        render();
        break;
      }
      case 'item-mode': {
        var s2 = st.ui.sub;
        if (s2 && s2.draft) { s2.draft.orderMode = (v === 'manual') ? 'manual' : 'auto'; render(); }
        break;
      }
      case 'item-save': {
        var s3 = st.ui.sub;
        if (!s3 || !s3.draft) break;
        var d3 = s3.draft;
        var nm = String(d3.name || '').trim() || String(d3.nameEn || '').trim();
        if (!nm) { toast(L('품목명을 넣어 주세요.', 'Enter an item name.'), 'err'); break; }
        var o6 = {
          id: s3.id || uid('it'), name: nm, nameEn: String(d3.nameEn || '').trim() || nm, supplierId: d3.supplierId || '',
          unit: String(d3.unit || '').trim() || L('개', 'ea'), unitEn: String(d3.unit || '').trim() || L('개', 'ea'),
          orderUnit: String(d3.orderUnit || '').trim() || String(d3.unit || '').trim() || L('개', 'ea'),
          orderUnitEn: String(d3.orderUnit || '').trim() || String(d3.unit || '').trim() || L('개', 'ea'),
          packQty: Math.max(1, intOf(d3.packQty, 1)), stock: Math.max(0, round2(numOf(d3.stock, 0))),
          reorderAt: Math.max(0, round2(numOf(d3.reorderAt, 0))), orderQty: Math.max(1, intOf(d3.orderQty, 1)),
          price: Math.max(0, Math.round(numOf(d3.price, 0))), orderMode: d3.orderMode === 'manual' ? 'manual' : 'auto',
          manualQty: 0
        };
        if (s3.id) {
          var old = findItem(s3.id);
          if (old) { o6.manualQty = intOf(old.manualQty, 0); o6.prevPrice = old.prevPrice; }
        }
        var ni = normItem(o6);
        var isNewItem = !s3.id;
        var supNm = supName(findSup(ni.supplierId));
        var sumTxt = (st.lang === 'en' ? ni.nameEn : ni.name) + ' · ' + supNm + '\n'
          + L('발주 방식 ' + (ni.orderMode === 'manual' ? '✋ 수동' : '⚡ 자동') + ' · 기준 ' + qtyText(ni.reorderAt) + (st.lang === 'en' ? ' ' + ni.unitEn : ni.unit) + ' 이하 → ' + ni.orderQty + (st.lang === 'en' ? ' ' + ni.orderUnitEn : ni.orderUnit) + ' · 단가 ' + money(ni.price) + (ni.packQty > 1 ? ' · 1' + (st.lang === 'en' ? ni.orderUnitEn : ni.orderUnit) + '=' + ni.packQty + (st.lang === 'en' ? ni.unitEn : ni.unit) : '') + ' · 현재고 ' + qtyText(ni.stock) + (st.lang === 'en' ? ' ' + ni.unitEn : ni.unit),
              'Mode ' + (ni.orderMode === 'manual' ? '✋ Manual' : '⚡ Auto') + ' · at ≤ ' + qtyText(ni.reorderAt) + ' ' + ni.unitEn + ' → ' + ni.orderQty + ' ' + ni.orderUnitEn + ' · price ' + money(ni.price) + (ni.packQty > 1 ? ' · 1' + ni.orderUnitEn + '=' + ni.packQty + ' ' + ni.unitEn : '') + ' · stock ' + qtyText(ni.stock) + ' ' + ni.unitEn);
        askConfirm({
          title: isNewItem ? L('품목 추가 확인', 'Confirm new item') : L('품목 수정 저장 확인', 'Confirm item changes'),
          text: sumTxt + '\n' + (isNewItem ? L('이 품목을 추가할까요?', 'Add this item?') : L('이 내용으로 수정 저장할까요?', 'Save these changes?')),
          okLabel: isNewItem ? L('추가', 'Add') : L('저장', 'Save'),
          run: function () {
            if (s3.id) {
              var idx = -1;
              for (var k = 0; k < st.db.items.length; k++) if (st.db.items[k].id === s3.id) idx = k;
              if (idx >= 0) st.db.items[idx] = ni; else st.db.items.push(ni);
            } else {
              st.db.items.push(ni);
            }
            save();
            toast(isNewItem ? L('품목을 추가했어요.', 'Item added.') : L('품목 수정을 저장했어요.', 'Item saved.'));
          }
        });
        break;
      }
      case 'item-del': {
        var delIt = findItem(id);
        if (!delIt) break;
        askConfirm({
          title: L('품목 삭제 확인', 'Confirm delete item'),
          text: '「' + (st.lang === 'en' ? delIt.nameEn : delIt.name) + '」\n' + L('이 품목을 삭제할까요? 재고·발주 기준·단가가 함께 사라져요.', 'Delete this item? Its stock, reorder point and price go with it.'),
          okLabel: L('삭제', 'Delete'), danger: true,
          run: function () {
            st.db.items = st.db.items.filter(function (x) { return x.id !== id; });
            if (st.db.draft) delete st.db.draft[id];
            save();
            toast(L('품목을 삭제했어요.', 'Item deleted.'));
          }
        });
        break;
      }
      case 'sup-new': {
        st.ui.sub = { type: 'sup', id: '', draft: { name: '', nameEn: '', phone: '', contact: '', moq: 0, memo: '', memoEn: '' } };
        
        render();
        break;
      }
      case 'sup-edit': {
        var sup6 = findSup(id);
        if (!sup6) break;
        st.ui.sub = { type: 'sup', id: sup6.id, draft: { name: sup6.name, nameEn: sup6.nameEn, phone: sup6.phone, contact: sup6.contact || '', moq: sup6.moq, memo: sup6.memo, memoEn: sup6.memoEn } };
        
        render();
        break;
      }
      case 'sup-save': {
        var s4 = st.ui.sub;
        if (!s4 || !s4.draft) break;
        var d4 = s4.draft;
        var snm = String(d4.name || '').trim() || String(d4.nameEn || '').trim();
        if (!snm) { toast(L('거래처명을 넣어 주세요.', 'Enter a supplier name.'), 'err'); break; }
        var ns = normSupplier({ id: s4.id || uid('sup'), name: snm, nameEn: String(d4.nameEn || '').trim() || snm, phone: String(d4.phone || '').trim(), contact: String(d4.contact || '').trim(), moq: Math.max(0, intOf(d4.moq, 0)), memo: String(d4.memo || '').trim(), memoEn: String(d4.memoEn || '').trim() || String(d4.memo || '').trim() });
        var isNewSup = !s4.id;
        var nsTxt = (st.lang === 'en' ? ns.nameEn : ns.name) + ' · ' + (ns.phone || L('연락처 없음', 'no phone')) + ' · ' + L('MOQ ' + (ns.moq ? money(ns.moq) : '없음'), 'MOQ ' + (ns.moq ? money(ns.moq) : 'none'));
        askConfirm({
          title: isNewSup ? L('거래처 추가 확인', 'Confirm new supplier') : L('거래처 수정 저장 확인', 'Confirm supplier changes'),
          text: nsTxt + '\n' + (isNewSup ? L('이 거래처를 추가할까요?', 'Add this supplier?') : L('이 내용으로 수정 저장할까요?', 'Save these changes?')),
          okLabel: isNewSup ? L('추가', 'Add') : L('저장', 'Save'),
          run: function () {
            if (s4.id) {
              var j2 = -1;
              for (var k2 = 0; k2 < st.db.suppliers.length; k2++) if (st.db.suppliers[k2].id === s4.id) j2 = k2;
              if (j2 >= 0) st.db.suppliers[j2] = ns; else st.db.suppliers.push(ns);
            } else {
              st.db.suppliers.push(ns);
            }
            save();
            toast(isNewSup ? L('거래처를 추가했어요.', 'Supplier added.') : L('거래처 수정을 저장했어요.', 'Supplier saved.'));
          }
        });
        break;
      }
      case 'sup-del': {
        var delSup = findSup(id);
        if (!delSup) break;
        var supItems = st.db.items.filter(function (x) { return x.supplierId === id; }).length;
        askConfirm({
          title: L('거래처 삭제 확인', 'Confirm delete supplier'),
          text: '「' + (st.lang === 'en' ? delSup.nameEn : delSup.name) + '」\n' + L('이 거래처를 삭제할까요?' + (supItems ? ' 품목 ' + supItems + '개는 “거래처 미지정”으로 남아요.' : ''), 'Delete this supplier?' + (supItems ? ' ' + supItems + ' item(s) stay as "No supplier".' : '')),
          okLabel: L('삭제', 'Delete'), danger: true,
          run: function () {
            st.db.suppliers = st.db.suppliers.filter(function (x) { return x.id !== id; });
            st.db.items.forEach(function (x) { if (x.supplierId === id) x.supplierId = ''; });
            save();
            toast(L('거래처를 삭제했어요. (품목은 미지정으로 남아요)', 'Supplier deleted. (Items stay as Unassigned)'));
          }
        });
        break;
      }
      case 'confirm-cancel': {
        var backCancel = st.ui.confirmBack || null;
        st.ui.confirmBack = null;
        st.ui.sub = backCancel;
        render();
        break;
      }
      case 'confirm-ok': {
        var cs = st.ui.sub;
        st.ui.sub = null;
        st.ui.confirmBack = null;
        if (cs && typeof cs.run === 'function') { try { cs.run(); } catch (e) {} }
        render();
        break;
      }
      case 'sub-close': st.ui.sub = null; st.ui.confirmBack = null; st.ui.recv = null; render(); break;
      default: break;
    }
  }

  var renderQueued = false;
  function deferRender() {
    if (renderQueued) return;
    renderQueued = true;
    setTimeout(function () { renderQueued = false; render(); }, 0);
  }

  function onChange(e) {
    var el = e.target;
    if (!el || !el.getAttribute) return;
    var kind = el.getAttribute('data-kso-in');
    if (!kind) return;
    var id = el.getAttribute('data-id') || '';
    if (kind === 'reorderAt' || kind === 'orderQty') {
      var it = findItem(id);
      if (!it) return;
      var oldV = (kind === 'reorderAt') ? it.reorderAt : it.orderQty;
      var newV = (kind === 'reorderAt') ? Math.max(0, round2(numOf(el.value, oldV))) : Math.max(1, intOf(el.value, oldV));
      if (newV === oldV) { deferRender(); return; }
      var uTxt = (kind === 'reorderAt') ? itemUnit(it) : itemOrderUnit(it);
      askConfirm({
        title: (kind === 'reorderAt') ? L('발주 기준 수정 확인', 'Confirm reorder point') : L('기본 발주 수량 수정 확인', 'Confirm default order qty'),
        text: itemName(it) + '\n' + ((kind === 'reorderAt') ? L('발주 기준을 ', 'Reorder point ') + qtyText(oldV) + uTxt + ' → ' + qtyText(newV) + uTxt + L(' 로 바꿀까요?', '?') : L('기본 발주 수량을 ', 'Default order qty ') + oldV + uTxt + ' → ' + newV + uTxt + L(' 로 바꿀까요?', '?')),
        okLabel: L('수정', 'Save'),
        run: function () { it[kind] = newV; save(); toast(L('수정했어요.', 'Saved.')); }
      });
      return;
    }
    if (kind === 'shop') {
      var oldShop = String(st.db.shop || '').trim();
      var newShop = String(el.value || '').trim().slice(0, 40);
      if (newShop === oldShop) { deferRender(); return; }
      askConfirm({
        title: L('상호명 수정 확인', 'Confirm shop name'),
        text: L('상호명을 ', 'Shop name ') + '“' + (oldShop || L('우리 매장', 'Our shop')) + '” → “' + (newShop || L('우리 매장', 'Our shop')) + '”' + L(' 로 바꿀까요? 발주 문자 문구에 들어가요.', ' — save this? It is used in order messages.'),
        okLabel: L('수정', 'Save'),
        run: function () { st.db.shop = newShop; save(); toast(L('상호명을 바꿨어요.', 'Shop name saved.')); }
      });
      return;
    }
    if (kind === 'line-qty') {
      var manual = el.getAttribute('data-mode') === 'manual';
      var q = intOf(el.value, manual ? 1 : 1);
      setLineQty(id, q, manual);
      deferRender();
      return;
    }
  }

  function onInput(e) {
    var el = e.target;
    if (!el || !el.getAttribute) return;
    var f = el.getAttribute('data-kso-field');
    if (f) { syncField(el); return; }
    if (el.id === 'ksoQ') { st.ui.q = el.value; renderSearchOnly(); }
  }

  /* 검색 중에는 목록만 갱신(입력 포커스 유지) */
  function renderSearchOnly() {
    var modal = document.getElementById('ksoModal');
    if (!modal) return;
    var inp = modal.querySelector('#ksoQ');
    var q = st.ui.q || '';
    var caret = null;
    try { caret = inp ? inp.selectionStart : null; } catch (e) {}
    var bodyEl = modal.querySelector('.kso-body');
    if (!bodyEl || st.ui.tab !== 'stock' || st.ui.view !== 'item') return;
    bodyEl.innerHTML = stockHTML();
    var inp2 = bodyEl.querySelector('#ksoQ');
    if (inp2) {
      try { inp2.focus(); if (caret != null) inp2.setSelectionRange(caret, caret); } catch (e2) {}
    }
    void q;
  }

  /* ------------------------------------------------------------------ */
  /* 마운트                                                              */
  /* ------------------------------------------------------------------ */
  function mount() {
    if (st.mounted) return;
    if (!st.app) return;
    if (!document.body) return;
    injectStyle();
    var root = document.createElement('div');
    root.id = 'ksoRoot';
    root.className = 'kso-root';
    var fab = document.createElement('button');
    fab.id = 'ksoFab';
    fab.type = 'button';
    fab.className = 'kso-fab';
    fab.setAttribute('data-kso-act', 'open');
    root.appendChild(fab);
    var modal = document.createElement('div');
    modal.id = 'ksoModal';
    modal.className = 'kso-overlay';
    modal.hidden = true;
    modal.setAttribute('data-kso-act', 'backdrop');
    root.appendChild(modal);
    document.body.appendChild(root);

    st.mounted = true;
    st.lang = detectLang();
    st.db = loadDB();
    if (!st.db) { st.db = buildSeed(st.app); save(); }
    root.addEventListener('click', onClick, false);
    root.addEventListener('change', onChange, false);
    root.addEventListener('input', onInput, false);
    document.addEventListener('keydown', function (e) {
      if (!st.open) return;
      if (e.key === 'Escape' || e.key === 'Esc') {
        if (st.ui.sub) { st.ui.sub = null; st.ui.confirmBack = null; st.ui.recv = null; render(); }
        else close();
      }
    });
    try {
      var mo = new MutationObserver(function () {
        var l = detectLang();
        if (l !== st.lang) { st.lang = l; render(); }
      });
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    } catch (e) {}
    window.addEventListener('storage', function (e) {
      if (e && e.key === dbKey() && !st.open) { st.db = loadDB() || st.db; }
    });
    render();
  }

  window.KKULTEM_STOCK = {
    __ready: true,
    init: function (o) {
      if (o && o.app) st.app = String(o.app);
      APP = st.app;
      mount();
      return window.KKULTEM_STOCK;
    },
    open: open,
    close: close,
    reload: reload,
    get app() { return st.app; }
  };

  if (APP) {
    /* 회원 전용 게이트(studio-gate.js)가 있는 앱은 게이트가 열린 뒤에만 마운트한다 (비로그인 시 localStorage 초기화·UI 노출 0) */
    var ksoStart = function () {
      if (window.KK_STUDIO_GATE) { window.KK_STUDIO_GATE.whenOpen(mount); return; }
      mount();
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ksoStart);
    else ksoStart();
  }
})();
