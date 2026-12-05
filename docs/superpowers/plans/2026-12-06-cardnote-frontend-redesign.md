# CardNote Frontend Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the entire CardNote (`카드노트`) frontend from scratch on branch `redesign/swiss-ledger` in an Architectural Light (Swiss / Institutional Ledger) visual system with Focused Option B UX elevations while maintaining 100% FastAPI API, routing, security, accessibility, and card-asset parity with `main` (`7130cc0`).

**Architecture:** Modular React 19 (`.js`/`.jsx`) application organized into `src/styles/`, `src/core/`, `src/ui/`, and `src/features/{auth,ledger,groups,cards,settings}/`, styled via one Tailwind CSS v4 `@theme` design-token sheet and purpose-built `radix-ui` primitives (`Modal`, right-side `Drawer` / mobile bottom sheet, `MonthStepper` Popover, `SegmentedControl`, `232px` `AppShell` sidebar). Pure data/routing/filter/trend logic lives in testable `src/core/` modules with Node built-in `node --test` suites; all screens talk directly to existing `./api/` endpoints with zero backend modifications.

**Tech Stack:** React 19.3.1, Vite 8.4.0, Tailwind CSS 4.3.5 (`@tailwindcss/vite`), `radix-ui` 1.8.1 (`Dialog`, `Popover`, `Tabs`), `lucide-react` 0.577.0, `class-variance-authority` 0.7.1, `clsx` 2.1.1, `tailwind-merge` 3.7.1, `@fontsource-variable/noto-sans-kr` 5.3.1.

**Spec:** `docs/superpowers/specs/2026-12-06-cardnote-frontend-redesign-design.md`

---

## Global Constraints

- **Backend untouched:** Never modify `ledger/*.py`, SQLite schemas, or Python tests (`tests/`).
- **Live deployment untouched until approval:** Live `hwangjang.com/agent/` serves directly from `ledger/static/`. Do **not** run `publish-ui.mjs` or overwrite `ledger/static/ui-index.html` during branch implementation/verification; test `frontend/dist/` against an isolated temporary FastAPI process and temp SQLite DB.
- **Zero new npm dependencies:** Use only packages already in `frontend/package.json`. Run Node via `NODE=/srv/hwangjang_agent/ledger/.venv/lib/python3.14/site-packages/playwright/driver/node` (Vite build: `"$NODE" node_modules/vite/bin/vite.js build`; unit tests: `"$NODE" --test ...`).
- **CSP & subpath safety:** Self-hosted `Noto Sans KR Variable` only; zero external CDNs or image URLs; keep `base: "./"`, `./api/`, `./static/brand/`, and `#/...` hash routing compatible with `/agent/` subpath deployment.
- **Swiss Architectural Light & `gemini-frontend-design` discipline:** Tokens `#F7F8FA` canvas, `#FFFFFF` surface, `#F1F4F8` subtle, `#E2E6ED` hairline border, `#CBD3DF` strong border, `#0F172A` primary ink, `#475569` secondary ink, `#64748B` tertiary ink, `#0F3D5E` accent (`#0B2D46` hover, `#EDF3F8` soft), `#0F766E` positive, `#B91C1C` negative, `#92400E`/`#FEF7EC`/`#F5DEC0` semantic review amber. Single font family with `tabular-nums`, 3 body sizes (`16px` heading / `14px` body / `13px` meta; zero `< 13px` above the fold; `24px` `<h1>`, `38px` KPI, `17px` brand exempt). Zero eyebrow kickers, zero decorative non-interactive chips/badges, zero nested card-in-card cages, zero em-dashes in UI prose, zero `transition: all`, full `prefers-reduced-motion: reduce`.
- **Card asset licensing (`docs/card-assets.md`):** Uniform white plaques behind approved issuer wordmarks (`0301`, `0303`, `0304`, `0305`, `0306`, `0309`), `JB카드` typography fallback for `0315`, `nh-culture-nuri-2017.gif` ONLY for exact normalized alias matches of NH 문화누리카드 with `2017년 카드 디자인 · 한국문화예술위원회` credit, CardNote fallback plate for all other cards.
- **Evergreen browsers:** Chrome/Edge 111+, Safari/iOS Safari 16.4+, Firefox 128+. Visual verification uses `/srv/hwangjang_agent/ledger/.venv/bin/python` Playwright launching `/snap/bin/chromium` at `1440×900`, `1280×800`, and `390×844`.

## Review Focus

1. **Adversarial & legacy URL/hash inputs:** Invalid dates (`2026-02-30`), open-redirect `next` values (`https://evil.com`, `//evil.com`, `> 2048` chars), conflicting `card` + `cards`, `months=3` without `q`, legacy `#transactions`/`#groups`, and outer `?invite=` forwarded through `/verify/{token}` must normalize safely without throwing or leaking redirects. *(Pinned in Task 1 tests.)*
2. **Zero-spend or refund-heavy months with prior-period `category_changes`:** When `data.total === 0` (or net spend is `<= 0`) while `category_changes` has prior-period entries for the selected currency, the category insight section must still render those deltas with explicit denominator guidance rather than disappearing or dividing by zero. *(Pinned in Task 1 tests & Task 4.)*
3. **Amount-sorted transaction list grouping:** Sorting by `amount_high` or `amount_low` must suppress date-group headers and show inline dates per row so consecutive dates never repeat awkwardly, while chronological sorts (`""`, `oldest`) keep date dividers. *(Pinned in Task 1 tests & Task 4.)*
4. **Cross-browser `MonthStepper` bounds & year navigation:** Stepping below `0001-01` or above `9999-12` must clamp safely without NaN/wraparound, and selecting a month via the Radix Popover grid must update without depending on native `<input type="month">`. *(Pinned in Task 2 tests.)*
5. **Group tab revocation & local-state sharing preview isolation:** Switching back to `공유 장부` must invalidate stale ledger rows and wait for fresh server data, `401/403/404` must immediately clear cached room state, and opening a transaction preview inside `SharingWorkbench` must stay in local `privateId` state without changing `location.hash` or discarding unfinished prompt drafts. *(Pinned in Task 5 tests & Task 7 E2E.)*

