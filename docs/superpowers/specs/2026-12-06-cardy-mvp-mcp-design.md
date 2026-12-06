# Cardy MVP 초기화 및 Be My Agent MCP 통합 설계

- **작성일**: 2026-12-06
- **대상 저장소**: `/home/hwangjang/repos/cardy` (`main` 브랜치 직접 작업, 별도 백업 브랜치 없음)
- **목표**: 공모전 제출용으로 작성자가 백엔드·프론트엔드·MCP 전체 디테일을 100% 파악하고 설명할 수 있도록 코드를 대폭 축소·재작성하고, Be My Agent 연동용 Streamable HTTP MCP 서버를 1:1 API 구조로 내장한다.

---

## 1. 의도와 배경 (Intent & Why)

현재 Cardy는 프론트엔드 75개 파일(~22,686줄), 백엔드 16개 모듈(~6,587줄, 66개 API)로 비대화되어 있다. Swiss 리디자인, 동시성/포커스 방어 코드, 자연어 공유 규칙 워크벤치, 이메일 인증·변경, 원형 아바타 크로퍼, 문의/약관 등 핵심 외 디테일이 많아 공모전 발표·질의응답에서 모든 코드를 파악·설명하기 어렵다.

또한 공모전에서 **Kakao Enterprise Be My Agent** 빌더를 사용해 Cardy AI Agent를 출품해야 하며, 채팅을 통해서도 웹과 동일하게 **회원가입/로그인 → 카드 연결·등록·갱신 → 개인 가계부 → 그룹 가계부 관리**까지 수행할 수 있어야 한다.

따라서 **웹 UI · 백엔드 REST API · MCP 도구** 세 층이 정확히 동일한 **21개 핵심 기능**만 다루도록 통일하여, 코드량과 인지 부하를 극적으로 줄이면서 공모전 데모 완성도를 극대화한다.

---

## 2. 목표 / 비목표 / 안티목표

### 목표 (Goals)
- **백엔드 단순화**: 66개 API → **21개 MVP API** + 시스템(`/`, `/healthz`) + `/mcp`로 축소. 불필요한 모듈(`account.py`, `mail.py`, `filters.py`) 삭제 및 나머지 모듈 리팩토링.
- **그룹 무조건 전체 공유 + 초대 코드**: 복잡한 자연어 공유 규칙을 제거하고, 그룹에 속한 멤버의 거래는 무조건 전체 공유. 이메일 발송 없이 **초대 코드 발급 → 코드 입력으로 참여** 흐름 제공.
- **AI 자동 분류 유지 & 경량화**: 기존 대분류/소분류 체계 + 가맹점/업종 규칙 + Letsur AI 자동 분류 + 수동 수정을 유지하되, 공유 영향 미리보기·검토 대기열 등 불필요한 복잡도 제거.
- **FastAPI 내장 Streamable HTTP MCP (`/mcp`)**: `https://hwangjang.com/cardy/mcp`로 Be My Agent의 **외부 MCP 연결**에 즉시 붙을 수 있는 Streamable HTTP 서버 내장. 21개 MVP API와 **1:1 대응하는 한국어 도구** 제공(+ 카드사 공식 아이디/비번 찾기 링크 안내).
- **프론트엔드 바닥부터 재작성**: ~10~12개 핵심 파일(~1,800~2,400줄 수준), React 19 + Vite 8 + Tailwind CSS v4 + Lucide + **Recharts** (Radix/CVA 및 복잡한 커스텀 캐시 훅 제거). Notion·Linear 톤의 좌측 슬림 사이드바 + 개인/그룹 공용 **2탭 가계부(대시보드[총지출·꺾은선·파이·달력] / 거래내역)**.
- **Be My Agent 연동 가이드**: Builder 설정 절차 및 바로 복사해 쓸 수 있는 한국어 Agent 지시문 문서 제공.

### 비목표 (Non-Goals)
- 자연어 기반 선택적 그룹 공유 규칙 (`filters.py`, `SharingWorkbench`)
- 이메일 인증, 비밀번호 재설정, 이메일 변경, SMTP/파일 메일함 (`mail.py`)
- 계정 설정(`account.py`: 프로필 이름 변경, 아바타 업로드/크로퍼, JSON 내보내기, 회원 탈퇴), 문의(`/help`), 약관/개인정보 페이지
- CSV 내보내기, 개인 메모·태그, 분류 검토 대기열, 가맹점 자동규칙 삭제 UI, 그룹 활동 로그, 그룹명/별명 변경
- Be My Agent 직접 호스팅(Docker 이미지 기반 MCP 단독 상품 출품)
- 채팅 안에서의 실제 카드사 아이디/비밀번호 자동 복구 수행 (금융 본인인증·CODEF 제약으로 불가 → 공식 링크 안내로 대체)

