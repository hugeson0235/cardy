# Chat Image Attachments, Historical FX Conversion & Manual Transactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add image attachments to Cardy Agent chat (UI + `/api/chat` → Be My Agent `files`), convert foreign-currency transactions to KRW (issuer/explicit KRW amount first, otherwise payment-date exchange rate with original FX metadata), and add backend-and-MCP-only manual transaction creation/deletion without any frontend manual-entry UI.

**Architecture:** Introduce a dedicated SQLite-cached `ledger/fx.py` service (Frankfurter primary, `@fawazahmed0/currency-api` fallback) wired into both CODEF sync (`ledger/codef.py`, `ledger/cards.py`) and manual transaction endpoints/MCP tools (`ledger/cards.py`, `ledger/mcp.py`). Extend `ledger/chat.py` and the shared shadcn AI Elements chat UI (`ChatProvider`, `ChatBody`, `ChatThread`) with validated image attachments forwarded via Be My Agent's JSON `files` schema, and render read-only original FX metadata in `transaction-details.tsx`.

**Tech Stack:** Python 3.11+, FastAPI, SQLite, httpx, Pydantic v2, React 19, TypeScript, Vite 8, Tailwind CSS v4, shadcn/ui + shadcn AI Elements (`attachment`, `input-group`, `message`, `bubble`).

**Spec:** `docs/superpowers/specs/2026-12-07-chat-images-fx-manual-tx-design.md`

## Global Constraints

- **No frontend manual-transaction UI:** Manual transaction creation and deletion exist strictly in Backend REST API and MCP tools; no button, form, or modal for manual transaction entry may be added to `frontend/`.
- **KRW priority for foreign currency:** Always use issuer `resKRWAmt` or explicit `krw_amount` first; only fetch historical payment-date exchange rates when no KRW amount is provided.
- **Official shadcn/ui only & Vite bundle budget:** Install official `attachment` from shadcn registry; `npm run typecheck` and `npm run build` must succeed with zero warnings and every JS chunk `< 500 kB`.
- **CSP preservation:** Keep `img-src 'self' data:` unchanged; use `data:` URLs for client-side image previews and Base64 transfer.
- **Image attachment limits:** Only `image/jpeg`, `image/png`, `image/webp`, `image/gif`; max 4 images per message; max 5 MiB per image (15 MiB total); verify magic bytes server-side.
- **Non-breaking SQLite migration:** Migrate `transactions`, `card_reversals`, and `fx_rates` with `CREATE TABLE IF NOT EXISTS` / `ALTER TABLE ADD COLUMN` only (never recreate `transactions`).
- **Sync resilience:** FX API failures during CODEF sync must never abort or fail card sync; leave the approval in its original currency and continue.
- **Mobile & theme fidelity:** 0px horizontal overflow at 390px viewport, light and dark themes verified in Chromium, zero console or CSP errors.

## Review Focus

1. **Duplicate/reversal breakage after FX conversion:** Re-syncing a foreign approval or matching a foreign reversal against a converted KRW transaction must not duplicate rows or fail to cancel; fingerprint and reversal matching must anchor on original currency and original amount.
2. **Weekend/holiday & non-ECB currencies:** Foreign charges on Sundays or in currencies Frankfurter does not publish (e.g., `TWD`, `VND`) must seamlessly resolve via prior business day or `@fawazahmed0/currency-api` fallback without crashing.
3. **Hidden manual card leakage:** The virtual `issuer="manual"` card must never appear in `GET /api/cards`, must never be picked up by `cards_refresh` or `run_due_syncs`, and `cards_disconnect`/`cards_unregister` must reject it, while `dashboard_personal` and `dashboard_group` include its transactions seamlessly.
4. **Spoofed or oversized chat images:** Non-image payloads disguised with `mime_type="image/png"`, oversized Base64 strings (>5 MiB), or empty messages without images must be rejected with clear Korean 422/413 errors before contacting Be My Agent.
5. **Floating ↔ fullscreen attachment persistence:** Attaching an image in the floating widget, maximizing to `#/chat`, sending, and minimizing back must preserve both pending attachments (before send) and sent thumbnails (after send) with zero CSP violations.