---

## File Structure Map

| Directory / File | Responsibility |
| --- | --- |
| `frontend/src/core/` | Pure API client, routing, filter parsing/serialization, session/history/multi-tab sync & `useApiQuery`, card asset matching, cumulative trend builder, category/sort helpers, and `node --test` suites |
| `frontend/src/styles/theme.css` | Single Tailwind v4 `@theme` design-token sheet, typography/tabular-nums defaults, focus rings, reduced-motion rules |
| `frontend/src/ui/` | Reusable Swiss primitives: `cn`, `Brand`, `Button`, `Modal`, `Drawer`, `SegmentedControl`, `MonthStepper`, `Feedback` (`ProfileAvatar`, `EmptyState`, `ErrorState`, `ScreenSkeleton`, `InlineNotice`, `StatusBadge`), `AppShell` |
| `frontend/src/features/auth/` | Split institutional auth gate, login/register, password reset, email verification with countdown & inline email edit, privacy/terms/help |
| `frontend/src/features/ledger/` | Personal & group `Dashboard`, `BalanceSheet`, vector `SpendingTrendSvg`, `CategoryBreakdown` (+ full `category_changes`), `CalendarSplitView`, sortable `TransactionsTable`, right-side `TransactionInspector` drawer, `FilterDialog`, `ComparisonModal`, `MemberTotals`, `RecentTransactions` |
| `frontend/src/features/groups/` | `GroupDirectory`, `GroupRoom` (with tab revalidation & revocation), split-pane `SharingWorkbench` (with local-state read-only `TransactionInspector`), `MembersPanel`, `ActivityPanel`, `InvitationView`, `ConfirmDialog` |
| `frontend/src/features/cards/` | `CardsOverview`, `CardPlate`, 3-step `ConnectWizard`, `IssuerHoldings`, `CardDetail` |
| `frontend/src/features/settings/` | `SettingsPage`, circular WebP `AvatarCropper`, `EmailChangeSection`, `AccountRemoval` |
| `frontend/src/App.jsx`, `frontend/src/main.jsx`, `frontend/index.html` | Root application wiring, session lifecycle, route dispatch, font/theme boot, legacy cleanup |

---

### Task 1: Core Infrastructure, Pure Logic Modules & Unit Tests (`src/core/`)

**Files:**
- Create: `frontend/src/core/client.js`
- Create: `frontend/src/core/navigation.js`
- Create: `frontend/src/core/ledger-filters.js`
- Create: `frontend/src/core/card-assets.js`
- Create: `frontend/src/core/spending-trend.js`
- Create: `frontend/src/core/transaction-utils.js`
- Create: `frontend/src/core/session.js`
- Test: `frontend/src/core/navigation.test.js`
- Test: `frontend/src/core/ledger-filters.test.js`
- Test: `frontend/src/core/spending-trend.test.js`
- Test: `frontend/src/core/transaction-utils.test.js`

**Interfaces:**
- Consumes: Browser `fetch`, `Intl`, `URLSearchParams`, `localStorage`, `AbortController`, React hooks (`session.js` only).
- Produces:
  - `client.js`: `request(path, { method, body, signal })`, `majorAmount(minor, currency, formatter)`, `money(minor, currency)`, `dateLabel(value, options)`, `formatNumber(n)`, `currentMonth()`, `monthLabel(month)`, `shiftMonth(month, step)`, `clampMonth(year, monthNumber)`.
  - `navigation.js`: `TOKEN_PATTERN` (`/^[A-Za-z0-9_-]{43}$/`), `returnDestination(value)`, `parseRoute(hash, search)`, `currentRoute()`, `routeTarget(path, search)`, `carriesAccountHistory(path)`.
  - `ledger-filters.js`: `ledgerFilters(search, group, fallbackMonth?)`, `ledgerQuery(search, group, state)`.
  - `card-assets.js`: `issuerAssets`, `productAssets`, `productAsset(card)`, `assetUrl(file, baseUrl?)`.
  - `spending-trend.js`: `buildSpendingTrend(data, currency)` → `Array<{ current, previous }>`.
  - `transaction-utils.js`: `typeLabels`, `categoryStatus`, `shortCardLabel(row)`, `categorySource(category)`, `categoryDisplay(row, taxonomy)`, `buildCategoryBreakdown(data, currency)`, `buildAllCategoryChanges(data, currency)`, `shouldGroupTransactionsByDate(sort)`, `groupTransactionsByDate(rows)`.
  - `session.js`: `accountUpdateKey()`, `announceAccountUpdate(kind)`, `safeCurrentRoute(historyScope, { reset })`, `useApiQuery(path, revision, { method, body, enabled, keepData })`.

- [ ] **Step 1: Write failing unit tests covering all core contracts and Review Focus #1–#3**

Create `frontend/src/core/navigation.test.js`, `frontend/src/core/ledger-filters.test.js`, `frontend/src/core/spending-trend.test.js`, and `frontend/src/core/transaction-utils.test.js` with concrete assertions:
- `navigation.test.js`:
  - `returnDestination` rejects `https://evil.com`, `//evil.com`, `/login`, and strings `> 2048` chars; accepts `/groups/4?month=2026-11`.
  - `parseRoute` resolves `""` → `/ledger`, `#transactions` → `/ledger?view=transactions`, `#groups/9/` → `/groups/9`, `#unknown/path` → `/not-found`, outer `?invite=<43-char>` → `/invite/<token>`, and preserves `?invite=` when entering `#/verify/<token>`.
  - `carriesAccountHistory` returns `true` for `/ledger`, `/cards`, `/groups/3`, `/settings`, and `false` for `/settings/email/abc`, `/invite/abc`, `/login`.