### 안티목표 (Anti-Goals)
- "혹시 몰라서" 남긴 데드 코드, 과도한 상태 캐싱/에폭/포커스 복원 추상화, 불필요한 컴포넌트 래퍼
- 공용 데모 계정 fallback이나 마지막 로그인 사용자 전역 기억으로 인한 다중 사용자 간 계정 섞임
- `--root-path /cardy` 같은 하위 경로 배포가 깨지는 절대 경로 하드코딩

---

## 3. 제약 조건 (Constraints)

- **실행 환경**: Python 3.14.4 (`.venv`), FastAPI 0.165.2, SQLite, Node.js 22+ (Vite 8, React 19, Tailwind v4).
- **하위 경로 배포**: Uvicorn `--root-path /cardy` (또는 `/agent`) 배포를 지원해야 함. 프론트엔드는 `base: "./"`, API 호출은 `./api/...`, MCP 엔드포인트는 앱 루트 기준 `/mcp` (`https://hwangjang.com/cardy/mcp`).
- **보안 헤더 & CSP**: 기존 `ledger/main.py`의 CSP(`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; ...`), `X-Frame-Options: DENY`, API CSRF 검사(`/api/*` 대상), `Cache-Control: no-store` 유지. `/mcp`는 서버 간 호출이므로 브라우저 CSRF 검사를 타지 않되, 별도 `MCP_API_KEY` 헤더 검사로 보호.
- **기존 SQLite DB 호환**: 기존 DB 파일이 있더라도 `CREATE TABLE IF NOT EXISTS` / 추가 마이그레이션으로 충돌 없이 기동되어야 함. 불필요한 구 테이블(`group_filter_drafts`, `group_activity`, `user_email_verification` 등)은 삭제하지 않고 쿼리/조인에서 제외하되, 구 `group_members`에 걸려 있던 레거시 트리거(`group_activity_*`, `group_filter_drafts_*`)는 `migrate_groups(db)`에서 `DROP TRIGGER IF EXISTS`로 정리하여 기존 DB에서도 참여·탈퇴가 깨지지 않게 보장한다. 기존 암호화 키(`.key` / `DATA_ENCRYPTION_KEY`) 로딩은 그대로 유지한다.
- **Be My Agent MCP 규격**: Streamable HTTP 프로토콜 필수, 한국어 도구 설명 필수, 고정 인증 헤더 1개(`X-MCP-API-Key` 또는 `Authorization: Bearer`)로 연결.
- **Git**: 별도 백업 브랜치를 만들지 않고 `main` 브랜치에서 직접 작업한다.

---

## 4. 검토한 접근 방식 (Approaches)

### 4.1 코드 초기화 범위
- **안 A (채택)**: 백엔드도 21개 MVP API만 남기고 축소 리팩토링 + 프론트엔드 바닥부터 재작성 + `/mcp` 내장.
  - *장점*: 웹·API·MCP 세 층이 1:1로 일치하고 코드 전체가 작아 작성자가 100% 이해·설명 가능.
  - *트레이드오프*: 기존 백엔드 테스트 10개 파일 중 제거된 기능 테스트를 MVP 테스트 세트로 재정비해야 함.
- **안 B (기각)**: 백엔드 66개 유지 + 프론트만 재작성. 백엔드 복잡도가 그대로 남아 질문 대응에 불리.
- **안 C (기각)**: 초기 커밋(`7130cc0`)으로 되돌리기. 여전히 7,177줄 + 전체 부가기능이 남아 MVP 목적에 맞지 않음.

### 4.2 Be My Agent MCP 연결 방식
- **안 A (채택)**: **외부 MCP 연결** — 기존 Cardy FastAPI 서버에 Streamable HTTP `/mcp` 엔드포인트 직접 내장.
  - *장점*: 서버 1대 유지, SQLite 직접 접근, Be My Agent에서 MCP 검수 대기·자원료 없이 즉시 연결 가능.
  - *트레이드오프*: MCP 자체를 단독 마켓플레이스 상품으로 등록할 수는 없음 (Agent 상품 출품에 최적화).
- **안 B (기각)**: Docker 별도 호스팅(직접 띄우기). 서버 2대 관리 + 별도 검수 대기 + Cardy HTTP API 프록시 복잡도 증가.

### 4.3 Streamable HTTP MCP 구현 방식 *(설계자 제안 — Builder 검증 대상)*
- **안 A (채택 제안)**: **FastAPI 네이티브 `ledger/mcp.py` 직접 구현** (MCP Streamable HTTP JSON-RPC 2.0 스펙: `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`).
  - *장점*: Python 3.14.4 + FastAPI 0.165.2 환경에서 추가 외부 SDK 의존성·호환성 리스크 0, 약 250~350줄로 전체 프로토콜 흐름이 투명해 발표 시 완벽 설명 가능, `root_path`와 `MCP_API_KEY` 미들웨어/헤더 제어가 단순.
  - *트레이드오프*: MCP 스펙의 `Accept` 헤더(`application/json`, `text/event-stream`), 프로토콜 버전 협상(`2025-03-26` / `2025-06-18`), JSON-RPC 에러 코드를 직접 정확히 맞춰 테스트해야 함.
