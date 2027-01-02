/* ============================================================
   만능실장 — 입력·수정·삭제 인앱 확인 가드 (confirm-guard.js)
   · 앱 화면의 저장/추가/적용/삭제 버튼([data-act])을 캡처 단계에서 먼저 받아
     [취소] / [확인] 인앱 확인 모달을 띄운다. (웹뷰·PWA 100% 동작)
   · [확인]을 누르면 원래 버튼을 그대로 한 번 더 click() 하므로
     앱의 저장/삭제 로직·데이터는 한 줄도 건드리지 않는다. (비침습)
   · 이미 window.confirm() 이 붙어 있는 앱 액션은 건드리지 않는다.
   · 수량 스테퍼(−/＋)·탭 전환·검색·필터·상태 변경은 대상이 아니다.
   · 재고·발주 공통 모듈(stock-order.js, data-kso-act)과는 속성이 달라 겹치지 않는다.
   ============================================================ */
(function () {
  'use strict';
  if (window.__kcgInstalled) return;
  window.__kcgInstalled = true;

  var SLUG = '';
  try {
    var mm = String(location.pathname || '').match(/\/apps\/([a-z0-9_-]+)(?:\/|\.html?|$)/i);
    if (mm) SLUG = mm[1].toLowerCase();
  } catch (e) {}
  if (!SLUG) return;

  var CFG = {
    agency: { save: ['pj-save', 'rev-save', 'crew-save', 'lic-save', 'ret-save', 'settle-save', 'settings-save', 'settle-pull'], del: ['set-logo-clear', 'ct-sig-clear'] },
    beauty: { save: ['draft-save', 'refund-save', 'pass-save', 'cust-save', 'cust-memo-save', 'settings-save'], apply: ['pass-use-count', 'pass-use-amount', 'booking-dep', 'booking-pay', 'booking-pay-partial', 'done-confirm', 'naver-register', 'sign-save', 'naver-url-save'], del: ['booking-photo-del', 'settings-logo-del'] },
    bike: { save: ['job-save', 'job-save-print', 'part-save', 'dep-save', 'settings-save', 'appr-add'], del: ['appr-del', 'set-logo-clear'] },
    cafe: { save: ['pickup-save', 'cust-save', 'pp-save', 'item-save', 'waste-save', 'calc-save', 'sup-save', 'close-save', 'settings-save'], apply: ['stamp-coupon', 'count-apply', 'bundle-confirm', 'order-receive', 'pp-submit-charge', 'pp-submit-use'], del: ['pk-noshow', 'pk-cancel', 'pk-del', 'cust-del', 'pp-del', 'item-del', 'waste-del', 'calc-del', 'close-del', 'sup-del'], wipe: ['draft-reset', 'sample-load', 'reset-all'] },
    carcare: { save: ['job-save', 'job-warranty-issue', 'vehicle-save', 'pass-save', 'pass-charge-save', 'cc-refund-save', 'pay-save', 'dayclose-save', 'settings-save', 'sig-save'], add: ['paste-save'], apply: ['pass-use-save', 'job-done'], del: ['job-del', 'job-noshow', 'job-cancel', 'pass-del', 'photo-del', 'outbox-del', 'settings-logo-del'], wipe: ['sample-load', 'reset-all'] },
    dojo: { save: ['student-save', 'exam-save', 'exam-pass', 'exam-fail', 'belt-quick', 'pay-save', 'refund-save', 'vehicle-save', 'settings-save'], del: ['settings-logo-del'] },
    field: { save: ['draft-save', 'approval-save', 'extra-save', 'refund-save', 'contract-save', 'cust-save', 'cust-save-new', 'machine-save', 'machine-save-new', 'settings-save'], del: ['job-photo-del', 'settings-logo-del'] },
    fitness: { save: ['member-save', 'pass-save', 'hold-save', 'transfer-save', 'upgrade-save', 'passuse-save', 'session-save', 'inbody-save', 'locker-save', 'locker-return', 'trainer-save', 'settings-save', 'refund-apply'], del: ['settings-logo-del'], wipe: ['sample-load'] },
    flower: { save: ['ord-save', 'ref-save', 'cust-save', 'cost-save', 'settings-save'], add: ['loss-add'], del: ['loss-del'] },
    hair: { save: ['appt-save', 'designer-save', 'cust-save', 'chart-save', 'chart-save-consent', 'chart-save-receipt', 'pass-save', 'passuse-save', 'passtopup-save', 'settle-save', 'settings-save'], wipe: ['sample-load'] },
    laundry: { save: ['intake-save', 'refund-save', 'order-save', 'order-update', 'cust-save', 'cust-memo-save', 'pass-save', 'passtopup-save', 'passuse-save', 'collect-save', 'delivery-save', 'partial-save', 'settings-save', 'pin-save'], del: ['order-del', 'cust-del', 'pass-del', 'delivery-del', 'outbox-del', 'settings-logo-del'], wipe: ['sample-load', 'reset-all'] },
    optical: { save: ['op-job-save', 'op-cust-save', 'exam-save', 'contact-save', 'as-save', 'op-close-save', 'settings-save'], apply: ['op-pay-save', 'contact-rebuy', 'adapt-done', 'as-done', 'job-revert', 'job-as'], del: ['op-job-del', 'op-job-cancel', 'op-cust-del', 'exam-del', 'contact-del', 'as-del', 'op-close-del', 'outbox-del', 'om-pay-del', 'settings-logo-del'], wipe: ['sample-load', 'optical-reset-all'] },
    pet: { save: ['pet-save', 'booking-save', 'complete-save', 'pass-save', 'passdeduct-save', 'consent-save', 'pay-save', 'log-save', 'settings-save', 'paste-save', 'passrefund-save'], del: ['pet-del', 'booking-del', 'consent-del', 'pass-del', 'settings-logo-del'] },
    photo: { save: ['ord-save', 'ref-save', 'settings-save'] },
    property: { save: ['unit-save', 'unit-save-contract', 'partial-save', 'util-save', 'ticket-save', 'settings-save'], apply: ['alloc-apply'], del: ['chk-photo-del', 'set-logo-clear'] },
    rental: { save: ['booking-save', 'booking-save-print', 'dep-save', 'gear-save', 'maint-save', 'settings-save'], apply: ['cancel-apply'], del: ['set-logo-clear'] },
    repair: { save: ['ticket-save', 'ticket-save-print', 'quote-save', 'part-save', 'rma-save', 'settle-save', 'settings-save'], add: ['appr-add', 'q-part-add', 'q-part-from-inv'], del: ['q-part-del', 'passcode-clear'], wipe: ['sample-load'] },
    restorder: { save: ['event-save', 'item-save', 'waste-save', 'recv-save', 'sup-save', 'settings-save'], apply: ['count-apply', 'pos-apply'], del: ['pos-clear', 'set-logo-clear'], wipe: ['draft-reset'] },
    seller: { save: ['order-save', 'sku-save', 'settle-save', 'settings-save', 'settle-pull'], del: ['cs-photo-del', 'set-logo-clear'] },
    space: { save: ['om-save', 'pay-save', 'rf-record', 'team-save', 'dep-save', 'settings-save'], add: ['paste-save'], apply: ['dep-pay', 'dep-refund-full', 'clean-done', 'ord-noshow', 'ord-cancel'], del: ['om-del', 'rf-del', 'team-del', 'outbox-del', 'photo-del', 'om-pay-del', 'clean-photo-del', 'sroom-del'], wipe: ['sample-load', 'space-reset-all'] },
    stay: { save: ['om-save', 'pay-save', 'rf-save', 'settings-save', 'guest-save'], add: ['paste-save'], apply: ['clean-done'], del: ['om-del', 'ord-del', 'ord-noshow', 'ord-cancel', 'rf-del', 'guest-del', 'outbox-del', 'photo-del', 'om-pay-del', 'clean-photo-del', 'settings-logo-del', 'room-del'], wipe: ['sample-load', 'reset-all'] },
    tutor: { save: ['student-save', 'journal-save', 'consult-save', 'invoice-save', 'pay-save', 'ref-save', 'settings-save'], apply: ['inv-generate', 'consult-enroll'], del: ['student-del', 'consult-del', 'pay-del'], wipe: ['sample-load'] },
    workshop: { save: ['booking-save', 'booking-save-print', 'pass-save', 'class-save', 'stock-save', 'settle-save', 'settings-save'], apply: ['refund-apply', 'cancel-apply'], del: ['set-logo-clear'] }
  };

  var conf = CFG[SLUG];
  if (!conf) return;

  var KIND = {};
  ['save', 'add', 'apply', 'del', 'wipe'].forEach(function (k) {
    (conf[k] || []).forEach(function (a) { KIND[a] = k; });
  });

  /* 기본 문구 — 앱의 L(ko,en)을 그대로 써서 앱 언어(KO/EN)를 따라간다 */
  var BASE = {
    save:  { t: ['저장 확인', 'Confirm save'],    m: ['저장할까요?', 'Save this?'], danger: false },
    add:   { t: ['추가 확인', 'Confirm add'],     m: ['추가할까요?', 'Add this?'], danger: false },
    apply: { t: ['적용 확인', 'Confirm apply'],   m: ['적용할까요?', 'Apply this?'], danger: false },
    del:   { t: ['삭제 확인', 'Confirm delete'],  m: ['삭제할까요? 되돌릴 수 없어요.', 'Delete this? This cannot be undone.'], danger: true },
    wipe:  { t: ['초기화 확인', 'Confirm reset'], m: ['지금 데이터가 모두 사라져요. 되돌릴 수 없어요.', 'This replaces all current data. You cannot undo it.'], danger: true }
  };

  /* 액션별 맞춤 문구 (없으면 기본 문구) */
  var CUSTOM = {
    'settle-pull': { t: ['불러오기 확인', 'Confirm import'], m: ['이번 달 매출을 정산에 불러올까요? 기존 정산 행은 덮어써요.', "Pull this month's sales into the settlement? Existing rows will be updated."] },
    'alloc-apply': { m: ['계산한 공과금을 이 달 청구에 반영할까요?', "Apply the calculated utilities to this month's charges?"] },
    'count-apply': { m: ['실사 수량을 재고에 반영할까요?', 'Apply the counted quantities to stock?'] },
    'pos-apply': { m: ['POS 매출을 재고에 반영할까요?', 'Apply the POS sales to stock?'] },
    'pos-clear': { t: ['삭제 확인', 'Confirm delete'], m: ['올린 POS 자료를 지울까요?', 'Clear the uploaded POS data?'] },
    'rf-record': { t: ['환불 기록 저장', 'Save refund record'], m: ['계산한 환불액을 기록으로 저장할까요?', 'Save this refund calculation as a record?'] },
    'team-save': { t: ['팀 저장 확인', 'Save team'], m: ['이 단골 팀을 저장할까요?', 'Save this regular team?'] },
    'team-del': { t: ['팀 삭제 확인', 'Delete team'], m: ['이 단골 팀을 삭제할까요? (예약 기록은 남아요)', 'Delete this team? (bookings stay)'] },
    'dep-pay': { t: ['보증금 입금 확인', 'Confirm deposit'], m: ['보증금 입금을 확인하고 예치 중으로 바꿀까요?', 'Confirm the deposit is received and mark it held?'] },
    'dep-save': { t: ['공제 후 반환 확인', 'Confirm deduction'], m: ['보증금 일부를 공제하고 반환 완료로 기록할까요?', 'Record the deduction and mark the deposit returned?'] },
    'sroom-del': { t: ['공간 삭제 확인', 'Delete room'], m: ['이 공간을 삭제할까요? 예약이 있는 공간은 지울 수 없어요.', 'Delete this room? Rooms with bookings cannot be deleted.'] },
    'space-reset-all': { t: ['초기화 확인', 'Confirm reset'], m: ['모든 기록을 지우고 빈 공간으로 시작할까요? 되돌릴 수 없어요.', 'Erase everything and start with an empty venue? This cannot be undone.'] },
    'draft-reset': { t: ['되돌리기 확인', 'Confirm reset'], m: ['수정한 수량을 모두 되돌릴까요?', 'Reset all edited quantities?'] },
    'refund-apply': { m: ['환불을 적용할까요? 되돌릴 수 없어요.', 'Apply this refund? This cannot be undone.'] },
    'cancel-apply': { m: ['취소를 적용할까요? 되돌릴 수 없어요.', 'Apply this cancellation? This cannot be undone.'] },
    'deposit-return': { m: ['보증금 반환을 기록할까요?', 'Record the deposit return?'] },
    'deposit-return-full': { m: ['보증금 전액 반환을 기록할까요?', 'Record the full deposit return?'] },
    'dep-return': { m: ['보증금 반환을 기록할까요?', 'Record the deposit return?'] },
    'inv-generate': { t: ['생성 확인', 'Confirm generate'], m: ['이 달 청구서를 일괄 생성할까요?', "Generate this month's invoices?"] },
    'consult-enroll': { t: ['등록 확인', 'Confirm enroll'], m: ['이 상담을 수강생으로 등록할까요?', 'Enroll this enquiry as a student?'] },
    'ct-sig-clear': { t: ['지우기 확인', 'Confirm clear'], m: ['서명을 지울까요? 되돌릴 수 없어요.', 'Clear the signature? This cannot be undone.'] },
    'rx-sig-clear': { t: ['지우기 확인', 'Confirm clear'], m: ['픽업 서명을 지울까요? 되돌릴 수 없어요.', 'Clear the pickup signature? This cannot be undone.'] },
    'passcode-clear': { t: ['지우기 확인', 'Confirm clear'], m: ['비밀번호를 지울까요? 되돌릴 수 없어요.', 'Clear the passcode? This cannot be undone.'] },
    'sample-load': { t: ['샘플 데이터', 'Reload sample data'], m: ['샘플 데이터로 다시 채울까요? 지금 데이터는 사라져요.', 'Reload sample data? Current data will be replaced.'] },
    'done-confirm': { t: ['완료 확인', 'Confirm done'], m: ['시술 완료로 처리하고 회원권을 차감할까요?', 'Mark as done and deduct the pass?'] },
    'naver-register': { t: ['예약 등록 확인', 'Confirm booking'], m: ['네이버 예약을 달력에 등록할까요?', 'Add this Naver booking to the calendar?'] },
    'sign-save': { t: ['서명 저장 확인', 'Save signature'], m: ['동의서 서명을 차트에 저장할까요?', 'Save the consent signature to the chart?'] },
    'naver-url-save': { t: ['저장 확인', 'Confirm save'], m: ['네이버 예약 주소를 저장할까요?', 'Save this Naver booking link?'] },
    'pass-use-count': { t: ['차감 확인', 'Confirm deduction'], m: ['회원권을 1회 차감할까요?', 'Deduct 1 use from this pass?'] },
    'pass-use-amount': { t: ['차감 확인', 'Confirm deduction'], m: ['입력한 금액을 회원권에서 차감할까요?', 'Deduct this amount from the pass?'] },
    'exam-pass': { t: ['합격 처리 확인', 'Confirm pass'], m: ['합격으로 처리하고 띠를 승급할까요? 이력이 남아요.', 'Mark as passed and promote the belt? History is recorded.'] },
    'belt-quick': { t: ['승급 확인', 'Confirm promotion'], m: ['이 수련생을 다음 띠로 승급할까요? 오늘 날짜로 이력이 남아요.', 'Promote this student to the next belt? History is recorded with today\'s date.'] },
    'refund-save': { t: ['환불 기록 저장', 'Save refund record'], m: ['환불 기록을 저장할까요? 수련생은 퇴관 처리돼요.', 'Save the refund record? The student is marked as ended.'] },
    'exam-fail': { t: ['불합격 처리 확인', 'Confirm not passed'], m: ['불합격으로 기록할까요? 띠는 그대로예요.', 'Mark as not passed? The belt stays the same.'] },
    'complete-save': { t: ['완료 확인', 'Confirm done'], m: ['완료 처리하고 수납을 기록할까요? 정액권이면 차감돼요.', 'Mark as done and record the payment? A pass will be deducted.'] },
    'passdeduct-save': { t: ['정액권 저장', 'Save pass change'], m: ['정액권을 저장할까요?', 'Save this change to the pass?'] },
    'consent-save': { t: ['동의서 저장', 'Save consent'], m: ['보호자 서명과 함께 동의서를 저장할까요?', 'Save the consent form with the signature?'] },
    'paste-save': { t: ['예약 일괄 등록', 'Book all'], m: ['읽은 예약을 전부 등록할까요?', 'Book every recognised row?'] },
    'om-save': { t: ['예약 저장 확인', 'Save booking'], m: ['이 내용으로 예약을 저장할까요? 중복 예약은 저장되지 않아요.', 'Save this booking? Overlapping bookings are blocked.'] },
    'pay-save': { t: ['입금 저장 확인', 'Save payment'], m: ['입금을 기록할까요?', 'Record this payment?'] },
    'rf-save': { t: ['환불 저장 확인', 'Save refund'], m: ['환불을 저장하고 예약을 취소 처리할까요? 되돌릴 수 없어요.', 'Save this refund and cancel the booking? This cannot be undone.'] },
    'clean-done': { t: ['청소 완료 확인', 'Mark cleaned'], m: ['체크리스트를 모두 확인하고 청소 완료로 바꿀까요?', 'Mark this room as cleaned?'] },
    'ord-noshow': { t: ['노쇼 처리 확인', 'Mark no-show'], m: ['이 예약을 노쇼로 처리할까요?', 'Mark this booking as a no-show?'] },
    'ord-cancel': { t: ['예약 취소 확인', 'Cancel booking'], m: ['이 예약을 취소 처리할까요? 환불 계산은 [취소·환불]에서 하세요.', 'Cancel this booking? Use [Refunds] to calculate the refund.'] },
    'ord-del': { t: ['예약 삭제 확인', 'Delete booking'], m: ['이 예약을 삭제할까요? 결제·사진 기록도 함께 사라져요.', 'Delete this booking? Payments and photos go too.'] },
    'guest-del': { t: ['손님 삭제 확인', 'Remove guest'], m: ['이 손님을 삭제할까요? 예약 기록은 남아요.', 'Remove this guest? Bookings stay.'] },
    'rf-del': { t: ['환불 기록 삭제 확인', 'Delete refund record'], m: ['이 환불 기록을 삭제할까요? 되돌릴 수 없어요.', 'Delete this refund record? This cannot be undone.'] },
    'room-del': { t: ['객실 삭제 확인', 'Delete room'], m: ['이 객실을 삭제할까요? 예약이 있는 객실은 지울 수 없어요.', 'Delete this room? Rooms with bookings cannot be deleted.'] },
    'passrefund-save': { t: ['환불 저장', 'Save refund'], m: ['환불 기록을 저장하고 이 정액권을 환불 처리할까요?', 'Save the refund and mark this pass refunded?'] },
    'booking-del': { t: ['예약 삭제', 'Delete booking'], m: ['이 예약을 삭제할까요? 연결된 수납 기록도 함께 지워져요.', 'Delete this booking? Its payment record goes too.'] },
    'pet-del': { t: ['반려견 삭제', 'Delete pet'], m: ['이 반려견 프로필을 삭제할까요? 예약·정액권 기록은 남아요.', 'Delete this pet profile? Bookings and passes stay.'] },
    'consent-del': { t: ['동의서 삭제', 'Delete consent'], m: ['이 동의서를 삭제할까요? 되돌릴 수 없어요.', 'Delete this consent form? This cannot be undone.'] },
    'pass-del': { t: ['정액권 삭제', 'Delete pass'], m: ['이 정액권을 삭제할까요? 잔액 이력도 사라져요.', 'Delete this pass? Its history goes too.'] },
    'order-save': { t: ['접수 저장', 'Save intake'], m: ['이 내용으로 접수를 저장할까요?', 'Save this intake?'] },
    'order-update': { t: ['수정 저장', 'Save changes'], m: ['수정한 내용으로 저장할까요?', 'Save these changes?'] },
    'passtopup-save': { t: ['충전 확인', 'Confirm top-up'], m: ['입력한 금액을 정액권에 충전할까요?', 'Top up the pass by this amount?'] },
    'passuse-save': { t: ['차감 확인', 'Confirm deduction'], m: ['입력한 금액을 정액권에서 차감할까요?', 'Deduct this amount from the pass?'] },
    'collect-save': { t: ['수납 확인', 'Confirm payment'], m: ['수납을 저장할까요?', 'Save this payment?'] },
    'delivery-save': { t: ['저장 확인', 'Confirm save'], m: ['수거·배달 일정을 저장할까요?', 'Save this pickup/delivery?'] },
    'partial-save': { t: ['부분 수령 확인', 'Confirm part pickup'], m: ['이번에 찾아가는 수량으로 부분 수령 처리할까요?', 'Record this part pickup?'] },
    'delivery-del': { t: ['삭제 확인', 'Confirm delete'], m: ['이 수거·배달 일정을 삭제할까요?', 'Delete this pickup/delivery?'] },
    'order-del': { t: ['접수 삭제', 'Delete order'], m: ['이 접수와 수납 기록을 삭제할까요? 되돌릴 수 없어요.', 'Delete this order and its payments? This cannot be undone.'] },
    'pickup-save': { t: ['저장 확인', 'Confirm save'], m: ['이 픽업·단체 주문을 저장할까요?', 'Save this pickup / group order?'] },
    'cust-save': { t: ['저장 확인', 'Confirm save'], m: ['이 단골 정보를 저장할까요?', 'Save this regular?'] },
    'pp-save': { t: ['저장 확인', 'Confirm save'], m: ['이 선불권을 저장할까요?', 'Save this prepaid voucher?'] },
    'item-save': { t: ['저장 확인', 'Confirm save'], m: ['이 재료를 저장할까요?', 'Save this ingredient?'] },
    'waste-save': { t: ['폐기 기록 확인', 'Confirm waste'], m: ['폐기 기록을 저장할까요? 재고가 차감되고 이번 달 로스로 잡혀요.', 'Log this waste? Stock is reduced and counted as loss this month.'] },
    'calc-save': { t: ['저장 확인', 'Confirm save'], m: ['이 메뉴 원가를 저장할까요?', 'Save this menu cost?'] },
    'sup-save': { t: ['저장 확인', 'Confirm save'], m: ['이 거래처를 저장할까요?', 'Save this supplier?'] },
    'close-save': { t: ['마감 저장 확인', 'Confirm daily close'], m: ['이 일마감을 저장할까요?', 'Save this daily close?'] },
    'pp-submit-charge': { t: ['충전 확인', 'Confirm top-up'], m: ['입력한 금액을 선불권에 충전할까요?', 'Top up the prepaid voucher by this amount?'] },
    'pp-submit-use': { t: ['사용 확인', 'Confirm use'], m: ['입력한 금액을 선불권에서 차감할까요?', 'Deduct this amount from the prepaid voucher?'] },
    'stamp-coupon': { t: ['쿠폰 사용 확인', 'Confirm coupon use'], m: ['무료음료 쿠폰 1장을 사용할까요?', 'Use 1 free drink coupon?'] },
    'count-apply': { m: ['실사 수량을 재고에 반영할까요? 빈칸은 그대로 남아요.', 'Apply the counted quantities to stock? Blanks stay unchanged.'] },
    'bundle-confirm': { t: ['발주 완료 확인', 'Confirm order'], m: ['이 거래처로 발주 완료 처리할까요? 발주 기록에 남고 발주서에서 빠져요.', 'Mark this order as placed? It is recorded and cleared from the order list.'] },
    'order-receive': { t: ['입고 처리 확인', 'Confirm receiving'], m: ['입고 처리할까요? 발주 수량만큼 재고가 늘어나요.', 'Mark as received? Ordered quantities are added to stock.'] },
    'pk-noshow': { t: ['노쇼 처리 확인', 'Confirm no-show'], m: ['이 주문을 노쇼로 처리할까요?', 'Mark this order as a no-show?'] },
    'pk-cancel': { t: ['주문 취소 확인', 'Cancel order'], m: ['이 주문을 취소할까요?', 'Cancel this order?'] },
    'pk-del': { t: ['주문 삭제 확인', 'Delete order'], m: ['이 주문을 삭제할까요? 되돌릴 수 없어요.', 'Delete this order? This cannot be undone.'] },
    'cust-del': { t: ['단골 삭제 확인', 'Remove regular'], m: ['이 단골을 삭제할까요? 스탬프 이력은 남아요.', 'Remove this regular? Stamp history stays.'] },
    'pp-del': { t: ['선불권 삭제 확인', 'Delete prepaid'], m: ['이 선불권을 삭제할까요? 잔액과 이력도 사라져요.', 'Delete this prepaid voucher? Balance and history go too.'] },
    'item-del': { t: ['재료 삭제 확인', 'Delete ingredient'], m: ['이 재료를 삭제할까요?', 'Delete this ingredient?'] },
    'waste-del': { t: ['삭제 확인', 'Confirm delete'], m: ['이 폐기 기록을 삭제할까요? (재고는 되돌리지 않아요)', 'Delete this waste record? (stock is not restored)'] },
    'calc-del': { t: ['삭제 확인', 'Confirm delete'], m: ['이 메뉴 원가를 삭제할까요?', 'Delete this menu cost?'] },
    'close-del': { t: ['삭제 확인', 'Confirm delete'], m: ['이 일마감 기록을 삭제할까요?', 'Delete this daily close?'] },
    'sup-del': { t: ['거래처 삭제 확인', 'Delete supplier'], m: ['이 거래처를 삭제할까요? 품목은 거래처 미지정으로 남아요.', 'Delete this supplier? Its items stay with no supplier.'] },
    'draft-reset': { t: ['되돌리기 확인', 'Confirm reset'], m: ['수정한 발주 수량을 모두 되돌릴까요?', 'Reset all edited order quantities?'] },
    'reset-all': { t: ['초기화 확인', 'Confirm reset'], m: ['모든 기록을 지우고 빈 가게로 시작할까요? 되돌릴 수 없어요.', 'Erase everything and start with an empty shop? This cannot be undone.'] },
    'job-save': { t: ['접수 저장 확인', 'Save job'], m: ['이 접수·견적·흠집·사진·결제 내용을 저장할까요?', 'Save this job, quote, damage check, photos and payment?'] },
    'job-warranty-issue': { t: ['보증서 발급 확인', 'Issue warranty'], m: ['접수를 저장하고 시공 보증서를 발급·인쇄할까요?', 'Save the job and issue & print the warranty?'] },
    'vehicle-save': { t: ['차량 저장 확인', 'Save vehicle'], m: ['차량·고객 정보를 저장할까요?', 'Save this vehicle and customer?'] },
    'pass-charge-save': { t: ['충전 확인', 'Confirm charge'], m: ['입력한 금액(횟수)을 정액권에 충전할까요?', 'Charge this pass by the amount entered?'] },
    'pass-use-save': { t: ['차감 확인', 'Confirm deduction'], m: ['정액권을 차감할까요? 잔액·횟수가 부족하면 차감되지 않아요.', 'Deduct from this pass? It is blocked if the balance is short.'] },
    'job-done': { t: ['출고 완료 확인', 'Confirm pickup'], m: ['출고 완료로 처리할까요? 정액권 결제면 자동 차감되고, 받지 못한 금액은 미수금으로 정산에 남아요.', 'Mark as picked up? Pass payment is auto-deducted; any unpaid amount stays in Settlement.'] },
    'cc-refund-save': { t: ['환불 저장 확인', 'Confirm refund'], m: ['환불을 기록하고 이 정액권을 환불 처리할까요? 되돌릴 수 없어요.', 'Record the refund and close this pass? This cannot be undone.'] },
    'pay-save': { t: ['수납 저장 확인', 'Confirm payment'], m: ['입력한 금액을 수납으로 기록할까요?', 'Record this payment?'] },
    'dayclose-save': { t: ['일마감 저장 확인', 'Confirm daily close'], m: ['오늘 일마감을 저장할까요?', 'Save today’s daily close?'] },
    'sig-save': { t: ['서명 저장 확인', 'Save signature'], m: ['이 서명을 동의서에 저장할까요?', 'Save this signature to the consent form?'] },
    'paste-save': { t: ['예약 일괄 등록', 'Book all'], m: ['읽은 예약을 전부 등록할까요?', 'Book every recognised row?'] },
    'job-del': { t: ['접수 삭제 확인', 'Delete job'], m: ['이 접수와 작업·사진 기록을 삭제할까요? 되돌릴 수 없어요.', 'Delete this job with its work and photos? This cannot be undone.'] },
    'job-noshow': { t: ['노쇼 처리 확인', 'Confirm no-show'], m: ['이 예약을 노쇼로 처리할까요?', 'Mark this booking as a no-show?'] },
    'job-cancel': { t: ['취소 처리 확인', 'Cancel booking'], m: ['이 예약을 취소로 처리할까요?', 'Mark this booking as cancelled?'] },
    'photo-del': { t: ['사진 삭제 확인', 'Delete photo'], m: ['이 사진을 삭제할까요? 되돌릴 수 없어요.', 'Delete this photo? This cannot be undone.'] },
    'outbox-del': { t: ['삭제 확인', 'Confirm delete'], m: ['이 발송 대기 문자를 삭제할까요?', 'Remove this message from the outbox?'] },
    'op-job-save': { t: ['주문 저장 확인', 'Save order'], m: ['이 주문(도수·프레임·렌즈·금액·수납)을 저장할까요? 같은 고객·같은 날짜 검안 차트에도 함께 저장돼요.', 'Save this order (Rx, frame, lens, price, payment)? It is also saved to the exam chart for the same customer and date.'] },
    'op-job-del': { t: ['주문 삭제 확인', 'Delete order'], m: ['이 주문을 삭제할까요? 수납 기록도 함께 사라져요. 되돌릴 수 없어요.', 'Delete this order? Its payment records go too. This cannot be undone.'] },
    'op-job-cancel': { t: ['주문 취소 확인', 'Cancel order'], m: ['이 주문을 취소 처리할까요? 미수금·정산에서 빠지고 검안 차트는 남아요.', 'Mark this order as cancelled? It leaves unpaid/settlement; the exam chart stays.'] },
    'op-cust-save': { t: ['고객 저장 확인', 'Save customer'], m: ['이 고객 정보(이름·전화·생일·가족)를 저장할까요?', 'Save this customer (name, phone, birthday, family)?'] },
    'op-cust-del': { t: ['고객 삭제 확인', 'Delete customer'], m: ['이 고객을 삭제할까요? 콘택트 기록도 함께 사라져요. 되돌릴 수 없어요.', 'Delete this customer? Contact lens records go too. This cannot be undone.'] },
    'exam-save': { t: ['검안 저장 확인', 'Save exam'], m: ['이 검안(OD/OS 도수·메모)을 저장할까요? 이전 검안과의 변화량이 자동으로 비교돼요.', 'Save this exam (OD/OS Rx and notes)? It is compared with the previous exam automatically.'] },
    'exam-del': { t: ['검안 삭제 확인', 'Delete exam'], m: ['이 검안 기록을 삭제할까요? 되돌릴 수 없어요.', 'Delete this exam record? This cannot be undone.'] },
    'contact-save': { t: ['콘택트 저장 확인', 'Save contact lens'], m: ['이 콘택트렌즈(도수·주기)를 저장할까요? 소진 예정일과 재구매 D-day가 자동 계산돼요.', 'Save this contact lens (Rx, cycle)? The next due date and refill D-day are calculated automatically.'] },
    'contact-del': { t: ['콘택트 삭제 확인', 'Delete contact lens'], m: ['이 콘택트렌즈 기록을 삭제할까요? 되돌릴 수 없어요.', 'Delete this contact lens record? This cannot be undone.'] },
    'contact-rebuy': { t: ['재구매 확인', 'Confirm purchase'], m: ['오늘 재구매로 기록하고 소진 예정일을 다시 시작할까요?', 'Log today\'s purchase and restart the refill cycle?'] },
    'adapt-done': { t: ['체크 완료 확인', 'Mark checked'], m: ['누진 적응 체크를 완료로 표시할까요? 목록에서 빠져요.', 'Mark this progressive check as done? It leaves the list.'] },
    'as-save': { t: ['AS 저장 확인', 'Save AS'], m: ['이 AS·피팅 기록을 저장할까요? 보증기간 안이면 무상 AS로 자동 판정돼요.', 'Save this AS record? It is marked free AS automatically when in warranty.'] },
    'as-done': { t: ['AS 완료 확인', 'Mark AS done'], m: ['이 AS를 완료로 처리할까요? [AS 완료 안내] 문자를 보낼 수 있어요.', 'Mark this AS as done? You can then send the [AS done] text.'] },
    'as-del': { t: ['AS 삭제 확인', 'Delete AS'], m: ['이 AS 기록을 삭제할까요? 되돌릴 수 없어요.', 'Delete this AS record? This cannot be undone.'] },
    'job-as': { t: ['AS접수 확인', 'Move to AS'], m: ['이 주문을 AS접수로 옮길까요? AS·보증 탭에서 무상/유상 판정과 기록을 남길 수 있어요.', 'Move this order to AS intake? You can record free/paid AS and details in AS & warranty.'] },
    'job-revert': { t: ['되돌리기 확인', 'Move back'], m: ['이 주문을 이전 단계로 되돌릴까요?', 'Move this order back one step?'] },
    'op-pay-save': { t: ['수납 저장 확인', 'Confirm payment'], m: ['입력한 금액을 수납으로 기록할까요? 잔금과 정산에 바로 반영돼요.', 'Record this payment? Balance and settlement update immediately.'] },
    'op-close-save': { t: ['일마감 저장 확인', 'Confirm daily close'], m: ['이 날짜의 일마감을 저장할까요? 같은 날짜에 저장된 일마감이 있으면 새로 바꿔요.', 'Save the daily close for this date? An existing close for the same date is replaced.'] },
    'op-close-del': { t: ['일마감 삭제 확인', 'Delete daily close'], m: ['저장된 이 일마감을 삭제할까요? 수납 기록은 그대로 남아요.', 'Delete this saved daily close? Payment records stay.'] },
    'om-pay-del': { t: ['수납 삭제 확인', 'Remove payment'], m: ['이 수납 기록을 삭제할까요? 저장을 눌러야 반영돼요.', 'Remove this payment? Press save to apply.'] },
    'optical-reset-all': { t: ['초기화 확인', 'Confirm reset'], m: ['모든 기록을 지우고 빈 안경원으로 시작할까요? 되돌릴 수 없어요.', 'Erase everything and start with an empty shop? This cannot be undone.'] }
  };

  /* 앱 코드는 IIFE 안이라 L()을 밖에서 부를 수 없다 → 앱이 render()마다 갱신하는
     <html lang> 값을 보고 언어를 고른다 (KO/EN 토글 즉시 반영). */
  function isEn() {
    try {
      var dl = String((document.documentElement && document.documentElement.lang) || '').toLowerCase();
      if (dl.indexOf('en') === 0) return true;
      if (dl.indexOf('ko') === 0) return false;
    } catch (e) {}
    try {
      if (localStorage.getItem('kkultem_' + SLUG + '_lang') === 'en') return true;
    } catch (e) {}
    return false;
  }
  function tr(pair) {
    return isEn() ? String(pair[1]) : String(pair[0]);
  }

  function normLabel(el) {
    var s = '';
    try { s = String(el.textContent || '').replace(/\s+/g, ' ').trim(); } catch (e) {}
    /* 「×」 같은 기호 한 글자 버튼은 문구에서 뺀다 */
    if (s.length <= 1) return '';
    if (s.length > 26) s = s.slice(0, 25) + '…';
    return s;
  }

  var STYLE = ''
    + '.kcg-overlay{position:fixed;inset:0;z-index:1900;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:20px 16px calc(20px + env(safe-area-inset-bottom,0px));-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px);font-family:inherit}'
    + '.kcg-card{width:100%;max-width:400px;background:var(--surface,#fff);color:var(--ink,#0f172a);border-radius:20px;padding:20px 18px 16px;box-shadow:0 24px 60px -18px rgba(15,23,42,.55);animation:kcg-pop .16s ease-out;box-sizing:border-box;text-align:left}'
    + '@keyframes kcg-pop{from{opacity:.5;transform:scale(.96)}to{opacity:1;transform:none}}'
    + '.kcg-ico{width:38px;height:38px;border-radius:12px;display:grid;place-items:center;font-size:19px;margin-bottom:10px;background:var(--brand-soft,#eef2ff);color:var(--brand,#4f46e5)}'
    + '.kcg-ico.kcg-danger{background:var(--red-soft,#fef2f2);color:var(--red,#dc2626)}'
    + '.kcg-title{margin:0 0 4px;font-size:16.5px;font-weight:800;letter-spacing:-.02em;line-height:1.3}'
    + '.kcg-text{margin:0;font-size:13.5px;font-weight:600;line-height:1.55;color:var(--ink2,#334155);white-space:pre-line;word-break:keep-all}'
    + '.kcg-quote{display:block;margin-top:9px;font-size:12px;font-weight:700;color:var(--muted,#64748b);background:var(--slate-soft,#f1f5f9);border-radius:9px;padding:6px 9px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
    + '.kcg-acts{display:flex;gap:8px;margin-top:16px}'
    + '.kcg-btn{flex:1;min-width:0;min-height:46px;padding:0 12px;border-radius:12px;border:1.2px solid transparent;font-family:inherit;font-size:14.5px;font-weight:800;cursor:pointer;white-space:nowrap;background:#fff;color:var(--ink2,#334155)}'
    + '.kcg-btn:active{transform:scale(.98)}'
    + '.kcg-btn.kcg-cancel{background:#fff;border-color:#d7dde8;color:var(--ink2,#334155)}'
    + '.kcg-btn.kcg-ok{background:var(--brand,#4f46e5);color:#fff}'
    + '.kcg-btn.kcg-ok.kcg-danger{background:var(--red,#dc2626);color:#fff}'
    + '@media(max-width:360px){.kcg-card{padding:16px 14px 12px}.kcg-btn{font-size:13.5px;min-height:44px}}';

  function ensureStyle() {
    if (document.getElementById('kcgStyle')) return;
    var st = document.createElement('style');
    st.id = 'kcgStyle';
    st.textContent = STYLE;
    (document.head || document.documentElement).appendChild(st);
  }

  var overlay = null, pendingEl = null, bypass = false, lastFocus = null;

  function build(kind, act, el) {
    ensureStyle();
    var base = BASE[kind] || BASE.save;
    var c = CUSTOM[act] || {};
    var danger = base.danger;

    lastFocus = document.activeElement;
    overlay = document.createElement('div');
    overlay.className = 'kcg-overlay';
    overlay.id = 'kcgOverlay';

    var card = document.createElement('div');
    card.className = 'kcg-card';
    card.setAttribute('role', 'alertdialog');
    card.setAttribute('aria-modal', 'true');

    var ico = document.createElement('div');
    ico.className = 'kcg-ico' + (danger ? ' kcg-danger' : '');
    ico.textContent = danger ? '🗑️' : '❓';
    card.appendChild(ico);

    var title = document.createElement('h3');
    title.className = 'kcg-title';
    title.textContent = tr(c.t || base.t);
    card.appendChild(title);

    var text = document.createElement('p');
    text.className = 'kcg-text';
    text.textContent = tr(c.m || base.m);
    card.appendChild(text);

    var label = normLabel(el);
    if (label) {
      var q = document.createElement('span');
      q.className = 'kcg-quote';
      q.textContent = '「' + label + '」';
      card.appendChild(q);
    }

    var acts = document.createElement('div');
    acts.className = 'kcg-acts';

    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'kcg-btn kcg-cancel';
    cancel.id = 'kcgCancel';
    cancel.textContent = tr(['취소', 'Cancel']);
    cancel.addEventListener('click', function () { close(true); });

    var ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'kcg-btn kcg-ok' + (danger ? ' kcg-danger' : '');
    ok.id = 'kcgOk';
    ok.textContent = tr(['확인', 'Confirm']);
    ok.addEventListener('click', function () {
      var target = pendingEl;
      close(false);
      if (!target) return;
      /* 앱이 다시 그려서 버튼이 DOM에서 빠졌으면 실행하지 않는다 */
      if (!document.contains(target)) return;
      bypass = true;
      try { target.click(); } catch (e) {} finally { bypass = false; }
    });

    acts.appendChild(cancel);
    acts.appendChild(ok);
    card.appendChild(acts);

    overlay.appendChild(card);
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close(true);
    });

    document.body.appendChild(overlay);
    try { cancel.focus({ preventScroll: true }); } catch (e) {}
  }

  function close(restoreFocus) {
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
    pendingEl = null;
    if (restoreFocus && lastFocus && lastFocus.focus) {
      try { lastFocus.focus({ preventScroll: true }); } catch (e) {}
    }
    lastFocus = null;
  }

  /* 캡처 단계에서 먼저 받는다 — 앱의 document 클릭 핸들러(버블)는 아직 실행 전 */
  document.addEventListener('click', function (e) {
    if (bypass) return;
    if (overlay) return;
    var t = e.target;
    var el = (t && t.closest) ? t.closest('[data-act]') : null;
    if (!el) return;
    var act = el.getAttribute('data-act');
    var kind = KIND[act];
    if (!kind) return;
    if (el.disabled) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    e.stopPropagation();
    pendingEl = el;
    try { build(kind, act, el); } catch (err) { close(false); }
  }, true);

  /* 확인 모달이 열려 있을 때 ESC는 모달만 닫는다 (앱의 모달 닫기 방지) */
  document.addEventListener('keydown', function (e) {
    if (!overlay) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      e.stopPropagation();
      close(true);
    }
  }, true);

  window.__kcgReady = true;
})();