- `ledger-filters.test.js`:
  - Rejects invalid ISO date `2026-02-30`; keeps valid `2026-02-28`.
  - Precedence: single `card=5` clears `cards=1,2`; `day` overrides `from`/`to`; `stats` ignores `day`; `months=3` returns `1` unless `q` is non-empty and no `day`/range is set.
  - `ledgerQuery` preserves unrelated params (`panel=members`, `share=scope`) while serializing/deleting managed keys.
- `spending-trend.test.js`:
  - Port the 3 existing tests verbatim from `frontend/src/product/spending-trend.test.js` (signed net accumulation, leap-year comparison bounds, future/first-month empty bounds).
- `transaction-utils.test.js`:
  - `buildCategoryBreakdown` attaches matching `delta_minor` from `category_changes` to major rows, sets `allPositive=false` on refunds or `total === 0`.
  - `buildAllCategoryChanges` returns **all** currency-matched changes (more than 2, sorted by `Math.abs(delta_minor)` descending), including prior-period-only categories when current `categories` is empty (`total === 0`).
  - `shouldGroupTransactionsByDate` returns `true` for `""` and `"oldest"`, `false` for `"amount_high"` and `"amount_low"`.
  - `productAsset` matches `"NH채움 문화누리 카드"` (`0304`) and rejects `"올바른FLEX카드"` (`0304`) or `"문화누리카드"` on wrong issuer (`0306`).

- [ ] **Step 2: Run tests to verify they fail**

Run:
```bash
NODE=/srv/hwangjang_agent/ledger/.venv/lib/python3.14/site-packages/playwright/driver/node
"$NODE" --test frontend/src/core/*.test.js
```
Expected: FAIL with module-not-found errors for the uncreated core files.

- [ ] **Step 3: Implement `frontend/src/core/{client,navigation,ledger-filters,card-assets,spending-trend,transaction-utils,session}.js`**