---

### Task 1: Historical FX Conversion Service (`ledger/fx.py`)

**Files:**
- Create: `ledger/fx.py`
- Test: `tests/test_fx.py`

**Interfaces:**
- Consumes: `ledger.db.Database`, `ledger.codef.Approval`, `ledger.codef._ZERO_DECIMAL`, `ledger.codef._THREE_DECIMAL`
- Produces:
  - `ledger.fx.SCHEMA: str` (`fx_rates` table DDL)
  - `ledger.fx.FxError(Exception)`
  - `ledger.fx.FxQuote(currency: str, requested_date: str, rate_date: str, rate: Decimal, source: str)`
  - `ledger.fx.currency_places(currency: str) -> int`
  - `ledger.fx.to_krw_minor(amount_minor: int, currency: str, rate: Decimal) -> int`
  - `ledger.fx.FxService(db: Database, *, timeout: float = 10.0, transport: httpx.BaseTransport | None = None, enabled: bool = True)`
    - `get_rate(currency: str, on: date) -> FxQuote`
    - `convert_approval(approval: Approval) -> Approval`
    - `convert_approvals(approvals: list[Approval]) -> list[Approval]`
    - `backfill_foreign_transactions() -> int`

- [ ] **Step 1: Write failing unit tests in `tests/test_fx.py`**

```python
class FxServiceTest(unittest.TestCase):
    def test_frankfurter_historical_rate_cached_in_sqlite(self):
        # Mock transport serving Frankfurter 2026-11-20 USD->KRW=1339.44; assert 2nd call hits SQLite cache (request count == 1).
    def test_fallback_to_currency_api_for_twd_and_vnd(self):
        # Mock transport returning 404 from Frankfurter for TWD and 200 from jsdelivr currency-api; assert rate resolved & cached with source="currency_api".
    def test_weekend_rolls_back_to_prior_business_day_on_fallback(self):
        # Mock transport returning 404 on Sunday then 200 on Friday; assert rate_date == Friday ISO date.
    def test_to_krw_minor_handles_zero_two_and_three_decimal_currencies(self):
        # USD 1250 ($12.50) * 1339.44 -> 16743; JPY 1500 * 9.12 -> 13680; KWD 1000 (1.000) * 4300 -> 4300.
    def test_convert_approval_preserves_original_when_fx_unavailable(self):
        # Mock transport raising httpx.ConnectError; assert convert_approval returns original USD Approval untouched (no exception).
    def test_backfill_foreign_transactions_updates_existing_rows(self):
        # Insert an existing USD transaction row, run backfill_foreign_transactions(), assert currency=="KRW", original_currency=="USD", original_amount_minor preserved.
```

- [ ] **Step 2: Run test to verify it fails**

Run: `/home/hwangjang/repos/cardy/.venv/bin/python -m unittest tests.test_fx -v`
Expected: FAIL (`ModuleNotFoundError: No module named 'ledger.fx'`)

- [ ] **Step 3: Implement `ledger/fx.py`**

Implement `SCHEMA`, `FxError`, `FxQuote`, `currency_places`, `to_krw_minor`, and `FxService` using `httpx.Client(timeout=timeout, transport=transport, follow_redirects=False)`:
- Primary URL: `https://api.frankfurter.dev/v1/{day}?base={cur}&symbols=KRW`
- Fallback URL: `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@{day}/v1/currencies/{cur_lower}.min.json` (stepping back up to 7 days on 404)
- Cache hit/write in `fx_rates` table via `self.db.read()` / `self.db.write()`.
- `convert_approval` converts `amount_minor` and `net_minor` proportionally/consistently while setting `original_currency`, `original_amount_minor`, `fx_rate`, `fx_rate_date`, `fx_source`.

