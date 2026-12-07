# Cardy Agent 사진 첨부 · 외화 결제 당일 환율 변환 · 수동 거래 등록 설계

**작성일:** 2026-12-07  
**상태:** 승인됨 (`LGTM`)

## 1. 목적 및 배경

Cardy 웹 채팅(**Cardy Agent**)과 백엔드/MCP 계층을 확장해, 앞으로 영수증 사진 기반 지출 기록이나 해외 결제 정리를 자연어로 바로 처리할 수 있는 기반을 마련한다.

1. **Cardy Agent 사진 첨부**: 사용자가 웹 채팅(플로팅 위젯 및 전체화면 `/chat`)에서 영수증 등 이미지를 첨부해 Be My Agent로 전송할 수 있다.
2. **외화 거래 원화(KRW) 자동 변환**: 국내 가계부 지표(월 총지출, 전월 비교, 누적 차트, 도넛 차트, 달력)에 해외 결제가 누락되지 않도록 외화 거래를 원화로 기록한다. 카드사나 요청이 제공한 원화 금액이 있으면 최우선 사용하고, 없을 때만 결제 당일 환율로 환산한다.
3. **수동 거래 등록 (Backend API + MCP 전용)**: 영수증 인식이나 현금·해외 지출 기록을 에이전트가 직접 가계부에 추가할 수 있도록 백엔드 REST API와 MCP 도구를 추가한다. 프론트엔드에는 별도 수동 입력 UI를 추가하지 않으며 에이전트를 통해서만 등록한다.

## 2. 목표, 비목표 및 안티-목표

### 목표
- 웹 채팅(플로팅·전체화면)에서 공식 shadcn AI Elements `Attachment` + `Prompt Input` 패턴으로 이미지 첨부·미리보기·전송·말풍선 표시 및 플로팅↔전체화면 간 첨부 상태 유지.
- `/api/chat`에서 이미지 MIME·크기·매직바이트 검증 후 Be My Agent 공식 JSON `files: [{ filename, mime_type, data_base64 }]` 형식으로 전달.
- CODEF 해외 승인 및 수동 거래 등록 모두에서 `원화 금액 우선 → 미제공 시 결제 당일 환율 변환` 규칙을 일관 적용하고, 원본 외화 금액·환율·기준일·출처를 거래 메타데이터로 보관.
- 기존 DB에 이미 외화로 저장된 거래도 안전하게 소급 원화 변환.
- 거래 상세 패널(`transaction-details.tsx`)에서 원본 외화·환율 정보를 읽기 전용으로 표시.
- 수동 거래 등록(`POST /api/transactions`, MCP `transaction_create`) 및 수동 거래 전용 삭제(`DELETE /api/transactions/{transaction_id}`, MCP `transaction_delete`) 제공.

### 비목표
- 프론트엔드에 수동 거래 등록 폼/버튼/모달을 추가하지 않는다.
- Be My Agent Builder 측 에이전트 배포·영수증 전용 서브에이전트 구성 자체는 본 변경 범위 밖이다(단, Builder의 `채팅 입력` 노드 `파일 첨부` 토글 안내와 지시문 가이드는 문서에 반영).
- 실시간 카드사 수수료율 예측이나 미래 날짜 환율 예측은 다루지 않는다.

### 안티-목표
- 환율 API 일시 장애로 인해 CODEF 카드 동기화 전체가 실패해서는 안 된다.
- 외화 변환으로 인해 기존 거래 재동기화 시 중복 거래가 생기거나 취소/부분취소 매칭이 깨져서는 안 된다.
- 수동 거래용 숨김 카드가 **카드 관리** 화면이나 CODEF 예약 동기화 대상에 노출되어서는 안 된다.
- 프론트엔드 프로덕션 빌드에서 500 kB 초과 JS 청크나 경고가 발생해서는 안 된다.

## 3. 제약 조건

