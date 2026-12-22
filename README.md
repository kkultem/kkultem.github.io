# 🛍️ 오늘의 꿀템 PICK

직접 비교해 고른 가성비·생활 꿀템을 모아 보여 주는 **독립 정적 웹페이지**입니다.
(매쓰온 학원 사이트 `mathon-web`과는 완전히 분리된 개인 제휴 마케팅용 페이지입니다.)

- `index.html` — 모바일·PC 겸용 페이지 (외부 라이브러리·CDN 없이 단일 파일로 동작)
- `items.json` — 상품 데이터. **이 파일의 `items` 배열에 항목을 추가하면 새로고침 즉시 화면에 떠요.**
- `salary-calc/index.html` — 💰 2026 연봉·월급 실수령액 계산기 (2026년 4대보험 요율 + 국세청 근로소득 간이세액표 내장)
- `mvno-calc/index.html` — 📱 알뜰폰 진짜 총액 계산기 (1년·2년 총액 비교)
- `travel-calc/index.html` — ✈️ 해외여행 예산 계산기 (인기 여행지 21곳 프리셋)
- `about.html` · `privacy.html` — 사이트 소개, 개인정보처리방침(쿠키·광고·제휴 고지)
- `sitemap.xml` · `robots.txt` — 검색·광고 크롤러용 안내 파일 (GitHub Pages 기준 URL)

## 무료 계산기 도구

세 계산기 모두 외부 라이브러리 없이 단일 HTML 파일로 동작하며, 입력값은 브라우저 밖으로 전송되지 않습니다.

| 도구 | 경로 | 기준 |
|---|---|---|
| 💰 2026 연봉·월급 실수령액 계산기 | `salary-calc/` | 국민연금 4.75%(상한 659만원) · 건강보험 3.595% · 장기요양 13.14% · 고용보험 0.9% · 국세청 2026.2.27 개정 간이세액표 |
| 📱 알뜰폰 진짜 총액 계산기 | `mvno-calc/` | 요금제·유심비·할인 기간을 반영한 1년/2년 총액 |
| ✈️ 해외여행 예산 계산기 | `travel-calc/` | 여행지 21곳 프리셋 + 항공·숙소·식비·투어·비상금 |

## 로컬에서 보기

`items.json`을 `fetch`로 읽어 오기 때문에 `index.html`을 파일로 직접 여는 대신 간단한 HTTP 서버로 열어 주세요.

```bash
cd kkultem-picks
python3 -m http.server 8080
# 브라우저에서 http://localhost:8080
```

## 상품 추가·수정 방법 (`items.json`)

```json
{
  "id": "maxim-mocagold-210t",
  "name": "맥심 모카골드 마일드 커피믹스 210T (12g×210스틱)",
  "category": "커피·간식",
  "badge": "역대급 단가",
  "badgeTone": "coral",
  "price": 27930,
  "originalPrice": 36750,
  "priceNote": "20% 쿠폰(~12/22) + 스마일페이 5% 카드할인(~12/31) 반영가",
  "highlights": ["개당 133원 — 250T 이하 전체 구간 최저 단가", "무료배송(CJ택배)"],
  "seller": "G마켓 W쇼핑TV홈쇼핑 · 옥션 W쇼핑",
  "thumb": "coffee",
  "image": "",
  "link": "",
  "linkNote": "제휴 링크 발급 후 연결 예정",
  "checkedAt": "2026-12-22",
  "keywords": ["커피", "커피믹스", "맥심"]
}
```