- [ ] **Step 4: Run test to verify it passes**

Run: `/home/hwangjang/repos/cardy/.venv/bin/python -m unittest tests.test_fx -v`
Expected: PASS (all tests in `tests/test_fx.py`)

---

### Task 2: CODEF `resKRWAmt` Priority, Foreign Reversal Integrity & DB Migration

**Files:**
- Modify: `ledger/codef.py:49-192`
- Modify: `ledger/cards.py:69-151`, `206-232`, `573-612`, `667-890`
- Modify: `ledger/dashboard.py:144-160`, `249-258`
- Modify: `ledger/main.py:44-54`
- Test: `tests/test_cards.py`, `tests/test_fx.py`

**Interfaces:**
- Consumes: `ledger.fx.SCHEMA`, `ledger.fx.FxService`, `ledger.fx.currency_places`
- Produces:
  - Extended `Approval` fields: `original_currency: str | None = None`, `original_amount_minor: int | None = None`, `fx_rate: float | None = None`, `fx_rate_date: str | None = None`, `fx_source: str = ""`
  - Migrated columns on `transactions` (`original_currency`, `original_amount_minor`, `fx_rate`, `fx_rate_date`, `fx_source`, `entry_source`) and `card_reversals` (`original_currency`, `original_amount_minor`)
  - `CardService(..., fx_service: FxService | None = None)`
  - Dashboard transaction items include `original_currency`, `original_amount_minor`, `fx_rate`, `fx_rate_date`, `fx_source`, `entry_source`

- [ ] **Step 1: Write failing tests for CODEF FX priority, deduplication, and reversal matching**

Add tests in `tests/test_fx.py`:
```python
def test_parse_approval_prefers_resKRWAmt_over_foreign_currency():
    # record with resAccountCurrency="USD", resUsedAmount="12.50", resKRWAmt="16900"
    # assert approval.currency == "KRW", approval.amount_minor == 16900,
    # approval.original_currency == "USD", approval.original_amount_minor == 1250, approval.fx_source == "issuer"

def test_sync_converts_foreign_approval_without_krw_amt_and_matches_reversal_without_duplicates():
    # Sync USD approval (no resKRWAmt) -> stored as KRW with fx_source="frankfurter", original_currency="USD", original_amount_minor=1250.
    # Re-sync same approval -> synced_count == 0 (no duplicate).
    # Sync matching USD cancellation reversal -> transaction status == "canceled", net_minor == 0.
```

- [ ] **Step 2: Run test to verify it fails**

Run: `/home/hwangjang/repos/cardy/.venv/bin/python -m unittest tests.test_fx -v`
Expected: FAIL

- [ ] **Step 3: Implement `Approval` extensions, `parse_approval` `resKRWAmt` priority, schema migration, FX conversion in `CardService._sync`, and dashboard fields**

- In `ledger/codef.py`: add optional FX fields to `Approval`; update `parse_approval` so foreign approvals with valid `resKRWAmt` immediately record KRW with `fx_source="issuer"` and preserve `original_currency` + `original_amount_minor` + implied `fx_rate` + `fx_rate_date`.
- In `ledger/cards.py`:
  - Add new columns to `SCHEMA` and `migrate_cards` (`ALTER TABLE` checks via `PRAGMA table_info`).
  - Update `_approval_fingerprint` to anchor on `(original_currency or currency)` and `(original_amount_minor if original_amount_minor is not None else amount_minor)`.
  - Call `self.fx_service.convert_approvals(approvals)` inside `_sync` BEFORE opening `self.db.write()`.
  - Persist FX columns in `_insert_transaction` and `card_reversals`, and update `_match_reversal` to compare `COALESCE(original_currency, currency)` and original amount when present.