- **안 B (대안)**: 공식 Python `mcp` SDK(`FastMCP`) 설치 후 ASGI 마운트. 스펙 커버리지는 넓으나 의존성 추가 및 Python 3.14 호환성/내부 추상화 블랙박스화 단점.

### 4.4 프론트엔드 차트 & UI 구성
- **안 A (채택)**: React + Vite + Tailwind + Lucide 유지, Radix/CVA 제거, **Recharts**로 꺾은선·파이 차트 구현.
  - *장점*: 손수 짠 455줄 SVG 대신 각 차트 ~50~80줄로 반응형·툴팁 포함 구현 가능, Notion/Linear 톤의 깔끔한 통계 화면 제작 용이.
- **안 B (기각)**: 순수 SVG 직접 구현. 코드량과 유지보수 난이도 증가.

---

## 5. 백엔드 상세 설계 (`ledger/`)

### 5.1 모듈 정리 계획
- **삭제할 모듈**:
  - `ledger/account.py` (계정설정 8개 API)
  - `ledger/mail.py` (이메일 발송·파일 메일함)
  - `ledger/filters.py` (자연어 공유 규칙 877줄)
- **유지 및 축소/리팩토링할 모듈**:
  - `ledger/db.py` (유지)
  - `ledger/config.py` (메일·문의 설정 제거, `MCP_API_KEY` 추가)
  - `ledger/issuers.py` (지원 7개 카드사 메타데이터 + **각 카드사 공식 아이디/비밀번호 찾기 URL·안내 문구** 추가)
  - `ledger/codef.py` (`mock`/`sandbox`/`demo`/`live` 유지)
  - `ledger/assistant_gateway.py` (Letsur AI 자동 분류용 유지)
  - `ledger/category_evidence.py` (가맹점/업종 규칙 유지)
  - `ledger/identity.py` (4개 API로 축소, 이메일 인증·비번재설정·아바타·문의 제거, `sessions` 테이블 공용 `create_session`/`resolve_session`/`delete_session` 제공)
  - `ledger/cards.py` (6개 API 유지, `require_verified_user` → `require_user`로 변경, `discover`·`/api/transactions` 제거)
  - `ledger/categories.py` (2개 API 유지 + Letsur AI 자동 분류 백그라운드 워커 유지, 공유 영향 미리보기·검토 대기열·가맹점 규칙 삭제·재시도 중복 제거하여 경량화)
  - `ledger/dashboard.py` (2개 API 유지, CSV·검토·개인메모/태그·단건상세 제거, 그룹 대시보드는 **필터 없이 소속 멤버 전체 거래 무조건 포함**)
  - `ledger/groups.py` (7개 API로 축소, 공유 규칙·이메일 초대·활동로그·이름/별명 변경 제거, **초대 코드 테이블 및 발급/참여 로직** 추가)
  - `ledger/mcp.py` (**신규** — Streamable HTTP `/mcp` 라우터 + 21개 1:1 MCP 도구 + 카드사 안내 포함)
  - `ledger/main.py` (단순화된 라우터 연결 + `/mcp` 마운트 + 기존 보안 헤더 유지)

### 5.2 확정된 21개 MVP REST API 계약

모든 API는 기존과 동일하게 에러 시 `{"detail": "..."}` JSON 반환. 웹 인증은 기존 HttpOnly `ledger_session` 쿠키 사용, 서비스 계층 함수는 `user_id`를 받아 REST와 MCP가 동일 로직을 공유한다.

#### A. 인증 (4개) — `/api/auth`
1. `POST /api/auth/register` (`201`)
   - 입력: `{ email, password, name? }` (이름 생략 시 이메일 앞부분 기본값)
   - 동작: 즉시 활성 계정 생성(이메일 인증 없음), 세션 발급(웹 쿠키 설정)
   - 응답: `{ user: { id, email, name } }`
2. `POST /api/auth/login` (`200`)
   - 입력: `{ email, password }`
   - 응답: `{ user: { id, email, name } }` (웹 쿠키 설정)
3. `POST /api/auth/logout` (`200`)
   - 동작: 현재 세션 삭제 및 쿠키 제거
   - 응답: `{ ok: true }`
4. `GET /api/auth/me` (`200`)
   - 응답: `{ user: { id, email, name } | null }`

#### B. 카드 (6개) — `/api/cards`
5. `GET /api/cards` (`200`, 인증 필요)
   - 응답: `{ mode, issuers, connections, cards }` — 여기서 `issuers`에 지원 7개 카드사의 `code`, `name`, `help_url`(공식 아이디/비번 찾기 안내 URL), `help_note` 포함
6. `POST /api/cards/connections` (`200`, 인증 필요)
   - 입력: `{ issuer, username, password }`
   - 동작: CODEF(또는 mock) 카드사 연결 + 보유 카드 조회 저장
   - 응답: `{ connection, cards }`