- **프론트엔드 UI**: 공식 `shadcn/ui` 및 `shadcn AI Elements` 컴포넌트만 사용, Vite JS 청크 전부 `< 500 kB`, 빌드 경고 0건, 390px 모바일 가로 오버플로 0px, 라이트/다크 테마 지원.
- **CSP**: 기존 `img-src 'self' data:` 정책을 유지하며 이미지 미리보기·전송에 `data:` URL을 사용(CSP 완화 불필요).
- **보안**:
  - 채팅 첨부 이미지는 `image/jpeg`, `image/png`, `image/webp`, `image/gif`만 허용, 최대 4장, 장당 5 MiB 이하(총 15 MiB 이하), 서버에서 Base64 디코딩 및 매직바이트 검증 필수.
  - 수동 거래 삭제는 본인이 `entry_source='manual'`로 등록한 거래에 한해 허용(카드사 동기화 거래 삭제 불가).
  - `/api/chat` 응답 비밀정보 마스킹 및 세션 격리 기존 정책 유지.
- **호환성**: 기존 SQLite DB(`transactions`, `cards`, `card_reversals`)를 테이블 재생성 없이 `ALTER TABLE` / `CREATE TABLE IF NOT EXISTS`로 안전하게 마이그레이션.

## 4. 검토한 대안 및 선택 (Approaches)

### A. 채팅 이미지 전달 방식
1. **JSON `files` (`filename`, `mime_type`, `data_base64`)** *(선택)*: Be My Agent `POST /agent/v1/run` 공식 지원 규격이며 기존 `ledger/chat.py` JSON 프록시·409 세션 재시도·에러 처리 흐름을 그대로 유지할 수 있다.
2. **`multipart/form-data` 전환**: 대용량 동영상·PDF에는 유리하나 이미지(최대 5 MiB × 4장) 범위에서는 프록시 분기와 테스트 복잡도만 증가한다.

### B. 과거 날짜 환율 조회 소스
1. **`api.frankfurter.dev` 1차 + `@fawazahmed0/currency-api` 2차 + SQLite `fx_rates` 캐시** *(선택)*: API 키 없이 무료로 동작하며, Frankfurter가 공식 ECB 일별 환율(주말·공휴일은 직전 영업일 자동 반환)을 제공하고, ECB 미지원 통화(`TWD`, `VND`, `AED` 등)는 jsDelivr 정적 스냅샷으로 보완한다. SQLite 영구 캐시로 동일 `(통화, 날짜)` 재요청을 없앤다.
2. **한국수출입은행 Open API**: 국내 고시 환율이지만 별도 인증키 발급·갱신이 필요하고 비영업일 수동 롤백 구현이 필요하다.

### C. 수동 거래의 `card_id` 연결 모델
1. **사용자별 숨김 수동 카드 (`issuer="manual"`, `label="직접 입력"`, `registered=1`, `available=0`)** *(선택)*: `card_id`를 생략한 수동 거래를 이 카드에 자동 연결하고, `card_id`를 지정하면 해당 본인 카드에 기록한다. `transactions.card_id NOT NULL` FK를 유지하면서 대시보드·그룹 가계부·자동 분류 워커가 즉시 동작하고, `cards.py`의 `overview`/`_sync_cards`/`run_due_syncs`에서 `issuer != 'manual'` / `available = 1` 조건으로 자연스럽게 격리된다.
2. **`transactions.card_id` NULL 허용 마이그레이션**: 운영 SQLite 테이블 재생성과 모든 `JOIN`·프론트엔드 타입 수정이 필요해 리스크가 크다.

## 5. 상세 설계