- In `ledger/dashboard.py`: select and expose `original_currency`, `original_amount_minor`, `fx_rate`, `fx_rate_date`, `fx_source`, `entry_source` on every transaction dict.
- In `ledger/main.py`: include `fx.SCHEMA` in `db.initialize(...)`, instantiate `FxService(db)` on `app.state.fx_service`, pass into `CardService`, and run non-fatal background/startup backfill (`fx_service.backfill_foreign_transactions()`) safely when not disabled.

- [ ] **Step 4: Run full backend test suite to verify zero regressions**

Run: `/home/hwangjang/repos/cardy/.venv/bin/python -m unittest discover -s tests -q`
Expected: PASS (all existing + new tests pass)

---

### Task 3: Manual Transaction REST API & MCP Tools (Backend/MCP Only)

**Files:**
- Modify: `ledger/issuers.py` (add `MANUAL_ISSUER = "manual"`, `MANUAL_ISSUER_NAME = "직접 입력"`, keep excluded from `PASSWORD_ISSUERS`)
- Modify: `ledger/cards.py` (add `create_manual_transaction`, `delete_manual_transaction`, hide `issuer == 'manual'` from `overview`/`disconnect`/`unregister`, add `transactions_router` for `POST /api/transactions` and `DELETE /api/transactions/{transaction_id}`)
- Modify: `ledger/main.py` (include `cards.transactions_router`)
- Modify: `ledger/mcp.py` (add `transaction_create`, `transaction_delete` → 23 tools)
- Modify: `tests/test_mvp_backend.py` (update `API_ROUTES` from 24 to 26)
- Modify: `tests/test_mcp.py` (update expected tool count/set to 23 & test `transaction_create` + `transaction_delete`)
- Create: `tests/test_manual_transactions.py`

**Interfaces:**
- Consumes: `ledger.fx.FxService`, `ledger.categories.set_manual_category`, `ledger.categories.classify_rules_for_user`
- Produces:
  - REST `POST /api/transactions` (201) — body: `occurred_on`, `merchant`, `amount` (decimal/int/str), `currency="KRW"`, `krw_amount?`, `occurred_at=""`, `card_id?`, `kind="purchase"`, `major_id?`, `minor_id?` → returns `{"transaction": {...}}`
  - REST `DELETE /api/transactions/{transaction_id}` (200) → returns `{"ok": True, "transaction_id": id}`
  - MCP `transaction_create` (takes `session_token` + same fields)
  - MCP `transaction_delete` (takes `session_token`, `transaction_id`)

- [ ] **Step 1: Write failing tests in `tests/test_manual_transactions.py`**

```python
class ManualTransactionsTest(unittest.TestCase):
    def test_create_krw_manual_transaction_uses_hidden_manual_card_and_appears_in_dashboard(self):
        # POST /api/transactions -> 201, appears in GET /api/dashboard/personal with issuer_name=="직접 입력", entry_source=="manual".
        # Assert GET /api/cards does NOT expose the hidden manual card.
    def test_create_foreign_manual_transaction_prefers_krw_amount_else_uses_fx_rate(self):
        # Case A: currency="USD", amount="20.00", krw_amount=27500 -> stored as KRW 27500, fx_source="manual", original_currency="USD", original_amount_minor=2000.
        # Case B: currency="USD", amount="12.50" (no krw_amount) -> calls fx_service for occurred_on -> stored as KRW 16743, fx_source="frankfurter".
    def test_create_manual_transaction_with_explicit_card_and_category_and_group_visibility(self):
        # Explicit card_id belonging to user succeeds; another user's card_id returns 404.
        # Specified major_id/minor_id saves immediately as category_source="manual"; group dashboard shows it.
    def test_delete_manual_transaction_blocks_synced_transactions_and_other_users(self):
        # Deleting own manual tx -> 200 & removed from dashboard.
        # Deleting own CODEF-synced tx -> 400. Deleting another user's tx -> 404.
    def test_mcp_transaction_create_and_delete_round_trip(self):
        # Call tools/call transaction_create and transaction_delete via POST /mcp with valid session_token.
```