7. `DELETE /api/cards/connections/{issuer}` (`200`, 인증 필요)
   - 동작: 카드사 연결 해제(새 수집 중단, 기존 거래 유지)
   - 응답: `{ ok: true, issuer }`
8. `POST /api/cards/register` (`200`, 인증 필요)
   - 입력: `{ card_ids: int[] }`
   - 동작: 선택한 보유 카드를 등록 처리하고 초기 거래 동기화 + 자동 분류 큐 적재
   - 응답: `{ cards, synced_count }`
9. `DELETE /api/cards/{card_id}/registration` (`200`, 인증 필요)
   - 동작: 개별 카드 등록 해제
   - 응답: `{ ok: true, card_id }`
10. `POST /api/cards/refresh` (`200`, 인증 필요)
    - 동작: 등록된 모든 카드의 최신 거래 내역 수동 갱신 + 자동 분류 큐 적재
    - 응답: `{ refreshed_at, results, synced_count }`

#### C. 카테고리 (2개) — `/api`
11. `GET /api/categories` (`200`, 인증 필요)
    - 응답: `{ categories: [{ id, name, minors: [{ id, name }] }] }` (기존 대분류/소분류 체계 유지)
12. `PUT /api/transactions/{transaction_id}/category` (`200`, 인증 필요)
    - 입력: `{ major_id: str | null, minor_id: str | null }`
    - 동작: 본인 거래의 카테고리 수동 수정(수동 수정은 이후 갱신/자동분류에서 덮어쓰지 않음)
    - 응답: `{ transaction_id, major_id, minor_id, category_source: "manual" }`

#### D. 가계부 대시보드 (2개) — `/api/dashboard`
13. `GET /api/dashboard/personal` (`200`, 인증 필요)
    - 쿼리: `month=YYYY-MM` (기본: 현재 KST 월), `q` (가맹점 검색, 선택), `major_id` (대분류 필터, 선택), `date` (`YYYY-MM-DD` 일자 필터, 선택 — 호환용 `day` 별칭도 허용), `limit` (기본 100, 최대 200), `offset` (기본 0)
    - 동작: `q`, `major_id`, `date` 필터는 집계와 거래 목록에 동일하게 적용(기존 `dashboard.py` 규칙 유지). 프론트엔드 달력에서 날짜를 클릭할 때는 월간 차트를 유지한 채 해당 날짜 거래만 클라이언트 필터링하거나 별도 표시한다.
    - 응답: `{ month, today, period, comparison_period, totals, previous_totals, daily, comparison_daily, categories, transactions, total, limit, offset }`
      - `period`, `comparison_period`: 전월 동기간 누적 비교 정렬용 `{ from, to }`
      - `totals`, `previous_totals`: 통화별 순지출 합계 (`[{ currency, net_minor, count, estimated_count }]`)
      - `daily`: 해당 월 1일~말일 일자별 순지출 합계 (`[{ date, totals }]`)
      - `comparison_daily`: 전월 일자별 순지출 합계 (꺾은선 누적 비교용)
      - `categories`: 대분류/소분류별 합계 (`[{ major_id, minor_id, totals }]`) — 파이 차트에서는 양수 순지출만 슬라이스로 그리고 음수(환불 순액) 카테고리는 하단 별도 표기
      - `transactions`: 거래 목록 (`id, occurred_on, occurred_at, merchant, currency, amount_minor, net_minor, status, kind, net_estimated, card_id, card_name, issuer, issuer_name, major_id, minor_id, category_source, category_state`)
14. `GET /api/dashboard/groups/{group_id}` (`200`, 인증 필요, 그룹 멤버 검증)
    - 쿼리: 개인 대시보드와 동일 (`month`, `q`, `major_id`, `date`, `limit`, `offset`)
    - 동작: **필터 조건 없이 해당 그룹에 속한 모든 멤버의 거래(현재 `CODEF_MODE` 기준, 과거 거래 포함)를 무조건 합산**. UI와 MCP 그룹 참여 안내에 "참여 시 모든 카드 거래가 그룹에 공유됨"을 명시한다.
    - 응답: 개인 대시보드 필드 + `group: { id, name, role }`, `members: [{ id, name, role, totals, transaction_count }]` *(이메일은 노출하지 않음)*, 각 거래에 `owner_id`, `owner_name` 포함

#### E. 그룹 (7개) — `/api/groups`
15. `GET /api/groups` (`200`, 인증 필요)
    - 응답: `{ groups: [{ id, name, role, member_count }] }`
16. `POST /api/groups` (`201`, 인증 필요)
    - 입력: `{ name }`
    - 동작: 그룹 생성 + 생성자를 `owner`로 등록
    - 응답: `{ group: { id, name, role: "owner", member_count: 1 } }`
17. `GET /api/groups/{group_id}` (`200`, 인증 필요, 그룹 멤버 검증)
    - 응답: `{ group: { id, name, role, invite_code: str | null }, members: [{ id, name, role, email? }] }`
      *(설계자 결정: `invite_code`와 타 멤버의 `email`은 그룹장(`owner`)에게만 노출하고, 일반 멤버에게는 `invite_code: null` 및 본인 외 `email` 생략)*
