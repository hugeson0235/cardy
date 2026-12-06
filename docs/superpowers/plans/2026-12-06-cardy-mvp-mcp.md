# Cardy MVP 초기화 및 Be My Agent MCP 통합 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Execute via Orca `/orchestration` workers (disjoint file ownership per track) and `astra` subagents for architecture/security review, following TDD and verification-before-completion. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cardy 백엔드를 21개 MVP API로 축소 리팩토링하고, Be My Agent 연동용 Streamable HTTP MCP 서버(`/mcp`, 21개 1:1 도구)를 내장하며, 프론트엔드를 ~12개 파일(~1,800~2,400줄)의 Notion·Linear 톤 2탭(대시보드+거래내역) MVP로 바닥부터 재작성한다.

**Architecture:** Stage 1에서 백엔드 21개 REST API와 서비스 계층(세션·카드·AI분류·대시보드·그룹/초대코드)을 확정하고 테스트로 고정한다. Stage 2에서 Orca `/orchestration`으로 **Track A (`ledger/mcp.py` + `tests/test_mcp.py` + `docs/be-myagent-guide.md` + `README.md`)**와 **Track B (`frontend/**` + `ledger/static/**`)**를 파일 충돌 없이 병렬 구현한다. Stage 3에서 `astra` 서브에이전트 전체 리뷰와 라이브 서버 통합 검증을 수행한다.

**Tech Stack:** Python 3.14.4, FastAPI 0.165.2, SQLite, Cryptography/Fernet, Letsur AI Gateway, React 19, Vite 8, Tailwind CSS v4, Lucide React, Recharts.

**Spec:** `/home/hwangjang/repos/cardy/docs/superpowers/specs/2026-12-06-cardy-mvp-mcp-design.md`

## Global Constraints

- `main` 브랜치에서 직접 작업한다(별도 백업 브랜치 생성 없음).
- 최종 백엔드 REST API는 정확히 21개(`/api/*`) + 시스템(`/`, `/healthz`) + `/mcp`이다.
- `ledger/account.py`, `ledger/mail.py`, `ledger/filters.py`는 삭제한다.
- 하위 경로 배포(`--root-path /cardy`)를 유지한다: 프론트엔드 `base: "./"`, API 호출 `./api/...`, MCP `/mcp`.
- 기존 SQLite DB 호환: 구 테이블은 건드리지 않되, 구 `group_members` 트리거(`group_activity_*`, `group_filter_drafts_*`)는 `DROP TRIGGER IF EXISTS`로 제거한다.
- 기존 보안 헤더(CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `/api/*` CSRF & `Cache-Control: no-store`)를 유지하고 `/mcp`에는 `Cache-Control: no-store`, `MCP_API_KEY` 헤더 검사, `Origin` 검사를 적용한다.
- MCP 사용자 인증은 순수 `session_token` 전용(공용 데모 계정 fallback 없음)이며 21개 도구 설명은 한국어로 작성한다.
- 프론트엔드에서 `radix-ui`, `class-variance-authority`, `clsx`, `tailwind-merge`, `tw-animate-css`를 제거하고 `recharts`를 추가한다.

## Review Focus

1. **기존 SQLite DB 마이그레이션 중 레거시 트리거 충돌**: 과거 DB에 남아 있는 `group_activity_*`/`group_filter_drafts_*` 트리거가 멤버 참여·탈퇴 시 실패하지 않도록 `migrate_groups`가 이를 안전하게 제거해야 한다 (`Task 1` 테스트).
2. **내보낸 멤버의 초대 코드 재사용 방지 및 멤버 이메일 비공개**: 멤버 내보내기/그룹장 승계 시 `invite_code`가 즉시 `NULL`로 무효화되고, 일반 멤버는 타인 이메일과 초대 코드를 볼 수 없어야 한다 (`Task 1` 테스트).
3. **수동 카테고리 수정 보존**: 취소/별칭 병합 및 규칙/AI 분류 재실행이 `source = 'manual'` 거래를 덮어쓰지 않아야 하며, 삭제한 `filters.py`를 어떤 경로도 import하지 않아야 한다 (`Task 1` 테스트).
4. **MCP Streamable HTTP 프로토콜 호환성 및 보안**: `2025-03-26` 배치 요청과 `2025-06-18` 단일 요청, 잘못된 `MCP-Protocol-Version`(400), 잘못된 `MCP_API_KEY`(401), 만료/로그아웃된 `session_token`(`isError: true`)이 모두 검증되어야 한다 (`Task 2` 테스트).
5. **대시보드 다중 통화 및 환불 음수 카테고리 처리**: 전월 비교 꺾은선 그래프가 `period`/`comparison_period` 경계로 일자를 정렬하고, 파이 차트가 환불 순액(음수) 카테고리에서 깨지지 않고 별도 표시하며, `npm run build && npm run publish:ui`가 `ledger/static/ui-index.html`을 정상 생성해야 한다 (`Task 3` 검증).