- Reference `frontend/src/product/{client,navigation,ledger-filters,card-assets,spending-trend,transaction-display}.js*` on `main` to preserve every existing validation regex, error property (`status`, `code`, `retryAfter`), and KST formatting rule.
- Keep `parseRoute(hash, search)` pure so `currentRoute()` simply calls `parseRoute(window.location.hash, window.location.search)`.
- In `client.js`, add `clampMonth(year, monthNumber)` clamping safely to `0001-01`..`9999-12`.
- In `session.js`, implement `useApiQuery(path, revision, { method = "GET", body, enabled = true, keepData = false })` using `AbortController` so changing `path` or `revision` when `keepData=false` immediately clears stale data until fresh response arrives (supporting Review Focus #5).

- [ ] **Step 4: Run tests to verify all pass**

Run:
```bash
NODE=/srv/hwangjang_agent/ledger/.venv/lib/python3.14/site-packages/playwright/driver/node
"$NODE" --test frontend/src/core/*.test.js
```
Expected: All tests PASS (0 failures).

- [ ] **Step 5: Commit Task 1**

```bash
git add frontend/src/core/
git commit -m "feat(frontend): add core routing, filter, API, and ledger logic with tests"
```

---

### Task 2: Swiss Architectural Light Theme & Shared `src/ui/` Primitives

**Files:**
- Create: `frontend/src/styles/theme.css`
- Create: `frontend/src/ui/cn.js`
- Create: `frontend/src/ui/Brand.jsx`
- Create: `frontend/src/ui/Button.jsx`
- Create: `frontend/src/ui/Dialogs.jsx`
- Create: `frontend/src/ui/SegmentedControl.jsx`
- Create: `frontend/src/ui/MonthStepper.jsx`
- Create: `frontend/src/ui/month-stepper-utils.js`
- Create: `frontend/src/ui/Feedback.jsx`
- Create: `frontend/src/ui/AppShell.jsx`
- Test: `frontend/src/ui/month-stepper.test.js`

**Interfaces:**
- Consumes: `src/core/client.js` (`monthLabel`, `shiftMonth`, `clampMonth`), `radix-ui` (`Dialog`, `Popover`), `lucide-react`, `class-variance-authority`, `clsx`, `tailwind-merge`.
- Produces:
  - `cn.js`: `cn(...inputs)`.
  - `Brand.jsx`: `Brand({ light = false, size = "default" })`.
  - `Button.jsx`: `Button({ variant = "secondary", size = "md", className, ...props })` (`variant`: `"primary" | "secondary" | "ghost" | "danger" | "link"`, `size`: `"sm" | "md" | "icon"`), plus `buttonVariants`.
  - `Dialogs.jsx`:
    - `Modal({ open, onOpenChange, onCloseAutoFocus, title, description, busy = false, className, children })`
    - `Drawer({ open, onOpenChange, onCloseAutoFocus, title, description, headerExtra, footer, busy = false, children })` — `460px` right slide-over on `md:` (`>= 768px`), bottom sheet on `< 768px`, sticky header & footer, prevents backdrop/Escape close while `busy === true`.
  - `SegmentedControl.jsx`: `SegmentedControl({ label, value, options, onChange, className })` (`options: Array<{ id, label, count? }>`).
  - `MonthStepper.jsx`: `MonthStepper({ month, onChange })` — `<` button, Radix `Popover` trigger showing `YYYY년 M월` opening a 12-month grid with year `←`/`→` steppers and current-month highlight, `>` button.
  - `month-stepper-utils.js`: `parseMonth(month)` → `{ year, monthNumber }`, `formatMonth(year, monthNumber)`, `canStepYear(year, delta)`, `monthGrid(year)` → `Array<{ value, label, number }>`.
  - `Feedback.jsx`: `ProfileAvatar({ name, src, size = "md", className })`, `StatusBadge({ tone = "neutral", children, className })` (`tone`: `"neutral" | "positive" | "negative" | "warning"`), `EmptyState({ icon, title, description, action, onAction })`, `ErrorState({ message, retry })`, `ScreenSkeleton({ title, variant = "default" })`, `InlineNotice({ message, onDismiss })`.
  - `AppShell.jsx`: `AppShell({ user, active, groupId, groups, ledgerDestination, pageLabel, notice, onDismissNotice, navigate, workAreaRef, children })` — `232px` sticky desktop sidebar (`> 820px`) with auto-scrolling collapsible group tree + bottom account footer; compact mobile top bar + 3-tab bottom bar (`<= 820px`); skip-to-content link.

- [ ] **Step 1: Write failing unit tests for `MonthStepper` bounds & grid (Review Focus #4)**

Create `frontend/src/ui/month-stepper.test.js` asserting:
- `parseMonth("2026-12")` → `{ year: 2026, monthNumber: 12 }`.
- `formatMonth(0, 1)` clamps to `"0001-01"`; `formatMonth(10000, 12)` clamps to `"9999-12"`.
- `canStepYear(1, -1)` is `false`, `canStepYear(9999, 1)` is `false`, `canStepYear(2026, -1)` is `true`.
- `monthGrid(2026)` returns 12 entries (`"2026-01"` .. `"2026-12"`, labels `"1월"` .. `"12월"`).

- [ ] **Step 2: Run test to verify it fails**

Run: `"$NODE" --test frontend/src/ui/month-stepper.test.js`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `frontend/src/styles/theme.css` and `frontend/src/ui/*`**

- `theme.css`: `@import "tailwindcss";` + `@theme` declaring exact Swiss tokens from Spec §5.1, base typography (`Noto Sans KR Variable`, `14px` body, `tabular-nums` helper `.tabular-nums`), visible `:focus-visible` outline (`2px solid #0F3D5E`, `outline-offset: 2px`), coarse-pointer `16px` input sizing & `44px` touch floor, and `@media (prefers-reduced-motion: reduce)`. Never use `transition-all`.
- Build all `src/ui/` primitives strictly matching the Interfaces block above. Keep `Drawer` and `Modal` accessible via `radix-ui` `Dialog` (`Dialog.Title`, `Dialog.Description`, `Dialog.Close`).
- Ensure `AppShell` preserves `InternalLink` modifier-key click handling (`ctrlKey`/`metaKey`/`shiftKey`/`altKey`/middle click) and active group auto-scroll inside `.side-nav`.

- [ ] **Step 4: Run tests to verify `month-stepper.test.js` passes**

Run: `"$NODE" --test frontend/src/ui/month-stepper.test.js`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit Task 2**

```bash
git add frontend/src/styles/theme.css frontend/src/ui/
git commit -m "feat(frontend): add Swiss Architectural Light theme tokens and shared UI primitives"
```

---

### Task 3: Auth, Verification & Public Info (`src/features/auth/`)

**Files:**
- Create: `frontend/src/features/auth/auth-utils.js`
- Create: `frontend/src/features/auth/AuthShell.jsx`
- Create: `frontend/src/features/auth/CredentialsForm.jsx`
- Create: `frontend/src/features/auth/RecoveryForm.jsx`
- Create: `frontend/src/features/auth/VerificationView.jsx`
- Create: `frontend/src/features/auth/LegalAndHelp.jsx`
- Create: `frontend/src/features/auth/index.jsx`
- Test: `frontend/src/features/auth/auth-utils.test.js`

**Interfaces:**
- Consumes: `src/core/client.js`, `src/core/navigation.js` (`TOKEN_PATTERN`, `returnDestination`, `routeTarget`), `src/ui/{Brand,Button,cn}.js*`.
- Produces:
  - `auth-utils.js`: `authTarget(path, { invitation, verificationToken, next, account })`, `resolveAuthFallback({ user, next, topic, account, target })`.
  - `default` export `Account({ path, search, user, navigate, onAuth, invitation, verificationToken, onReset })`
  - Named export `Verification({ user, verificationToken, onVerified, navigate, verifyNext, invitation, delivery, onLogout, onAccountChange })`

- [ ] **Step 1: Write failing unit tests for `auth-utils.js`**

Create `frontend/src/features/auth/auth-utils.test.js` asserting:
- `authTarget("/privacy", { invitation: "invalid", verificationToken: "a".repeat(43), next: "/groups/2", account: "register" })` drops the invalid `invitation` and includes `verify`, `next`, `account`.
- `resolveAuthFallback` routes signed-in `topic="cards"` users to `"/cards/connect"`, signed-in users with `next` to `next`, and signed-out users with `account="register"` to `target("/register")`.

- [ ] **Step 2: Run test to verify it fails**

Run: `"$NODE" --test frontend/src/features/auth/auth-utils.test.js`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `auth-utils.js`, `AuthShell.jsx`, `LegalAndHelp.jsx`, `CredentialsForm.jsx`, `RecoveryForm.jsx`, `VerificationView.jsx`, and `index.jsx`**

- `AuthShell`: Desktop `44% / 56%` split (`#0F3D5E` institutional marine left column with light `Brand`, headline `"내 카드 지출을 한눈에, 공유는 확인한 범위만."`, 1-line supporting sentence, flat crisp white Swiss hairline ledger specimen card showing sample monthly spend + verified sharing scope line, bottom security line `"확인한 범위만 그룹에 공유됩니다"`; `#FFFFFF` right form column `max-w-[380px]` with bottom legal links). Mobile `<= 820px` renders white single-column with `Brand`, brief 2-line intro, and immediate form.
- `LegalAndHelp`: Preserve exact Korean policy/terms text from `main`'s `auth.jsx`, `GET/POST /auth/help` with optional `topic=cards` prompt and reference confirmation, and `돌아가기` navigation preserving `next`/`invite`/`verify`/`account`.
- Preserve every endpoint and guard from `main`:
  - `POST /auth/login`, `POST /auth/register` (with `name` and validated 43-char `invite_token`), password show/hide toggle, route-focused `Heading` (`tabIndex={-1}`).
  - `POST /auth/password-reset/request` and `/confirm` (password mismatch focus, `410` expired state, `onReset()` session clearing).
  - `VerificationView`: auto-verify on `verificationToken`, `409` retry-link button, manual + focus/visibility `/auth/me` recheck, `POST /auth/verification/resend` with 1-second countdown from `retry_at`/`Retry-After`, inline `PATCH /auth/verification/email`, spam disclosure, switch-account logout.

- [ ] **Step 4: Run test to verify it passes**

Run: `"$NODE" --test frontend/src/features/auth/auth-utils.test.js`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit Task 3**

```bash
git add frontend/src/features/auth/
git commit -m "feat(frontend): rebuild auth, email verification, recovery, and legal views"
```

---

### Task 4: Personal & Group Ledger Workspace (`src/features/ledger/`)

**Files:**
- Create: `frontend/src/features/ledger/SpendingTrendSvg.jsx`
- Create: `frontend/src/features/ledger/BalanceSheet.jsx`
- Create: `frontend/src/features/ledger/CategoryBreakdown.jsx`
- Create: `frontend/src/features/ledger/MemberTotals.jsx`
- Create: `frontend/src/features/ledger/RecentTransactions.jsx`
- Create: `frontend/src/features/ledger/CalendarSplitView.jsx`
- Create: `frontend/src/features/ledger/TransactionsTable.jsx`
- Create: `frontend/src/features/ledger/TransactionInspector.jsx`
- Create: `frontend/src/features/ledger/FilterDialog.jsx`
- Create: `frontend/src/features/ledger/ComparisonModal.jsx`
- Create: `frontend/src/features/ledger/Dashboard.jsx`
- Create: `frontend/src/features/ledger/index.jsx`

**Interfaces:**
- Consumes: `src/core/{client,ledger-filters,navigation,session,spending-trend,transaction-utils}.js`, `src/ui/{Button,Dialogs,SegmentedControl,MonthStepper,Feedback,cn}.js*`.
- Produces:
  - `default` export `Dashboard({ groupId, revision = 0, active = true, notify, user, navigate, back, routeSearch = "", transactionId })`
  - Named export `TransactionInspector({ row, taxonomy, editable, onClose, onSaved, onReviewed, nextEnabled, reviewPosition, onPrevious, onSkip, onPrivateSaved, onRefresh })` (also consumed in read-only mode by Task 5 `GroupRoom`).

- [ ] **Step 1: Implement `SpendingTrendSvg.jsx` and `BalanceSheet.jsx`**

- `SpendingTrendSvg({ data, currency, onDrill })`: Uses `buildSpendingTrend(data, currency)`, `ResizeObserver` for responsive SVG `viewBox`, horizontal `#EAEEF4` gridlines + `#CBD3DF` zero line, tabular Y-axis ticks & X-axis day labels, dashed `#94A3B8` comparison series + solid `2.4px` `#0F3D5E` current series with subtle `rgba(15,61,94,0.055)` area wash, pointer click/drag day selection, `날짜별 금액 ▾` disclosure with accessible `<input type="range">` scrubber, clickable current/previous period cumulative buttons drilling to `{ day, currency }`, and collapsible `전체 날짜 표` accessible `<table>`.
- `BalanceSheet({ data, currency, group, onDrill, onCurrency })`: 2-column hairline-split Swiss sheet (`minmax(290px, 0.85fr) 1px minmax(0, 1.35fr)` desktop, stacked mobile) with `38px` tabular net spend, comparison sentence (`#0F766E` less / `#B91C1C` more), provisional count note, `거래 내역 보기 →`, `다른 통화 N개` disclosure, and `SpendingTrendSvg`.

- [ ] **Step 2: Implement `CategoryBreakdown.jsx`, `MemberTotals.jsx`, `RecentTransactions.jsx`, and `ComparisonModal.jsx`**

- `CategoryBreakdown`: Uses `buildCategoryBreakdown` and `buildAllCategoryChanges` (Review Focus #2). Shows top 3 expandable major categories with share %, tabular net amount, inline month-over-month delta, `4px` horizontal bar (`#0F3D5E` lead), minor categories, and group member subtotals; footer offers `카테고리 전체 N개 보기` and `전월 대비 변동 항목 전체 비교` expanding **all** currency-matched `category_changes` (including prior-period-only items even when current-month total is `0`), each triggering `ComparisonModal`.
- `MemberTotals`, `RecentTransactions` (4 rows, `검토 필요` `StatusBadge`, opens inspector), and `ComparisonModal` (exact period drill into current/previous transactions).

- [ ] **Step 3: Implement `CalendarSplitView.jsx` and `TransactionsTable.jsx`**

- `CalendarSplitView`: Unified desktop split (`>= 1024px` when `day` is selected for **both** personal and group ledgers); roving keyboard focus (`ArrowLeft/Right/Up/Down`, `Home`, `End`), circular `#0F3D5E` today indicator, `aria-disabled` on future dates, `오늘` button, currency switch; right-side `DayBreakdown` (focused on day select, `날짜 해제` restores focus to date cell) + day's `TransactionsTable`.
- `TransactionsTable`: Desktop (`> 760px`) semantic `<table>` with `<thead>` sortable headers (`날짜`: `""` ↔ `oldest`, `순결제액`: `amount_high` ↔ `amount_low`, proper `aria-sort`), CSV export link (personal), pagination (`75/page` + out-of-range recovery). Uses `shouldGroupTransactionsByDate(sort)` (Review Focus #3): renders date divider rows on chronological sorts and inline dates on amount sorts. Mobile (`<= 760px`) renders clean stacked rows. Highlights active row matching `selectedTransactionId`.

- [ ] **Step 4: Implement `TransactionInspector.jsx` and `FilterDialog.jsx`**

- `TransactionInspector`: Renders inside `Drawer` (`460px` right slide-over desktop / bottom sheet mobile) with sticky header (merchant, date, tabular amount band, optional review-queue progress bar `current/total건` + `이전`/`잠시 보류`), scrollable body (fact `<dl>`, collapsible `분류 출처`, `PaymentHistory`, category edit form with stale-revision conflict guard, `merchant_rule` display/delete + `앞으로 이 가맹점에 적용`, `POST /impact` preview + 5-min `confirmation_token`, and personal `PrivateNotes`), and sticky footer holding the primary CTA (`제안 분류 확인` / `분류 확인하고 다음 거래` / `분류 저장` / `미분류로 확정` / `나중에 검토`).
- `FilterDialog`: Renders inside `Modal`, preserving every field, validation rule (ordered date range, 4-decimal signed amount regex, min <= max), missing-option fallback, and focus return to `filtersButton`.

- [ ] **Step 5: Implement `Dashboard.jsx` and `index.jsx`**

- Wire all query states (`base`, `period`, `page`, `narrowerMonth`, `detail`), `useApiQuery` cancellation, `active` prop gating background 15s polling when hidden (`!active || document.hidden`), `invalid_member` auto-clear, `/cards` status & `/cards/refresh`, `/categories` & `/categories/retry`, `/dashboard/personal/review` batch confirm + review-queue ID snapshot, focus restoration (`openingRow` → `data-ledger-row` → nearest row → heading → workspace), and render `CategoryBreakdown` whenever `currentData.total > 0 || buildAllCategoryChanges(currentData, currency).length > 0`.

- [ ] **Step 6: Commit Task 4**

```bash
git add frontend/src/features/ledger/
git commit -m "feat(frontend): rebuild ledger workspace with SVG trend, split calendar, sortable table, and inspector drawer"
```

---

### Task 5: Groups, Split-Pane NL Sharing Workbench & Invitations (`src/features/groups/`)

**Files:**
- Create: `frontend/src/features/groups/groups-state.js`
- Create: `frontend/src/features/groups/ConfirmDialog.jsx`
- Create: `frontend/src/features/groups/GroupDirectory.jsx`
- Create: `frontend/src/features/groups/SharingWorkbench.jsx`
- Create: `frontend/src/features/groups/MembersPanel.jsx`
- Create: `frontend/src/features/groups/ActivityPanel.jsx`
- Create: `frontend/src/features/groups/GroupRoom.jsx`
- Create: `frontend/src/features/groups/InvitationView.jsx`
- Create: `frontend/src/features/groups/index.jsx`
- Test: `frontend/src/features/groups/groups-state.test.js`

**Interfaces:**
- Consumes: `src/core/{client,navigation,session}.js`, `src/ui/{Button,Dialogs,SegmentedControl,Feedback,cn}.js*`, `src/features/ledger/` (`Dashboard`, `TransactionInspector`).
- Produces:
  - `groups-state.js`: `shouldWipeGroupRoomOnError(status)`, `canConfirmShareDraft({ busy, draft, pageData, promptText })`, `shouldKeepCachedTabData(tab, hasMutation)`.
  - `index.jsx`: named exports `GroupDirectory({ navigate, notify })`, `GroupSpace({ groupId, user, navigate, notify, back, routeSearch, transactionId, onGroupChanged })`, `Invitation({ token, user, navigate, notify, onSwitchAccount })`.

- [ ] **Step 1: Write failing unit tests for group revocation & sharing-confirm guards (Review Focus #5)**

Create `frontend/src/features/groups/groups-state.test.js` asserting:
- `shouldWipeGroupRoomOnError` returns `true` for `401`, `403`, `404` and `false` for `500`, `503`, `0`.
- `canConfirmShareDraft` returns `false` when `busy`, `!draft`, `!pageData`, or `promptText.trim()` is non-empty; returns `true` only when preview `pageData` is loaded and prompt input has no unsent edits.
- `shouldKeepCachedTabData("ledger", false)` returns `false` (ledger re-entry waits for fresh server auth/sharing data).

- [ ] **Step 2: Run test to verify it fails**

Run: `"$NODE" --test frontend/src/features/groups/groups-state.test.js`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `groups-state.js`, `ConfirmDialog.jsx`, `GroupDirectory.jsx`, `InvitationView.jsx`**

- `ConfirmDialog`: Radix `Modal` confirmation wrapper (replacing native `<dialog>` for uniform Swiss styling & focus restoration).
- `GroupDirectory`: Inline create-group form + hairline directory grid.
- `InvitationView`: Exact `POST /groups/invitations/preview`, `/redeem`, `/decline` flows with 43-char token validation, history visibility notice, `wrong_account` switch button, retry, and `404` recovery.

- [ ] **Step 4: Implement `SharingWorkbench.jsx`, `MembersPanel.jsx`, `ActivityPanel.jsx`, `GroupRoom.jsx`, and `index.jsx`**

- `SharingWorkbench` (Option B Desktop Split Pane `>= 960px`, stacked `< 960px`):
  - Left column: active sharing rule summary, category-change note, `현재 공유 중인 거래 보기` / `현재 범위 수정` / `새 범위로 교체` / `공유 중지`, natural-language prompt textarea (`maxLength={500}`), collapsible revision history (up to 10 turns), first-share examples (`식비만 공유`, `주말 거래만 공유`), `공유 범위 확인` / `초안 버리기` / `닫기`.
  - Right column: displays active shared transactions OR live draft preview (`검토한 공유 범위`, `draft.summary`, amber-bordered `판단 기준`, visibility warning, audience & added/removed/match counts, `공유될 거래 | 새로 공유 | 공유에서 제외` tabs, 5-row clickable preview calling `onTransaction(id, triggerEl)`, pagination, explicit `이 범위로 공유` button gated by `canConfirmShareDraft`). Preserves `409` stale-draft reset keeping prompt history.
- `GroupRoom`:
  - `useGroupMetadata` polls `/groups/{id}?include_transactions=false` every 10s ONLY when `!document.hidden` + focus/visibilitychange; on `shouldWipeGroupRoomOnError(error.status)` immediately wipes `data` to `null`.
  - Passes `active={tab === "ledger"}` to `Dashboard`, unmounting or resetting stale ledger rows when switching back to `공유 장부` so revoked transactions never flash (`key` or `keepData=false` on re-entry).
  - Keeps `privateId` strictly in component-local React state (NOT hash URL), opening `TransactionInspector` in `editable={false}` read-only mode and restoring focus to `privateOpener.current` on close.
- `MembersPanel` & `ActivityPanel`: Only fetch/poll when `active === true`; preserve aliases (`PATCH /members/me`), member removal, owner invitations + resend/cancel + retained-link status, group rename (`PATCH /groups/{id}`), leave modal, and `before`-cursor activity pagination.

- [ ] **Step 5: Run tests to verify `groups-state.test.js` passes**

Run: `"$NODE" --test frontend/src/features/groups/groups-state.test.js`
Expected: PASS (0 failures).

- [ ] **Step 6: Commit Task 5**

```bash
git add frontend/src/features/groups/
git commit -m "feat(frontend): rebuild groups, split-pane NL sharing workbench, and invitations"
```

---

### Task 6: Cards, CODEF Connect Wizard & Account Settings (`src/features/cards/`, `src/features/settings/`)

**Files:**
- Create: `frontend/src/features/cards/cards-utils.js`
- Create: `frontend/src/features/cards/CardPlate.jsx`
- Create: `frontend/src/features/cards/ConnectWizard.jsx`
- Create: `frontend/src/features/cards/IssuerHoldings.jsx`
- Create: `frontend/src/features/cards/CardDetail.jsx`
- Create: `frontend/src/features/cards/CardsOverview.jsx`
- Create: `frontend/src/features/cards/index.jsx`
- Create: `frontend/src/features/settings/AvatarCropper.jsx`
- Create: `frontend/src/features/settings/EmailChangeSection.jsx`
- Create: `frontend/src/features/settings/AccountRemoval.jsx`
- Create: `frontend/src/features/settings/SettingsPage.jsx`
- Create: `frontend/src/features/settings/index.jsx`
- Test: `frontend/src/features/cards/cards-utils.test.js`

**Interfaces:**
- Consumes: `src/core/{client,card-assets}.js`, `src/ui/{Button,Dialogs,Feedback,cn}.js*`.
- Produces:
  - `cards-utils.js`: `transactionsPath(cards, start, end)`, `connectStageFor(code, connections, issuers, reauthenticate)`.
  - `src/features/cards/index.jsx`: `default` export `Cards({ route, search, navigate, back, notify })`.
  - `src/features/settings/index.jsx`: named export `Settings({ user, onUserChange, navigate, onAccountDeleted, onLogout, signingOut, back, emailToken })`.

- [ ] **Step 1: Write failing unit tests for `cards-utils.js`**

Create `frontend/src/features/cards/cards-utils.test.js` asserting:
- `transactionsPath([7], "2026-09-01", "2026-12-01")` → `"/ledger?view=transactions&card=7&from=2026-09-01&to=2026-12-01"`, and `[7, 8]` uses `cards=7%2C8` (or `cards=7,8`).
- `connectStageFor` returns stage `2` for reauth or supported unconnected issuer, stage `3` for active non-reauth connection, and stage `1` when no valid issuer is selected.

- [ ] **Step 2: Run test to verify it fails**

Run: `"$NODE" --test frontend/src/features/cards/cards-utils.test.js`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `cards-utils.js` and `src/features/cards/*`**

- `CardPlate.jsx`: `IssuerMark({ code, name })` renders approved issuer wordmarks on uniform crisp white plaques (`bg-white border border-border rounded`) with `JB카드` text fallback for `0315`. `CardPreview({ card })` renders `nh-culture-nuri-2017.gif` ONLY when `productAsset(card)` matches (with exact credit `2017년 카드 디자인 · 한국문화예술위원회`), and otherwise renders a crisp `1.586:1` Swiss institutional card plate (subtle issuer-tuned slate/navy tone, white issuer plaque, tabular masked number, `CardNote` mark).
- `ConnectWizard.jsx`: Clean horizontal 3-step indicator (`1 카드사 선택` → `2 카드사 연결` → `3 등록할 카드 선택`), prioritized issuer order (`0304`, `0303`, `0306` first), security disclosure & mock hint (`demo`/`demo`), `POST /cards/connections`, `/discover`, `/register`, step-4 `RegistrationSummary`, and error recovery.
- `IssuerHoldings.jsx`, `CardDetail.jsx`, `CardsOverview.jsx`: Preserve archived cards `<details>`, freshness/reauth/retry/disconnect_pending badges, unregister & disconnect `Modal` confirmations with focus restoration, and `transactionsPath` links.

- [ ] **Step 4: Implement `src/features/settings/*`**

- `AvatarCropper.jsx`: `<= 5MB` validation, `FileReader` + `Image` load, `320×320` circular canvas crop preview inside `Modal` with zoom (`1`–`3`) / X / Y sliders, `PUT ./api/auth/avatar` raw WebP upload, `DELETE /auth/avatar` confirmation modal, focus restoration.
- `EmailChangeSection.jsx`: `GET/POST/DELETE /account/email`, `POST /account/email/preview` & `/confirm`, 2s polling while `status.sending`, `410` switch-account recovery, pending-change banner with deadline and cancel modal.
- `AccountRemoval.jsx` & `SettingsPage.jsx`: `PATCH /account/profile`, `POST /auth/password-reset/request`, `GET ./api/account/export` blob download verifying `application/json`, `DELETE /account` requiring current password + literal `"계정 삭제"` with `active_connections` / `older_connections` recovery links, logout button, and `/help?next=%2Fsettings` link.

- [ ] **Step 5: Run test to verify `cards-utils.test.js` passes**

Run: `"$NODE" --test frontend/src/features/cards/cards-utils.test.js`
Expected: PASS (0 failures).

- [ ] **Step 6: Commit Task 6**

```bash
git add frontend/src/features/cards/ frontend/src/features/settings/
git commit -m "feat(frontend): rebuild cards/CODEF onboarding and account settings"
```

---

### Task 7: Application Cutover, Legacy Cleanup, Build & Full E2E Visual Verification

**Files:**
- Create: `frontend/src/App.jsx`
- Create: `frontend/src/main.jsx`
- Modify: `frontend/index.html`
- Delete: `frontend/src/product/` (all legacy files)
- Delete: `frontend/src/components/ui/` (all unused shadcn files), `frontend/src/lib/utils.js`, `frontend/components.json`

**Interfaces:**
- Consumes: `src/styles/theme.css`, `src/core/{client,navigation,session}.js`, `src/ui/{Brand,Feedback,AppShell}.jsx`, `src/features/{auth,ledger,groups,cards,settings}/index.jsx`.
- Produces: Complete Vite 8 production bundle in `frontend/dist/` (`index.html`, `static/ui/index-*.{js,css}`, self-hosted `Noto Sans KR Variable` woff2 files, `static/brand/*`).

- [ ] **Step 1: Implement `frontend/src/App.jsx`, `frontend/src/main.jsx`, update `frontend/index.html`, and delete legacy unused files**

- `App.jsx`: Preserve exact session bootstrap (`/auth/me`), `applyUser` identity/scope change reset, `safeCurrentRoute`, `cardnoteOwner`/`cardnotePrevious` history writes, `popstate`/`hashchange` listeners, multi-tab `storage` sync (`session:`/`profile:`), focus/pageshow/visibility rechecks, `document.title`, route focus management, email-verification gate, `AppShell` wrapping all authenticated routes, and `RouteRecovery` for `/not-found`.
- `main.jsx`: Import `@fontsource-variable/noto-sans-kr`, `./styles/theme.css`, and render `<Application />`.
- `frontend/index.html`: Set `<meta name="theme-color" content="#F7F8FA" />`, preserve Korean description/title, point module script to `/src/main.jsx`.
- Delete `frontend/src/product/`, `frontend/src/components/ui/`, `frontend/src/lib/utils.js`, `frontend/components.json`.

- [ ] **Step 2: Run all Node unit tests and Vite production build**

Run:
```bash
NODE=/srv/hwangjang_agent/ledger/.venv/lib/python3.14/site-packages/playwright/driver/node
"$NODE" --test frontend/src/core/*.test.js frontend/src/ui/*.test.js frontend/src/features/*/*.test.js
cd frontend && "$NODE" node_modules/vite/bin/vite.js build
```
Expected: All Node unit tests PASS; Vite builds cleanly with zero errors and emits `dist/index.html`, `dist/static/ui/index-*.js`, `dist/static/ui/index-*.css`, woff2 fonts, and `dist/static/brand/*`.

- [ ] **Step 3: Run full Python backend test suite to verify zero regressions**

Run:
```bash
/home/seungho/card-ledger/.venv/bin/python -m unittest discover -s tests -v
```
Expected: All existing Python tests PASS.

- [ ] **Step 4: Run isolated mock-mode FastAPI + Playwright Chromium E2E & visual verification**

Start an isolated temporary FastAPI server serving the newly built `frontend/dist/` (using a temporary `DATABASE_PATH` and `CODEF_MODE=mock`, mounted at both `/` and `/agent/` with `--root-path /agent`—NEVER touching `ledger/static/` or any live DB!). Run a Playwright script using `/snap/bin/chromium` that:
1. Registers & verifies a test user (reading the verification link from the temp mailbox), logs in, connects a mock issuer (`demo`/`demo`), registers cards, and creates a group.
2. Tests key flows with zero uncaught JS/console errors and zero 5xx API responses:
   - Auth login/register screen
   - Personal Ledger: Stats (SVG trend click/slider, `CategoryBreakdown` expand + full `category_changes`), Calendar (desktop split day pane + keyboard arrows), Transactions (semantic table sort by date & amount without repeated headers, search, filter modal, CSV link), Transaction Inspector Drawer (open via route, edit/review category, close & verify focus return)
   - Group Room: NL Sharing Workbench (split pane draft → preview → open local-state read-only inspector without changing URL hash → confirm), tab switch to `구성원 관리` / `활동` and back to `공유 장부`
   - Cards overview + Connect wizard + NH 문화누리카드 / fallback plate licensing
   - Settings (avatar dialog open, email section, JSON export, account deletion dialog)
   - `/agent/` subpath loading (`./static/ui/...` & `./api/...` 200 OK)
3. Checks `document.documentElement.scrollWidth <= window.innerWidth` (zero horizontal overflow) on every view at `1440×900`, `1280×800`, and `390×844` mobile.
4. Captures desktop (`1440×900`) and mobile (`390×844`) screenshots into `<artifact_dir>/verification/` and visually inspects every screenshot with `read_file` against the `gemini-frontend-design` Pre-Delivery Checklist. Fix any visual/layout issues in one focused pass and re-verify.

- [ ] **Step 5: Final commit on `redesign/swiss-ledger`**

```bash
git status --short
git add frontend/
git commit -m "feat(frontend): complete Swiss Architectural Light ground-up redesign"
```
Confirm `ledger/static/ui-index.html` is untouched (live `hwangjang.com/agent/` unaffected until user explicitly approves publishing).