18. `POST /api/groups/{group_id}/invite-code` (`200`, 인증 필요, 그룹장 전용)
    - 동작: 그룹당 1개의 활성 초대 코드(대문자+숫자 8자리 `ABCD-1234`, 혼동 문자 `0/O/1/I` 제외) 생성 또는 재발급(기존 코드 즉시 무효화)
    - 응답: `{ group_id, invite_code }`
19. `POST /api/groups/join` (`200`, 인증 필요)
    - 입력: `{ invite_code }` (대소문자/하이픈/공백 정규화)
    - 동작: 유효한 초대 코드의 그룹에 현재 사용자를 `member`로 즉시 합류 (이미 멤버인 경우 409 또는 멱등 상태 명확 반환)
    - 응답: `{ group: { id, name, role, member_count }, already_member: bool }`
20. `POST /api/groups/{group_id}/leave` (`200`, 인증 필요, 그룹 멤버)
    - 동작: 그룹 탈퇴. 만약 마지막 멤버가 탈퇴하면 그룹 삭제; 그룹장이 탈퇴하고 남은 멤버가 있으면 가장 먼저 가입한 멤버에게 그룹장 승계하고 **기존 활성 `invite_code`를 즉시 무효화(`NULL`)**한다.
    - 응답: `{ ok: true, group_id }`
21. `DELETE /api/groups/{group_id}/members/{user_id}` (`200`, 인증 필요, 그룹장 전용)
    - 동작: 지정한 멤버를 그룹에서 내보내고(자기 자신은 `/leave` 사용), 내보낸 멤버가 기존 코드로 즉시 재가입하지 못하도록 **그룹의 활성 `invite_code`를 즉시 무효화(`NULL`)**한다.
    - 응답: `{ ok: true, group_id, user_id }`

### 5.3 AI 자동 분류 리팩토링 범위
- 기존 `ledger/categories.py`의 **대분류/소분류 카탈로그 + 가맹점/업종 규칙(`category_evidence.py`) + Letsur LLM 비동기 자동 분류 워커**는 유지한다.
- 제거 대상: `filters` 의존성(`category_sharing_impact`, `_impact_fingerprint`, `preview_category_impact`), 검토 대기열(`confirm_category_review`, `review_category`), 가맹점 규칙 CRUD(`remove_merchant_rule`), 일괄 재시도 엔드포인트(`retry_category_jobs`).
- 거래 저장(`cards.py`의 `register` / `refresh`) 직후 규칙 기반 분류(`category_evidence.py`)를 동기적으로 먼저 적용해 즉시 분류 가능한 거래는 바로 채우고, 규칙으로 분류되지 않은 거래만 백그라운드 워커가 Letsur LLM으로 대분류/소분류를 채운다(`LETSUR_API_KEY`/`LETSUR_MODEL` 미설정 시 규칙 분류 + 미분류로 안전 동작).
- 취소/별칭 병합 트리거가 **사용자 수동 수정(`source = 'manual'`)을 AI 모델 결과로 덮어쓰지 못하도록** 우선순위를 보장한다.
- MVP 수동 수정(`PUT /api/transactions/{id}/category`)은 해당 거래 행만 `manual`로 갱신하며, 삭제할 수 없는 숨은 가맹점 자동 규칙을 새로 만들지 않는다.

### 5.4 카드 동기화 및 `synced_count` 규칙
- 일일 자동 갱신 스케줄러(`SYNC_ENABLED`, `SYNC_HOUR_KST`)와 CODEF 암호화/취소 정합성 로직은 그대로 유지한다.
- `POST /api/cards/refresh`는 등록된 활성 카드들을 갱신하며, 기존 `results` 배열(카드사별 성공/실패 상태)에 더해 `refreshed_at`과 `synced_count`(이번 동기화에서 저장·갱신된 거래 건수 합계)를 함께 반환한다.
- `POST /api/cards/register`도 등록 완료된 카드 목록과 초기 동기화 건수(`synced_count`)를 반환한다.

---

## 6. MCP 서버 상세 설계 (`ledger/mcp.py`)

### 6.1 엔드포인트 & 전송 프로토콜
- **경로**: `/mcp` (하위 경로 배포 시 `https://hwangjang.com/cardy/mcp`)
- **프로토콜**: MCP Streamable HTTP (JSON-RPC 2.0 over HTTP `POST /mcp`, `GET /mcp` → `405 Method Not Allowed`, `DELETE /mcp` → `204 No Content`)
- **지원 JSON-RPC 메서드**:
  - `initialize` → `protocolVersion`(클라이언트 요청 버전 `2025-06-18` / `2025-03-26` / `2024-11-05` 협상 응답), `capabilities: { tools: {} }`, `serverInfo: { name: "cardy-mcp", version: "1.0.0" }`
  - `notifications/initialized` → `202 Accepted` (빈 본문)
  - `ping` → `{}`
  - `tools/list` → 21개 도구 정의(이름, 한국어 `description`, JSON Schema `inputSchema`) 반환
  - `tools/call` → 해당 도구 실행 후 `{ content: [{ type: "text", text: JSON.stringify(result, ensure_ascii=False) }], isError: false|true }` 반환