- [ ] **Step 2: Run test to verify it fails**

Run: `/home/hwangjang/repos/cardy/.venv/bin/python -m unittest tests.test_manual_transactions -v`
Expected: FAIL

- [ ] **Step 3: Implement manual transaction service, REST endpoints, and MCP tools**

- In `ledger/cards.py`:
  - Filter `AND issuer != 'manual'` in `overview()` and reject `issuer == 'manual'` in `disconnect()` / `unregister()`.
  - Implement `_ensure_manual_card(connection, user_id)` returning/creating `(user_id, mode, 'manual', '직접 입력', '', 'manual', encrypted('manual'), 1, registered=1, available=0)`.
  - Implement `create_manual_transaction` and `delete_manual_transaction` on `CardService` + `transactions_router` (`POST /api/transactions`, `DELETE /api/transactions/{transaction_id}`).
  - In `dashboard.py`: resolve `issuer == 'manual'` label to `"직접 입력"`.
- In `ledger/main.py`: register `cards.transactions_router`.
- In `ledger/mcp.py`: add `TransactionCreateInput`, `TransactionDeleteInput`, and register `transaction_create` & `transaction_delete` in `TOOLS` and `_run_tool`.
- Update `tests/test_mvp_backend.py` and `tests/test_mcp.py` for 26 REST routes and 23 MCP tools.

- [ ] **Step 4: Run tests to verify all pass**

Run: `/home/hwangjang/repos/cardy/.venv/bin/python -m unittest discover -s tests -q`
Expected: PASS

---

### Task 4: Chat Photo Attachment Backend (`ledger/chat.py`)

**Files:**
- Modify: `ledger/chat.py:35-288`
- Modify: `tests/test_chat.py`

**Interfaces:**
- Consumes: `ChatMessageRequest`, `ChatSessionStore`
- Produces:
  - `ChatImage(filename: str, mime_type: Literal["image/jpeg", "image/png", "image/webp", "image/gif"], data_base64: str)`
  - `ChatMessageRequest(message: str = "", conversation_id: str | None = None, context: ChatContext | None = None, images: list[ChatImage] = [])`
  - Be My Agent JSON payload includes `"files": [{"filename", "mime_type", "data_base64"}]` whenever `images` is non-empty.

- [ ] **Step 1: Write failing tests in `tests/test_chat.py`**

```python
def test_chat_forwards_validated_images_to_bma_files_payload(self):
    # Send valid 1x1 PNG base64 with empty message -> 200, mock BMA receives JSON body with files=[{filename, mime_type="image/png", data_base64}] and default Korean prompt in input_value.
def test_chat_rejects_spoofed_magic_bytes_oversized_and_too_many_images(self):
    # Spoofed text bytes with mime_type="image/png" -> 422.
    # >5 MiB image -> 413.
    # >4 images -> 422.
    # Empty message AND empty images -> 422.
```

- [ ] **Step 2: Run test to verify it fails**

Run: `/home/hwangjang/repos/cardy/.venv/bin/python -m unittest tests.test_chat -v`
Expected: FAIL

- [ ] **Step 3: Implement image validation & `files` forwarding in `ledger/chat.py`**

- Validate Base64 decoding (`binascii.Error`), size (`<= 5 * 1024 * 1024` per file, `<= 15 * 1024 * 1024` total → HTTP 413), magic bytes (`\xff\xd8\xff` JPEG, `\x89PNG\r\n\x1a\n` PNG, `RIFF`+`WEBP` WebP, `GIF87a`/`GIF89a` GIF → HTTP 422), and sanitize filenames.
- Include `"files"` in Be My Agent POST JSON body when images are present; reflect attachment count in `_format_input` and fall back to `"첨부한 이미지를 확인해 주세요."` when `message` is blank.