| 필드 | 필수 | 설명 |
|---|---|---|
| `id` | ✓ | 고유 id (영문·숫자·하이픈) |
| `name` | ✓ | 상품명 |
| `category` | ✓ | `categories`에 있는 값 중 하나 (`커피·간식`, `생필품`, `사무·문구`, `가전·IT`) |
| `badge` | | 썸네일 왼쪽 위 뱃지 문구 (빈 값이면 숨김). 예: `역대급 단가`, `재구매 1위` |
| `badgeTone` | | `coral` · `blue` · `green` · `amber` · `dark` (기본 `blue`) |
| `price` | ✓ | 최종 표시 가격(원, 숫자만). 예: `27930` → `27,930원`. 가격이 정해지지 않은 링크(예: 쿠팡 실시간 검색 제휴 링크)는 비우고 `priceText`를 씁니다 |
| `priceText` | | `price`가 없을 때 가격 자리에 대신 표시할 문구 (예: `실시간 최저가 확인`) |
| `originalPrice` | | 취소선으로 보여 줄 정가(원). `price`보다 클 때만 표시 |
| `priceNote` | | 가격 아래 작은 안내 (쿠폰·카드 조건, 배송비 포함 여부 등) |
| `highlights` | ✓ | 핵심 비교 포인트 **1~2줄**. 첫 줄이 굵게 강조돼요 (예: `개당 133원`) |
| `seller` | | 판매처 표시 |
| `thumb` | | 이미지가 없을 때 쓸 기본 일러스트: `coffee` · `paper` · `ink` · `box` |
| `image` | | 상품 이미지 URL. 비워 두면 위 SVG 일러스트가 나와요 |
| `link` | | **제휴 링크 URL**. 비어 있거나 `#` 이면 "제휴 링크 발급 후 연결 예정" 상태가 돼요 |
| `linkNote` | | 버튼 아래 작은 안내 문구 |
| `ctaLabel` | | 버튼 문구 (기본 `상품 보러가기`) |
| `checkedAt` | | 가격을 확인한 날짜 (`YYYY-MM-DD`) → 카드에 `12.22 확인`으로 표시 |
| `keywords` | | 검색에 추가로 잡히게 할 키워드 (선택) |

- 표시 순서는 `items` 배열 순서 그대로입니다.
- 카테고리 필터 칩과 개수는 `categories`와 `items`를 보고 자동으로 만들어집니다.
- `updatedAt`은 헤더 오른쪽 `YYYY.MM.DD 업데이트` 칩에 표시됩니다.
- 상품이 없는 카테고리는 "준비 중" 안내 화면이 나옵니다.

### 제휴 링크로 교체하기

1. 쿠팡파트너스(또는 알리 어필리에이트 등)에서 상품 링크를 발급받습니다.
2. `items.json`의 해당 상품 `link`에 그 URL을 넣고, `linkNote`를 지우거나 `"쿠팡 파트너스 제휴 링크"`처럼 바꿉니다.
3. `link`가 `http(s)://…` 형식이면 자동으로 새 탭으로 열리고 `rel="sponsored nofollow noopener noreferrer"`가 붙습니다.
   빈 값·`#`이면 버튼을 눌렀을 때 "아직 제휴 링크가 연결되지 않았어요" 토스트만 뜹니다.

> ⚠️ 공정거래위원회 규정에 따라 **상단·하단 제휴 안내 문구는 삭제하지 마세요.**
> `index.html`의 `#disclosureText`와 `#footerDisclosure`에 들어 있습니다.

## 배포

빌드 과정이 없는 정적 사이트라 `kkultem-picks/` 폴더를 그대로 올리면 됩니다.

- **Vercel**: 새 프로젝트로 이 폴더(또는 저장소)를 Import → Framework Preset `Other`, Root Directory `kkultem-picks`(저장소 루트가 이 폴더면 그대로 두면 됨) → Deploy.
- **GitHub Pages**: 저장소에 올린 뒤 Settings → Pages → Branch `main` / root.
  `items.json`까지 함께 올라가야 목록이 뜹니다.

## 확인 기준 데이터 출처

초기 6개 상품은 2026-12-16 / 2026-12-22 옥션·G마켓·다나와에서 직접 조사한 가격입니다.
가격·쿠폰·카드 할인은 수시로 바뀌므로, 화면에 올리기 전 `checkedAt`과 금액을 다시 확인해 주세요.