- **Streamable HTTP 호환성 (`2025-03-26` + `2025-06-18`)**:
  - 단일 JSON-RPC 요청 객체와 JSON-RPC 배치 배열(`2025-03-26`) 모두 처리한다.
  - `MCP-Protocol-Version` 요청 헤더가 있을 때 지원 목록(`2025-06-18`, `2025-03-26`, `2024-11-05`) 외의 알 수 없는 값이면 `400 Bad Request`를 반환한다.
  - `Origin` 헤더가 명시된 브라우저 발신 요청은 `PUBLIC_ORIGIN` 또는 동일 호스트(로컬호스트 포함)와 일치할 때만 허용하여 DNS rebinding을 방지한다(서버 간 호출처럼 `Origin`이 없는 요청은 허용).
- **응답 헤더**: `Content-Type: application/json`, `Cache-Control: no-store`. (클라이언트가 `Accept: application/json, text/event-stream`을 보내도 JSON 응답을 표준 허용 범위 내에서 반환.)

### 6.2 이중 인증 구조
1. **서버 접근 보호 (`MCP_API_KEY`)**:
   - `.env`에 `MCP_API_KEY`가 설정되어 있으면 모든 `/mcp` 요청에서 `X-MCP-API-Key: <key>` 또는 `Authorization: Bearer <key>`를 상수 시간 비교(`hmac.compare_digest`)로 검증. 불일치 시 `401 Unauthorized`.
   - `MCP_API_KEY`가 비어 있으면 로컬 개발 편의를 위해 허용하되, 기동 시 경고 로그 출력 (운영 배포 시 반드시 설정).
2. **사용자 인증 (순수 `session_token` 전용, fallback 없음)**:
   - `auth_register`, `auth_login` 호출 시 `sessions` 테이블에 새 세션을 생성하고 `{ session_token, user }` 반환.
   - 나머지 인증 필요 도구(19개)는 필수 인자로 `session_token: string`을 받으며, `sessions` 테이블에서 검증 실패 시 `isError: true`와 명확한 한국어 안내("로그인이 필요합니다. 먼저 `auth_login` 또는 `auth_register`를 호출하세요.") 반환.
   - `auth_logout` 호출 시 해당 `session_token` 즉시 폐기.
   - **공용 데모 계정 fallback 없음**.

### 6.3 21개 1:1 MCP 도구 목록 (한국어 설명 필수)

| # | MCP 도구 이름 | 대응 REST API | 핵심 입력 (`session_token`은 #1, #2 제외 필수) |
|---|---|---|---|
| 1 | `auth_register` | `POST /api/auth/register` | `email`, `password`, `name?` → `session_token` 반환 |
| 2 | `auth_login` | `POST /api/auth/login` | `email`, `password` → `session_token` 반환 |
| 3 | `auth_logout` | `POST /api/auth/logout` | `session_token` |
| 4 | `auth_me` | `GET /api/auth/me` | `session_token` |
| 5 | `cards_list` | `GET /api/cards` | `session_token` *(지원 7개 카드사 목록 + 공식 아이디/비번 찾기 URL 포함)* |
| 6 | `cards_connect` | `POST /api/cards/connections` | `session_token`, `issuer`, `username`, `password` |
| 7 | `cards_disconnect` | `DELETE /api/cards/connections/{issuer}` | `session_token`, `issuer` |
| 8 | `cards_register` | `POST /api/cards/register` | `session_token`, `card_ids` |
| 9 | `cards_unregister` | `DELETE /api/cards/{card_id}/registration` | `session_token`, `card_id` |
| 10 | `cards_refresh` | `POST /api/cards/refresh` | `session_token` |
| 11 | `categories_list` | `GET /api/categories` | `session_token` |
| 12 | `transaction_update_category` | `PUT /api/transactions/{id}/category` | `session_token`, `transaction_id`, `major_id`, `minor_id?` |
| 13 | `dashboard_personal` | `GET /api/dashboard/personal` | `session_token`, `month?`, `q?`, `major_id?`, `date?`, `limit?`, `offset?` |
| 14 | `dashboard_group` | `GET /api/dashboard/groups/{group_id}` | `session_token`, `group_id`, `month?`, `q?`, `major_id?`, `date?`, `limit?`, `offset?` |
| 15 | `groups_list` | `GET /api/groups` | `session_token` |
| 16 | `groups_create` | `POST /api/groups` | `session_token`, `name` |
| 17 | `groups_detail` | `GET /api/groups/{group_id}` | `session_token`, `group_id` |
| 18 | `groups_create_invite_code` | `POST /api/groups/{group_id}/invite-code` | `session_token`, `group_id` |
| 19 | `groups_join` | `POST /api/groups/join` | `session_token`, `invite_code` |
| 20 | `groups_leave` | `POST /api/groups/{group_id}/leave` | `session_token`, `group_id` |
| 21 | `groups_remove_member` | `DELETE /api/groups/{group_id}/members/{user_id}` | `session_token`, `group_id`, `user_id` |