- [ ] **Step 4: Run tests to verify all pass**

Run: `/home/hwangjang/repos/cardy/.venv/bin/python -m unittest tests.test_chat -v`
Expected: PASS

---

### Task 5: Frontend Photo Attachment UI (Official shadcn AI Elements) & Read-Only FX Detail Display

**Files:**
- Create (via official shadcn CLI): `frontend/src/components/ui/attachment.tsx`
- Modify: `frontend/src/lib/api.ts` (add `ChatImagePayload`, extend `ChatRequest` & `Transaction` FX/entry fields)
- Modify: `frontend/src/hooks/use-chat.tsx` (add `ChatAttachment`, `attachments`, `addAttachments`, `removeAttachment`, include `images` on `ChatMessage` & retry prompt, preserve across maximize/minimize)
- Modify: `frontend/src/components/chat/chat-body.tsx` (attach button `ImagePlusIcon`, hidden file `<input>`, paste/drop handlers, `Attachment` preview chips inside `InputGroupAddon align="block-start"`, allow image-only submit)
- Modify: `frontend/src/components/chat/chat-thread.tsx` (render sent image thumbnails inside user `Bubble`)
- Modify: `frontend/src/components/ledger/transaction-details.tsx` (read-only `원래 외화` + `환율 기준` rows when `item.original_currency` is set; **zero manual transaction creation controls**)
- Modify: `docs/be-myagent-guide.md`, `README.md` (document 23 MCP tools including `transaction_create`/`transaction_delete`, 26 REST APIs, FX conversion rule, and Builder `파일 첨부` toggle)

**Interfaces:**
- Consumes: Task 2 (`Transaction` FX fields), Task 4 (`POST /api/chat` `images` array)
- Produces: Complete chat image attachment UX + read-only FX transaction detail rows

- [ ] **Step 1: Install official shadcn AI Elements `attachment` component**

Run: `cd /home/hwangjang/repos/cardy/frontend && npx shadcn@latest add attachment --yes`
Verify `frontend/src/components/ui/attachment.tsx` is created cleanly and passes `npm run typecheck`.

- [ ] **Step 2: Update `api.ts`, `use-chat.tsx`, `chat-body.tsx`, `chat-thread.tsx`, and `transaction-details.tsx`**

- `api.ts`: add `ChatImagePayload` (`filename`, `mime_type`, `data_base64`), optional `images?: ChatImagePayload[]` on `ChatRequest`, and optional read-only FX fields (`original_currency`, `original_amount_minor`, `fx_rate`, `fx_rate_date`, `fx_source`, `entry_source`) on `Transaction`. (Do NOT add manual transaction UI functions/forms!)
- `use-chat.tsx`: manage `attachments` (`id`, `filename`, `mime_type`, `data_base64`, `previewUrl`, `size`), validate MIME/4-file/5 MiB limits with Korean `sonner` toasts, keep `attachments` across floating ↔ fullscreen navigation, send `images` to `sendChatMessage`, render in `messages`, clear on send/reset.
- `chat-body.tsx`: add `InputGroupAddon align="block-start"` rendering official `<Attachment size="sm">` chips with `<AttachmentMedia>` image thumbnail + `<AttachmentTitle>` + `<AttachmentAction>` remove `X`; add `<InputGroupButton>` (`ImagePlusIcon`, `aria-label="사진 첨부"`) in `InputGroupAddon align="block-end"` triggering hidden file input; support clipboard paste & drag-drop of images; enable submit when `draft.trim() || attachments.length > 0`.
- `chat-thread.tsx`: when `msg.images?.length`, render crisp rounded thumbnail `<img>` previews inside the user's `Bubble` above optional `msg.text`.
- `transaction-details.tsx`: when `item.original_currency && item.original_amount_minor != null`, show read-only `<Detail label="원래 외화" ...>` and `<Detail label="환율 기준" ...>` (distinguishing `"카드사 원화 기준"`, `"직접 입력 원화 기준"`, and `"YYYY-MM-DD 환율 ₩..."`).