### 5.1 외화 환율 서비스 (`ledger/fx.py`)
- 스키마: `fx_rates(currency TEXT, requested_date TEXT, rate_date TEXT NOT NULL, rate REAL NOT NULL, source TEXT NOT NULL, fetched_at TEXT NOT NULL, PRIMARY KEY (currency, requested_date))`.
- `FxQuote(currency, requested_date, rate_date, rate: Decimal, source)`.
- `FxService(db, *, timeout=10.0, transport=None, enabled=True)`:
  - `get_rate(currency: str, on: date) -> FxQuote`: `KRW`면 `1.0` 반환. `fx_rates` 캐시 히트 시 즉시 반환. 미스 시 Frankfurter → `@fawazahmed0/currency-api` 순으로 조회(주말·공휴일은 최대 7일 이전 날짜까지 롤백 탐색). 성공 시 `fx_rates`에 저장.
  - `to_krw_minor(amount_minor: int, currency: str, rate: Decimal) -> int`: ISO 통화 소수 자릿수(`_ZERO_DECIMAL`, `_THREE_DECIMAL`, `CLF`/`UYW`, 기본 2자리)를 반영해 `Decimal` 곱셈 후 `ROUND_HALF_UP` 정수 원화 반환.
  - `convert_approval(approval: Approval) -> Approval`: 이미 `KRW`이면 그대로 반환. 외화이면 `get_rate(approval.currency, approval.on)`으로 환산해 `currency="KRW"`, `original_currency`, `original_amount_minor`, `fx_rate`, `fx_rate_date`, `fx_source` 설정. 조회 실패 시 로그만 남기고 원본 `Approval` 유지(동기화 중단 방지).
  - `backfill_foreign_transactions(db) -> int`: 앱 시작 시 `currency != 'KRW'`인 기존 거래를 조회해 당일 환율로 안전하게 소급 변환(실패한 건은 건너뜀).

### 5.2 CODEF `resKRWAmt` 우선 및 DB 마이그레이션 (`ledger/codef.py`, `ledger/cards.py`, `ledger/dashboard.py`)
- `Approval` 확장 필드(모두 기본값 보유로 하위 호환): `original_currency: str | None = None`, `original_amount_minor: int | None = None`, `fx_rate: float | None = None`, `fx_rate_date: str | None = None`, `fx_source: str = ""`.
- `parse_approval`: `resAccountCurrency`가 `KRW`가 아니고 `resKRWAmt`가 양수로 제공되면 `currency="KRW"`, `amount_minor=krw_amount`, `original_currency=외화`, `original_amount_minor=외화_minor`, `fx_source="issuer"`, `fx_rate_date=day.isoformat()`, `fx_rate=원화/외화`로 파싱. 부분취소/취소 비율도 일관 계산.
- `transactions` & `card_reversals` 컬럼 추가 (`migrate_cards`에서 `ALTER TABLE ADD COLUMN`):
  - `transactions`: `original_currency TEXT`, `original_amount_minor INTEGER`, `fx_rate REAL`, `fx_rate_date TEXT`, `fx_source TEXT NOT NULL DEFAULT ''`, `entry_source TEXT NOT NULL DEFAULT 'sync'`.
  - `card_reversals`: `original_currency TEXT`, `original_amount_minor INTEGER`.
- `_approval_fingerprint`: 원본 통화(`original_currency or currency`)와 원본 금액(`original_amount_minor` if not None else `amount_minor`)으로 해시해 재동기화 중복 방지.
- `_match_reversal`: `COALESCE(original_currency, currency)`와 원본 금액(또는 변환된 원화 금액)으로 취소 매칭 정합성 유지.
- `dashboard.py`: 거래 응답에 `original_currency`, `original_amount_minor`, `fx_rate`, `fx_rate_date`, `fx_source`, `entry_source` 포함.