> **카드사 아이디/비번 찾기 안내 처리**: `cards_list` 응답의 `issuers`와 `cards_connect` 도구 설명에 지원 카드사 7곳의 코드와 공식 아이디/비밀번호 찾기 페이지 안내를 포함하여, 사용자가 "신한카드 아이디/비번을 몰라"라고 하면 에이전트가 즉시 공식 복구 링크를 안내하고(`mock` 모드 시 샘플 체험 안내 포함) 이후 연결로 이어갈 수 있게 한다.

### 6.4 Be My Agent 연결 가이드 문서 (`docs/be-myagent-guide.md`)
- Builder → `리소스 → MCP Server → 외부 MCP 연결` 설정 방법 (URL, `X-MCP-API-Key` 헤더)
- 플로우 구성도 (`채팅 입력` + `세션 컨텍스트` → `에이전트` ← `MCP 도구` → `채팅 출력`)
- 바로 복사해서 붙일 수 있는 한국어 **에이전트 지시문(System Prompt)** (로그인 후 `session_token` 기억 규칙, 카드사 아이디/비번 분실 시 공식 링크 안내 규칙, 삭제·탈퇴·내보내기 전 1회 확인 규칙)

---

## 7. 프론트엔드 상세 설계 (`frontend/`)

### 7.1 기술 스택 & 의존성 정리
- **유지**: `react` 19, `react-dom` 19, `vite` 8, `@vitejs/plugin-react`, `tailwindcss` 4, `@tailwindcss/vite`, `lucide-react`, `@fontsource-variable/noto-sans-kr`
- **추가**: `recharts` (꺾은선 그래프 + 파이 차트)
- **제거**: `radix-ui`, `class-variance-authority`, `clsx`, `tailwind-merge`, `tw-animate-css`
- **빌드 & 배포**: 기존 `npm --prefix frontend run build && npm --prefix frontend run publish:ui` 스크립트 그대로 유지 (`ledger/static/ui-index.html` 및 `ledger/static/ui/*` 생성).

### 7.2 파일 구조 (목표: ~12개 소스 파일, ~1,800~2,400줄)

```text
frontend/src/
├── main.jsx                       # React 진입점
├── index.css                      # Tailwind v4 + Notion·Linear 톤 기본 스타일
├── api.js                         # 21개 REST API 호출 함수 (fetch + 단순 에러 처리)
├── format.js                      # 금액(원/통화), 날짜, 월 이동(YYYY-MM) 순수 유틸
├── App.jsx                        # 세션 확인, 좌측 슬림 사이드바 레이아웃, 페이지 전환
├── pages/
│   ├── AuthPage.jsx               # 로그인 / 회원가입 전환 카드
│   ├── LedgerPage.jsx             # 개인·그룹 공용 가계부 (월 스테퍼 + [대시보드 | 거래내역] 2탭)
│   ├── CardsPage.jsx              # 카드사 연결/해제 + 공식 아이디·비번 찾기 링크 + 카드 등록/해제 + 갱신
│   └── GroupsPage.jsx             # 그룹 생성 / 초대코드 참여 / 멤버 목록 / 초대코드 발급·복사 / 내보내기·탈퇴
└── components/
    ├── SpendingLineChart.jsx      # Recharts 전월 대비 누적 지출 꺾은선 그래프
    ├── CategoryPieChart.jsx       # Recharts 대분류별 지출 파이(도넛) 차트 + 범례
    ├── SpendingCalendar.jsx       # 월간 달력 (일자별 지출 표시 + 날짜 클릭 시 일자 거래 표시)
    └── TransactionsList.jsx       # 검색창 + 대분류 필터 + 거래 테이블 + 인라인 대분류/소분류 수정
```

### 7.3 화면별 UX & 디자인 톤 (Notion · Linear 톤)
- **색상/타이포**: 깔끔한 화이트 캔버스(`#FFFFFF`) + 아주 옅은 웜/쿨그레이 사이드바(`#F7F7F8`) + `1px solid #E5E7EB` 미세 보더 + 선명한 인디고/블루 포인트(`#2563EB`) + `tabular-nums` 숫자 정렬.
- **좌측 슬림 사이드바** (데스크톱 `240px` 고정, 모바일 상단 햄버거 드로어):
  - 상단: `Cardy` 로고
  - 메뉴:
    - `내 가계부`
    - `카드 관리`
    - `그룹` 섹션 (내가 속한 그룹 목록 바로가기 클릭 → 해당 그룹 가계부로 즉시 이동 + `그룹 관리 / 참여` 버튼)
  - 하단: 로그인 사용자 이름·이메일 + `로그아웃` 버튼