- [ ] **Step 3: Update `docs/be-myagent-guide.md` and `README.md`**

Update route/tool counts (26 REST APIs, 23 MCP tools), add `transaction_create` & `transaction_delete` to MCP tables and recommended Builder system prompt (including receipt image → foreign currency → `transaction_create` guidance and flipping `파일 첨부` ON in the `채팅 입력` node).

- [ ] **Step 4: Run full verification (backend tests, frontend typecheck & build, isolated Chromium E2E + screenshot inspection)**

Run:
1. `/home/hwangjang/repos/cardy/.venv/bin/python -m unittest discover -s tests -q` → all tests pass (`OK`)
2. `cd /home/hwangjang/repos/cardy/frontend && npm run typecheck && npm run build` → exit 0, zero warnings, all JS chunks `< 500 kB`
3. Isolated Chromium E2E script verifying:
   - Attaching a PNG image in floating chat → thumbnail preview visible → Maximize to `#/chat` preserves pending attachment → Send image + prompt → Mock BMA receives `files[0]` and calls real MCP `transaction_create` with USD foreign currency → Dashboard refreshes automatically showing the KRW-converted amount in summary/chart/table → Opening transaction details drawer displays read-only `원래 외화` + `환율 기준` → Zero manual-transaction entry button exists in UI → Light + Dark + Mobile 390px 0px overflow & 0 console/CSP errors → Visually inspect screenshots!

- [ ] **Step 5: Commit on feature branch, merge `--no-ff` to `main`, and push**

```bash
git checkout -b feat/chat-images-fx-manual-tx
git add ...
git commit -m "feat: add chat image attachments, payment-date FX conversion, and agent-only manual transactions"
git checkout main
git merge --no-ff feat/chat-images-fx-manual-tx -m "Merge branch 'feat/chat-images-fx-manual-tx'"
git push origin main
```


---

### Task 6: Notion 10-Color Theme Palette Selector

**Files:**
- Modify: `frontend/src/index.css` (add scoped `:root[data-palette="..."]` and `.dark[data-palette="..."]` tokens for Notion's 10 colors: `default`, `gray`, `brown`, `orange`, `yellow`, `green`, `blue`, `purple`, `pink`, `red`)
- Modify: `frontend/src/hooks/use-theme.tsx` (add `palette`, `setPalette`, `PALETTES`, persist `cardy-palette` in `localStorage`, apply in `initializeTheme()`)
- Modify: `frontend/src/components/site-header.tsx` (add official shadcn `DropdownMenu` palette picker button with `Palette` icon next to light/dark toggle; show swatch + Korean name + check indicator)

- [ ] **Step 1: Add Notion 10-color CSS variable overrides in `frontend/src/index.css`**

Define `--primary`, `--primary-foreground`, `--ring`, `--sidebar-primary`, `--sidebar-primary-foreground`, `--sidebar-accent`, `--sidebar-accent-foreground`, `--chart-current`, `--heat-1..4`, and `--heat-1..4-foreground` for each of the 9 non-default Notion palettes in both light and dark modes (preserving the 12-color category donut tokens `--chart-1..12`). Default palette stays `default` (monochrome).

- [ ] **Step 2: Extend `use-theme.tsx` and add header picker in `site-header.tsx`**

Persist `cardy-palette` in `localStorage`, sync across tabs via `storage` event, and render a compact shadcn `DropdownMenuRadioGroup` with color swatches in `SiteHeader` without touching refresh buttons.

- [ ] **Step 3: Verify typecheck, build, and Chromium light/dark + Notion Blue/Green/Purple switching**

Verify 0 console errors, 0 mobile overflow at 390px, and inspect screenshots of Notion Blue & Default themes.