---

### Task 1: 백엔드 MVP 21개 API 축소 리팩토링 및 테스트 정비 (Stage 1 — Foundation)

**Files:**
- Delete: `ledger/account.py`, `ledger/mail.py`, `ledger/filters.py`
- Delete obsolete tests: `tests/test_account_settings.py`, `tests/test_filters.py`, `tests/test_group_filter_review.py`, `tests/test_category_impact.py`
- Modify: `ledger/config.py`, `ledger/issuers.py`, `ledger/identity.py`, `ledger/cards.py`, `ledger/categories.py`, `ledger/dashboard.py`, `ledger/groups.py`, `ledger/main.py`, `.env.example`
- Create/Rewrite Tests: `tests/test_mvp_backend.py` (and update `tests/test_app.py`)

**Interfaces:**
- Produces (consumed by Task 2 MCP & Task 3 Frontend):
  - `ledger/config.py`: `Settings.mcp_api_key: str` (`MCP_API_KEY` env var); mail/support fields removed.
  - `ledger/issuers.py`: `Issuer(name, supports_password_only=True, max_history_months=12, request_months=None, help_url="", help_note="")` — 7개 지원 카드사(`0301,0303,0304,0305,0306,0309,0315`)의 공식 아이디/비번 찾기 URL과 안내 문구 포함.
  - `ledger/identity.py`:
    - Service functions usable by both REST and MCP:
      - `register_user(db, email: str, password: str, name: str = "") -> tuple[dict, str]` (returns `(user_dict, session_token)`)
      - `login_user(db, email: str, password: str) -> tuple[dict, str]`
      - `logout_session(db, token: str | None) -> None`
      - `get_user_by_token(db, token: str | None) -> dict | None`
      - `require_user(request: Request) -> dict` (reads cookie)
    - Routes: `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
  - `ledger/cards.py`:
    - `CardService.overview(user_id)` includes `issuers` with `code, name, help_url, help_note`.
    - `CardService.connect(user_id, issuer, username, password)`
    - `CardService.disconnect(user_id, issuer)`
    - `CardService.register(user_id, card_ids)` -> runs synchronous rule classification for imported txns, returns `{ cards, synced_count }` (+ existing compatible keys if helpful).
    - `CardService.unregister(user_id, card_id)` -> returns `{ ok: True, card_id }`.
    - `CardService.refresh(user_id, issuer=None)` -> runs synchronous rule classification, returns `{ refreshed_at, results, synced_count }`.
    - Routes (6): `GET /api/cards`, `POST /api/cards/connections`, `DELETE /api/cards/connections/{issuer}`, `POST /api/cards/register`, `DELETE /api/cards/{card_id}/registration`, `POST /api/cards/refresh`. (`transactions_router` and `discover` removed.)
  - `ledger/categories.py`:
    - `classify_rules_for_user(db, user_id: int, mode: str) -> int` (synchronous rule-based classification via `category_evidence.py`, never overwrites `manual`)
    - `list_category_catalog() -> list[dict]`
    - `set_manual_category(db, user_id: int, mode: str, transaction_id: int, major_id: str | None, minor_id: str | None) -> dict` (updates transaction row only, `source='manual'`, no `filters` import, no merchant rule creation)
    - `category_worker(...)` kept for Letsur LLM background classification of remaining unclassified rows.
    - Alias reconciliation trigger fixed so `source='manual'` is never overwritten by `model`/`rule`.
    - Routes (2): `GET /api/categories`, `PUT /api/transactions/{transaction_id}/category`.
  - `ledger/dashboard.py`:
    - `get_personal_dashboard(db, mode: str, user_id: int, today: date, *, month=None, q="", major_id=None, date_filter=None, limit=100, offset=0) -> dict`
    - `get_group_dashboard(db, mode: str, user_id: int, group_id: int, today: date, *, month=None, q="", major_id=None, date_filter=None, limit=100, offset=0) -> dict` (unconditional full sharing of all group members' transactions in `mode`; omits peer emails; includes `owner_id`, `owner_name`, `period`, `comparison_period`, `totals`, `previous_totals`, `daily`, `comparison_daily`, `categories`, `members`, `transactions`, `total`, `limit`, `offset`)
    - Routes (2): `GET /api/dashboard/personal`, `GET /api/dashboard/groups/{group_id}` (accept `date` and alias `day`).
  - `ledger/groups.py`:
    - `migrate_groups(db)` drops legacy triggers (`group_activity_*`, `group_filter_drafts_*`) and ensures `group_invite_codes` table (`group_id PRIMARY KEY`, `code UNIQUE`, `created_at`).
    - Service functions: `list_user_groups`, `create_user_group`, `get_group_detail`, `issue_invite_code`, `join_group_by_code`, `leave_user_group`, `remove_group_member`.
    - Owner-only `invite_code` and member `email` visibility; `remove_group_member` and owner-transfer in `leave_user_group` invalidate `group_invite_codes` row for that group.
    - Routes (7): `GET /api/groups`, `POST /api/groups`, `GET /api/groups/{group_id}`, `POST /api/groups/{group_id}/invite-code`, `POST /api/groups/join`, `POST /api/groups/{group_id}/leave`, `DELETE /api/groups/{group_id}/members/{user_id}`.
  - `ledger/main.py`: mounts the 5 REST routers (21 routes total), `/`, `/healthz`, `/static`; removes `account`, `mail`, `transactions_router`; keeps `protect_request` middleware and scheduled sync.

- [ ] **Step 1: Delete obsolete modules & legacy tests** (`account.py`, `mail.py`, `filters.py`, and the 4 removed-feature test files; also update remaining test files cleanly or consolidate into `tests/test_app.py` + `tests/test_mvp_backend.py` + keep core `test_cards.py`/`test_categories.py` parts that apply).
- [ ] **Step 2: Write comprehensive MVP backend tests (`tests/test_mvp_backend.py` & updated `tests/test_app.py`)** covering:
  - Exactly 21 `/api/*` routes registered on FastAPI app.
  - Immediate activation on register (no email verification), login/logout/me, shared session token helpers.
  - Card connect (with `help_url`/`help_note` on all 7 issuers), register + immediate rule-based categorization, refresh (`synced_count`), unregister, disconnect.
  - Category list, manual update, alias-merge preserving `manual` category, Letsur background worker still running when configured.
  - Group create, invite code issue/reissue, join by code (normalized hyphens/case), unconditional full sharing in `GET /api/dashboard/groups/{id}`, owner-only email/invite_code visibility, remove member invalidates invite code, owner leave transfers ownership & invalidates invite code, last member leave deletes group.
  - Legacy SQLite DB migration test: pre-create old `group_activity` + `group_filter_drafts` + old triggers, initialize app, verify join/leave succeed without trigger errors.
- [ ] **Step 3: Refactor `ledger/config.py`, `ledger/issuers.py`, `ledger/identity.py`, `ledger/cards.py`, `ledger/categories.py`, `ledger/dashboard.py`, `ledger/groups.py`, `ledger/main.py`, `.env.example`** to implement the exact interfaces above.
- [ ] **Step 4: Run full Python test suite**
  - Run: `/home/hwangjang/repos/cardy/.venv/bin/python -m unittest discover -s tests -v`
  - Expected: Exit 0, 0 failures, 0 errors.
- [ ] **Step 5: Commit Stage 1 backend refactor on `main`**.

---

### Task 2: Streamable HTTP MCP 서버 (`/mcp`) 및 Be My Agent 가이드 구현 (Stage 2 — Parallel Orca Worker A)

**Files (strictly disjoint from Task 3):**
- Create: `ledger/mcp.py`
- Modify: `ledger/main.py` (mount `mcp.router` and apply `Cache-Control: no-store` on `/mcp`)
- Create: `tests/test_mcp.py`
- Create: `docs/be-myagent-guide.md`
- Modify: `README.md`

**Interfaces:**
- Consumes: Task 1 service functions in `ledger/identity.py`, `ledger/cards.py`, `ledger/categories.py`, `ledger/dashboard.py`, `ledger/groups.py`, `ledger/config.py` (`Settings.mcp_api_key`).
- Produces:
  - `ledger/mcp.py`: `router = APIRouter()` handling `POST /mcp`, `GET /mcp` (405), `DELETE /mcp` (204).
  - 21 MCP tools (1:1 with the 21 REST APIs) with clear Korean descriptions and complete JSON Schemas:
    `auth_register`, `auth_login`, `auth_logout`, `auth_me`,
    `cards_list`, `cards_connect`, `cards_disconnect`, `cards_register`, `cards_unregister`, `cards_refresh`,
    `categories_list`, `transaction_update_category`,
    `dashboard_personal`, `dashboard_group`,
    `groups_list`, `groups_create`, `groups_detail`, `groups_create_invite_code`, `groups_join`, `groups_leave`, `groups_remove_member`.
  - Pure `session_token` authentication (no fallback user).
  - `MCP_API_KEY` header verification (`X-MCP-API-Key` or `Authorization: Bearer`) using `hmac.compare_digest`.
  - Streamable HTTP compatibility: `2025-06-18` & `2025-03-26` (including JSON-RPC batch arrays), `MCP-Protocol-Version` validation (`400` on unknown), `Origin` check when present, `Cache-Control: no-store`.

- [ ] **Step 1: Write `tests/test_mcp.py`** testing:
  - `initialize`, `notifications/initialized` (202), `ping`, `GET /mcp` (405), `DELETE /mcp` (204).
  - `MCP-Protocol-Version` valid vs unsupported (400), JSON-RPC batch array (`2025-03-26`).
  - `MCP_API_KEY` enforcement (401 when missing/wrong, 200 with `X-MCP-API-Key` or `Authorization: Bearer`).
  - `tools/list` returns exactly 21 tools, every tool has non-empty Korean description and valid JSON Schema.
  - Full E2E `tools/call` flow: `auth_register` → `auth_me` → `cards_list` (verifies `help_url`) → `cards_connect` (mock) → `cards_register` → `cards_refresh` → `dashboard_personal` (with `limit`/`offset`) → `categories_list` → `transaction_update_category` → `groups_create` → `groups_create_invite_code` → user2 `auth_register` → `groups_join` → `dashboard_group` (sees both users' txns) → `groups_remove_member` (old invite code invalidated) → `groups_leave` → `auth_logout` → subsequent call with revoked token returns `isError: true`.
- [ ] **Step 2: Implement `ledger/mcp.py` and mount in `ledger/main.py`**.
- [ ] **Step 3: Write `docs/be-myagent-guide.md`** (step-by-step External MCP connection setup for `https://hwangjang.com/cardy/mcp`, flow wiring diagram, copy-paste Korean System Prompt including token handling and card issuer password-recovery link guidance) and update `README.md` to reflect the clean MVP + MCP architecture.
- [ ] **Step 4: Run `tests/test_mcp.py` and full backend test suite** (`python -m unittest discover -s tests -v`). Expected: Exit 0, all pass.

---

### Task 3: 프론트엔드 MVP 바닥부터 재작성 (Stage 2 — Parallel Orca Worker B)

**Files (strictly disjoint from Task 2):**
- Modify: `frontend/package.json` (remove `radix-ui`, `class-variance-authority`, `clsx`, `tailwind-merge`, `tw-animate-css`; add `recharts`; run `npm install`)
- Delete: all 75 legacy files under `frontend/src/`
- Create (~12 clean files, target ~1,800–2,400 LOC total):
  - `frontend/src/main.jsx`
  - `frontend/src/index.css`
  - `frontend/src/api.js` (21 API functions calling `./api/...`)
  - `frontend/src/format.js` (KRW/currency formatting, YYYY-MM month math, cumulative series builder using `period`/`comparison_period`)
  - `frontend/src/App.jsx` (session bootstrap, Notion·Linear slim sidebar `240px` + mobile drawer, routing across `ledger`, `group/:id`, `cards`, `groups`)
  - `frontend/src/pages/AuthPage.jsx` (clean login/register card)
  - `frontend/src/pages/LedgerPage.jsx` (shared personal/group 2-tab view: MonthStepper + `[대시보드 | 거래내역]`, KPIs, group member totals, calendar day selection panel)
  - `frontend/src/pages/CardsPage.jsx` (7-issuer connect form with official ID/PW recovery link, connected issuers with disconnect, card registration checkboxes + save, manual refresh)
  - `frontend/src/pages/GroupsPage.jsx` (create group, join via invite code with full-sharing notice, member list, owner-only invite code issue/copy & remove member, leave group, jump to group ledger)
  - `frontend/src/components/SpendingLineChart.jsx` (Recharts cumulative comparison LineChart: current month vs previous month)
  - `frontend/src/components/CategoryPieChart.jsx` (Recharts category Donut/PieChart + legend + separate display for net-refund negative categories)
  - `frontend/src/components/SpendingCalendar.jsx` (monthly calendar grid with per-day totals and click-to-inspect day transactions)
  - `frontend/src/components/TransactionsList.jsx` (search + major category filter + table with inline major/minor category dropdowns)
- Rebuild & publish static assets into `ledger/static/` via `npm --prefix frontend run build && npm --prefix frontend run publish:ui`.

**Interfaces:**
- Consumes: Task 1's 21 REST APIs under `./api/...` (preserving `--root-path /cardy` relative paths).
- Produces: Built production UI published to `ledger/static/ui-index.html` and `ledger/static/ui/*`.

- [ ] **Step 1: Clean `frontend/package.json` dependencies (`recharts` added, Radix/CVA removed) and clear old `frontend/src/`**.
- [ ] **Step 2: Implement `api.js`, `format.js`, `index.css`, `main.jsx`, `App.jsx`**.
- [ ] **Step 3: Implement `AuthPage.jsx`, `CardsPage.jsx`, `GroupsPage.jsx`**.
- [ ] **Step 4: Implement `LedgerPage.jsx` and the 4 chart/ledger components (`SpendingLineChart.jsx`, `CategoryPieChart.jsx`, `SpendingCalendar.jsx`, `TransactionsList.jsx`)**.
- [ ] **Step 5: Verify build & publish**:
  - Run: `npm --prefix /home/hwangjang/repos/cardy/frontend run build && npm --prefix /home/hwangjang/repos/cardy/frontend run publish:ui`
  - Expected: Exit 0, `ledger/static/ui-index.html` updated, total `frontend/src` LOC concise (~1,500–2,500 lines across ~12–13 files).

---

### Task 4: `astra` 서브에이전트 전체 리뷰, 수정, 및 라이브 서버 통합 검증 (Stage 3 — Verification)

- [ ] **Step 1: Dispatch `astra` subagent (read-only)** to review the full diff across `ledger/`, `frontend/src/`, `tests/`, and `docs/be-myagent-guide.md` for security, contract mismatches, edge cases, and dead code.
- [ ] **Step 2: Fix any confirmed findings** and re-run affected checks.
- [ ] **Step 3: Full fresh verification**:
  - Backend + MCP tests: `/home/hwangjang/repos/cardy/.venv/bin/python -m unittest discover -s tests -v`
  - Frontend production build + publish: `npm --prefix frontend run build && npm --prefix frontend run publish:ui`
  - Live Uvicorn smoke test with `--root-path /cardy` and `MCP_API_KEY`: verify `GET /cardy/` (200 HTML + assets 200), `GET /cardy/healthz`, REST register/login/connect/register-card/dashboard/group-join flow, and `POST /cardy/mcp` `initialize` + `tools/list` (21 tools) + `tools/call`!
- [ ] **Step 4: Clean git commit on `main` and present a concise walkthrough of every file & metric to the user**.