- **가계부 화면 (`LedgerPage.jsx`, 개인·그룹 공용)**:
  - 헤더: 제목(`내 가계부` 또는 그룹명) + **월 선택(`< 2026년 12월 >`)** + 우측 `[거래 갱신]`(개인) 또는 `[멤버·초대 관리]`(그룹) 버튼
  - 탭 바: **`대시보드`** | **`거래내역`**
  - **대시보드 탭**:
    1. 상단 KPI 카드 3개: 이번 달 총 지출 / 전월 동기간 대비 증감 / 거래 건수 *(그룹 화면에서는 바로 아래 **멤버별 지출 요약 카드** 추가)*
    2. 2열 차트 그리드: 좌측 **누적 지출 꺾은선 그래프**(이번 달 vs 지난 달) / 우측 **카테고리 파이 차트**(대분류별 비중 & 금액)
    3. 하단 **월간 지출 달력**: 각 날짜 셀에 일자별 지출액 표시, 날짜 클릭 시 그날 거래 목록이 달력 옆 또는 아래에 깔끔하게 표시됨
  - **거래내역 탭**:
    - 상단 바: 가맹점 검색 입력 + 대분류 필터 선택 + *(달력에서 특정 날짜를 눌러 넘어온 경우 날짜 필터 해제 칩)*
    - 리스트/테이블: 날짜, 가맹점, 카드 *(그룹은 소유자 이름 배지)*, 금액, 카테고리 *(개인 거래는 인라인 대분류/소분류 셀렉트로 즉시 수정 가능; AI 자동분류/수동수정 상태 표시)*
- **카드 관리 (`CardsPage.jsx`)**:
  - 상단: **카드사 연결 폼** (7개 카드사 선택 + 아이디/비밀번호 입력 + 선택한 카드사의 **공식 아이디/비밀번호 찾기 링크** 바로 표시)
  - 중단: **연결된 카드사 목록** (카드사별 연결 해제 버튼 + 보유 카드 체크박스 등록/해제 저장)
  - 하단/헤더: **거래 내역 갱신** 버튼 + 마지막 갱신 결과 피드백
- **그룹 관리 (`GroupsPage.jsx`)**:
  - 그룹 생성 폼 (그룹명 입력 → 즉시 생성)
  - 초대 코드로 참여 폼 (코드 입력 → 즉시 합류)
  - 선택한 그룹 상세: 멤버 목록, **초대 코드 발급/재발급 & 복사**(그룹장 전용), 멤버 내보내기(그룹장 전용), 그룹 탈퇴, `그룹 가계부 보기` 바로가기

---

## 8. 실행 및 검증 전략 (`/orchestration` + `astra` subagent)

설계 승인 후 `superpowers:writing-plans`로 구체적인 작업 계획을 세우고, 아래처럼 **Orca `/orchestration`**과 **`astra` 서브에이전트**를 조합해 구현·검증한다:

1. **Stage 1 (기반 계약 — 백엔드 축소 & 테스트)**:
   - 백엔드 21개 API 정리, `account`/`mail`/`filters` 제거, 초대 코드 + 무조건 전체 공유 + `categories.py` 경량화 + 새 MVP 백엔드 테스트 작성 및 통과.
2. **Stage 2 (병렬 오케스트레이션 — MCP & 프론트엔드)**:
   - 백엔드 계약이 확정되면 **Orca `/orchestration` 워커**로 독립 영역을 병렬 실행:
     - **Track A (MCP + 가이드)**: `ledger/mcp.py` (Streamable HTTP 21개 1:1 도구) + MCP 테스트 + `docs/be-myagent-guide.md` + `README.md` 업데이트
     - **Track B (MVP 프론트엔드)**: `frontend/` 초기화 및 ~12개 파일 재작성 (Notion·Linear 사이드바 + 2탭 Recharts 대시보드/거래내역 + 카드 + 그룹) + `build` & `publish:ui`
3. **Stage 3 (통합 검증 & 코드 리뷰)**:
   - **`astra` 서브에이전트**로 백엔드·MCP·프론트엔드 전체 아키텍처/보안/회귀 리뷰 수행
   - 전체 Python 테스트 실행 + 프론트엔드 프로덕션 빌드 + 실제 Uvicorn 서버 기동 후 REST API · `/mcp` JSON-RPC · `--root-path /cardy` 통합 검증

---

## 9. 구현자에게 맡기는 사항 (Left to the Builder)

- 차트 색상 팔레트, 세부 spacing/hover 애니메이션, 빈 상태(카드 미등록/거래 없음) 안내 문구
- Recharts 반응형 컨테이너 크기 및 모바일 브레이크포인트 세부 조정
- `groups_invite_codes` 테이블의 정확한 컬럼명·인덱스 및 초대 코드 생성기 구현 세목
- 백엔드/MCP 단위 테스트 파일 구조 정리 (기존 10개 파일을 MVP 영역별 3~4개 테스트 파일로 통합 재작성)