### 5.3 수동 거래 등록/삭제 (`ledger/cards.py`, `ledger/mcp.py`)
- `ISSUERS`와 별도로 `MANUAL_ISSUER = "manual"`, `MANUAL_ISSUER_NAME = "직접 입력"` 정의 (`PASSWORD_ISSUERS`에는 미포함).
- `cards.py` 서비스 메서드 & 라우터:
  - `CardService.create_manual_transaction(user_id, *, occurred_on, merchant, amount, currency="KRW", krw_amount=None, occurred_at="", card_id=None, kind="purchase", major_id=None, minor_id=None) -> dict`
    - `amount`: 통화 기본 단위 숫자(예: KRW `15000`, USD `12.5` 또는 문자열 `"12.50"` → `Decimal`로 정확히 파싱해 `_minor_units` 변환).
    - `krw_amount`가 주어지면 최우선 원화 사용(`fx_source="manual"`). 없고 `currency != "KRW"`이면 `fx_service.get_rate(currency, occurred_on)`으로 환산(실패 시 HTTP 502 안내).
    - `card_id` 지정 시 본인 소유(`mode` 일치, `issuer != 'manual'`) 검증. 생략 시 숨김 수동 카드(`issuer="manual"`, `label="직접 입력"`, `registered=1`, `available=0`)를 lazy 생성/조회해 연결.
    - `major_id` 지정 시 `categories.set_manual_category` 검증/저장; 생략 시 `classify_rules_for_user` 실행 + 백그라운드 분류 워커가 자동 분류.
  - `CardService.delete_manual_transaction(user_id, transaction_id) -> dict`: 본인 소유 & `entry_source == 'manual'` 확인 후 삭제(동기화 거래 삭제 시도 시 400).
  - REST API: `POST /api/transactions` (201), `DELETE /api/transactions/{transaction_id}` (200).
- `mcp.py`:
  - `transaction_create`, `transaction_delete` 도구 추가(총 23개 MCP 도구).
- `overview()`, `disconnect()`, `unregister()`에서 `issuer == 'manual'` 제외/차단.

### 5.4 채팅 사진 첨부 및 거래 상세 외화 표시 (`ledger/chat.py`, `frontend/`)
- `ledger/chat.py`:
  - `ChatImage(filename, mime_type, data_base64)` 추가, `ChatMessageRequest.message` 기본값 `""`, `images` 최대 4장.
  - `message.strip()`과 `images`가 둘 다 비면 422.
  - 허용 MIME(`image/jpeg`, `image/png`, `image/webp`, `image/gif`), Base64 디코딩 후 장당 ≤ 5 MiB, 합계 ≤ 15 MiB, 매직바이트 일치 검증.
  - Be My Agent 요청 JSON에 `files` 포함(`images`가 있을 때만), `_format_input`에 첨부 장수 안내 포함(메시지가 비어 있으면 `"첨부한 이미지를 확인해 주세요."` 전달).
- `frontend/`:
  - 공식 shadcn AI Elements `attachment` 컴포넌트 설치 (`frontend/src/components/ui/attachment.tsx`).
  - `ChatProvider` (`frontend/src/hooks/use-chat.tsx`): `attachments: ChatAttachment[]` 상태를 `draft`와 함께 관리해 플로팅↔전체화면 전환 및 실패 재시도 시 유지. `ChatMessage`에 `images?: ChatAttachment[]` 추가.
  - `ChatBody` (`frontend/src/components/chat/chat-body.tsx`): `InputGroupAddon align="block-start"`에 `Attachment` 썸네일 칩 + 삭제 버튼, `InputGroupAddon align="block-end"` 왼쪽에 이미지 첨부 버튼(`ImagePlusIcon`), 숨김 `<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple>`, 클립보드 붙여넣기(`onPaste`) 및 드래그앤드롭 지원.
  - `ChatThread` (`frontend/src/components/chat/chat-thread.tsx`): 사용자 말풍선 안에 보낸 이미지 썸네일 그리드 표시.
  - `TableCellViewer` (`frontend/src/components/ledger/transaction-details.tsx`): `original_currency`가 있을 때 `원래 외화` 및 `환율 기준` 읽기 전용 표시. **수동 거래 등록 UI는 추가하지 않음.**
