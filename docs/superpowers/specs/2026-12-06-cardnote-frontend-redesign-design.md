# CardNote Frontend Redesign — Design Specification

**Date:** 2026-12-06
**Baseline:** `main` (`7130cc0`, live deployment at `hwangjang.com/agent`)
**Target branch:** `redesign/swiss-ledger` (branched from `main`; `main` stays synced to live deployment until explicitly merged & published)
**Scope:** Frontend-only ground-up rebuild (`frontend/` → published to `ledger/static/`). Zero backend (`ledger/`), database schema, or API changes.

---

## 1. Intent & Why

CardNote (`카드노트`) is a Korean credit-card expense ledger and natural-language shared household ledger backed by a complete, tested FastAPI + SQLite + CODEF + Letsur backend. While the restored `main` frontend has solid functional coverage and follows the spend-first reading order from `docs/dashboard-design-review.md`, its interface suffers from fragmented visual craft (8 overlapping hand-written CSS files, unused Tailwind v4 / shadcn scaffolding, overly compressed cobalt-blue SaaS styling, cramped centered modals for heavy transaction triage, collapsed `category_changes`, vertically scattered group sharing controls, and non-semantic transaction lists).

This redesign rebuilds `frontend/` from scratch around a **Professional, Sophisticated, Systematic** institutional identity—**Architectural Light (Swiss / Institutional Ledger)**—paired with **Focused Option B** workflow elevations that unlock richer desktop & mobile ergonomics using **100% existing backend APIs**.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Rebuild all 5 product surfaces (`Auth/Public`, `Personal & Group Ledger`, `Groups & NL Sharing`, `Cards & CODEF`, `Account Settings`) from scratch on a single Tailwind v4 `@theme` design system and purpose-built Radix UI primitives.
- Preserve 100% behavioral, routing, API, security, accessibility, and card-asset parity with `main` (`7130cc0`).
- Deliver 5 backend-backed **Focused Option B** systematic UX elevations:
  1. Route-backed desktop right-hand inspector drawer (mobile bottom sheet) for transaction detail, category review queue, and read-only sharing previews.
  2. Full month-over-month `category_changes` delta visibility (not capped at 2 and not hidden when current-month total is `0`).
  3. Desktop split-pane natural-language Group Sharing workbench (authoring/scope on left, live preview + explicit confirmation on right).
  4. Unified desktop Calendar + Selected-Day split pane for both personal and group ledgers, plus a semantic sortable desktop transaction table (with clean responsive rows on mobile).
  5. Crisp vector SVG `SpendingTrend` chart and centralized account/scope-aware request & polling lifecycle.
- Maintain WCAG AA (`>= 4.5:1`) contrast, keyboard navigation, focus restoration, and zero horizontal overflow at both desktop (`1440×900`, `1280×800`) and mobile (`390×844`) viewports.

### Non-Goals
- Any changes to `ledger/*.py`, SQLite schemas, FastAPI endpoints, CODEF integration, Letsur prompts, or Python tests.
- Dark mode in v1 (semantic CSS tokens will be cleanly structured so a future dark theme is trivial, but v1 ships and verifies Architectural Light exclusively).
- Client-only `localStorage` budgets or stubbed peer-comparison audiences (explicitly rejected from the archived `jeongwon` branch).
- Installing new npm dependencies (zero new packages; build strictly with existing `frontend/node_modules`).

### Anti-Goals (Failure Conditions Even If Code Works)
- Decorative UI chrome: pre-heading `.eyebrow`/`.kicker` labels, non-interactive chips/badges/category pills, mascot illustrations, decorative `01`/`02` prefixes, nested card-in-card cages, or `transition: all`.
- Warm beige/terracotta or dark-neon aesthetic clichés; generic centered marketing hero banners blocking live workspace data.
- Any regression in hash routing, query parameter precedence, `cardnoteOwner` / `cardnotePrevious` history safety, multi-tab session sync, stale-revision protection, NL draft confirmation safety, strict CSP, `/agent/` subpath serving, or `docs/card-assets.md` licensing rules.

---

## 3. Hard Technical & Product Constraints

1. **Strict Self-Hosted CSP (`ledger/main.py`):**
   - `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'`.
   - All fonts (`@fontsource-variable/noto-sans-kr`) and images must be bundled/self-hosted. Never reference external CDNs or external image URLs.
2. **Subpath Deployment (`README.md`, `frontend/vite.config.js`, `tests/test_app.py`):**
   - Vite `base: "./"`, build `assetsDir: "static/ui"`, relative `./api/` fetch calls, relative `${import.meta.env.BASE_URL}static/brand/` asset URLs, hash-based routing (`#/...`).
   - Atomic publish via `frontend/scripts/publish-ui.mjs` writing hashed assets to `ledger/static/ui/` and swapping `ledger/static/ui-index.html`.
3. **Local Toolchain:**
   - Node `24.22.1` executable is at `/srv/hwangjang_agent/ledger/.venv/lib/python3.14/site-packages/playwright/driver/node` (no global `npm` on PATH; zero new dependencies).
   - Installed packages in `frontend/package.json`: `react 19.3.1`, `react-dom 19.3.1`, `vite 8.4.0`, `@vitejs/plugin-react 6.3.0`, `tailwindcss 4.3.5`, `@tailwindcss/vite 4.3.5`, `tw-animate-css 1.4.0`, `radix-ui 1.8.1`, `lucide-react 0.577.0`, `class-variance-authority 0.7.1`, `clsx 2.1.1`, `tailwind-merge 3.7.1`, `@fontsource-variable/noto-sans-kr 5.3.1`.
   - No `typescript`/`tsc` installed → author all application code in clean modern `.js` / `.jsx` matching `frontend/jsconfig.json`, verifiable directly by Vite 8 and Node's built-in `node --test`.
   - Visual verification uses `/srv/hwangjang_agent/ledger/.venv/bin/python` Playwright launching `/snap/bin/chromium`.
   - **Browser support baseline *(architect call)*:** Evergreen browsers matching Tailwind CSS v4's official baseline (Chrome/Edge 111+, Safari & iOS Safari 16.4+, Firefox 128+). Because `<input type="month">` lacks uniform native picker UI in Firefox and older Safari, `MonthStepper` uses an accessible Radix Popover Year/Month grid picker paired with `<` / `>` steppers rather than relying on native `<input type="month">` overlays. Automated release verification runs against Chromium (`1440×900`, `1280×800`, `390×844`).
4. **Card Asset Licensing (`docs/card-assets.md`):**
   - Official issuer wordmarks in `frontend/public/static/brand/` must render inside clean uniform white containers for issuer identification (`0301`, `0303`, `0304`, `0305`, `0306`, `0309`), with `JB카드` rendered in CardNote typography for `0315`.
   - `nh-culture-nuri-2017.gif` may ONLY be rendered for exact alias matches of NH 문화누리카드 (`0304`) with mandatory attribution `2017년 카드 디자인 · 한국문화예술위원회`.
   - All other cards must use CardNote's designed fallback card plate.
5. **Preserved Non-Negotiable Frontend Contracts (`main` Audit):**
   - **Routes & compatibility:** `#/ledger`, `#/ledger/transactions/{id}`, `#/cards`, `#/cards/connect?issuer=&reconnect=1`, `#/cards/issuer/{4-digit}`, `#/cards/{id}`, `#/groups`, `#/groups/{id}[?panel=members|activity&share=scope]`, `#/groups/{id}/transactions/{id}`, `#/invite/{token}`, `#/settings`, `#/settings/email/{token}`, `#/login`, `#/register`, `#/forgot`, `#/reset`, `#/reset/{token}`, `#/verify/{token}`, `#/help[?topic=cards]`, `#/privacy`, `#/terms`, unknown → `/not-found`. Keep trailing-slash stripping, legacy `#groups`, `#groups/...`, `#cards`, `#transactions` → `/ledger?view=transactions`, outer `?invite=` forwarding (including through `/verify/...`), `next` private-path allowlist (`<= 2048` chars), and 43-char base64url token validation.
   - **Ledger query params:** `view`, `month`, `day`, `from`, `to`, `card`, `cards`, `member`, `q`, `months=3`, `type`, `currency`, `offset`, `min`, `max`, `sort`, `major`, `minor`, `review=1`, `reviewed=1`, `classification`. Preserve exact precedence (`card` > `cards`; `day` > range; month resolution `day` → `month` → valid range end → KST current month; `stats` ignores `day`; ranges apply to `transactions`; 3-month search requires `q` and no `day`/range; unrelated hash params preserved across detail navigation).
   - **Session, history & multi-tab sync:** Stamp private routes (excluding `/settings/email/*` and `/invite/*`) with `history.state.cardnoteOwner = user.history_scope`; record `cardnotePrevious` on push; recheck ownership on `popstate`/`hashchange`; mount-scoped `localStorage` key `cardnote:account-update:<normalized pathname>` carrying `session:` and `profile:` signals; recheck `/auth/me` on window `focus`, `visibilitychange`, and persisted `pageshow`.
   - **API client:** `./api/`, `credentials: "same-origin"`, `204` null handling, `detail` string or `{code, message}`, `Retry-After` preservation, `AbortController` cancellation.
   - **Write safety & NL sharing consent:** Stale-revision tracking and dirty-edit preservation in transaction category editing; 5-minute single-use `confirmation_token` from `/impact` before `PUT /category`; query-scoped offset-0 review-queue ID snapshot; NL sharing draft tokens (`10 min`, `POST /draft`, `POST /draft/transactions`, `POST /confirm`), `409` stale-draft recovery preserving prompt history, confirmation disabled unless preview is loaded and prompt input has no unsent edits.

---

## 4. Approaches Considered & Selection

| Approach | Summary | Trade-offs | Decision |
| --- | --- | --- | --- |
| **Approach 1 (Chosen)** | Ground-up modular React (`.js`/`.jsx`) + single Tailwind v4 `@theme` stylesheet + purpose-built Swiss `src/ui/` primitives on `radix-ui` + vector SVG `SpendingTrend` | Cleanest visual & token consistency, removes all unused scaffolding, isolated feature modules allow parallel `astra` subagents without file conflicts; requires thorough parity testing across rewritten screens | **Selected** |
| **Approach 2** | Keep `src/product/` layout and replace 8 CSS files with scoped CSS Modules + restyled `<canvas>` | Lower structural churn on monolithic files, but leaves Tailwind v4 / `cva` / `tailwind-merge` unused and bottlenecks parallel workers | Rejected |
| **Approach 3** | Activate & restyle existing `src/components/ui/*.tsx` (shadcn New York) | Reuses 14 pre-installed components, but requires heavy overrides to strip default shadows/radii for Swiss hairline precision and mixes `.tsx` without `tsc` | Rejected |

---

## 5. Visual Design System — Architectural Light (Swiss / Institutional Ledger)

### 5.1 Color Tokens (`src/styles/theme.css`)
All colors are defined once in `@theme` / `:root` and referenced semantically:

| Token | Value | Purpose |
| --- | --- | --- |
| `--color-canvas` | `#F7F8FA` | App background canvas (cool architectural stone-white) |
| `--color-surface` | `#FFFFFF` | Primary elevated sheets, sidebar, modals, drawers |
| `--color-subtle` | `#F1F4F8` | Segmented track, table headers, quiet row zebra/hover base |
| `--color-hover` | `#F4F6F9` | Interactive row hover background |
| `--color-border` | `#E2E6ED` | Standard `1px` structural Swiss hairline dividers |
| `--color-border-strong` | `#CBD3DF` | Interactive control borders (inputs, selects, secondary buttons) |
| `--color-ink` | `#0F172A` | Primary obsidian text & figures (`> 16:1` on white) |
| `--color-ink-secondary` | `#475569` | Secondary labels & body copy (`> 7:1` on white) |
| `--color-ink-tertiary` | `#64748B` | Captions, dates, axis ticks (`> 4.5:1` on white) |
| `--color-accent` | `#0F3D5E` | Primary institutional marine accent (primary buttons, active states, current-period chart line) |
| `--color-accent-hover` | `#0B2D46` | Primary button hover |
| `--color-accent-soft` | `#EDF3F8` | Active sidebar item, subtle accent tint |
| `--color-positive` | `#0F766E` | Reduced spend delta, refunds/credits, verified state |
| `--color-positive-soft` | `#ECFDF5` | Subtle verified/success surface |
| `--color-negative` | `#B91C1C` | Increased spend delta, destructive actions, validation errors |
| `--color-negative-soft` | `#FEF2F2` | Destructive button/alert surface |
| `--color-warning` | `#92400E` | Semantic `검토 필요` / `판단 기준` / review callout accent |
| `--color-warning-soft` | `#FEF7EC` | Semantic review status surface |
| `--color-warning-border` | `#F5DEC0` | Semantic review status hairline |

### 5.2 Typography & Numeric Discipline
- **Font family:** Single versatile family `"Noto Sans KR Variable", -apple-system, BlinkMacSystemFont, sans-serif` (weights `400`, `500`, `600`, `700`). Zero secondary decorative fonts; zero monospace fonts for amounts.
- **Tabular numerals:** `font-variant-numeric: tabular-nums` enforced on all amounts, percentages, counts, dates, chart ticks, and table columns.
- **Scale discipline (3 body sizes + exempt display/brand steps):**
  - Body Heading (`h2`, panel headers, modal/drawer titles): `16px` (`1rem`), weight `600`, tracking `-0.02em`.
  - Body (`p`, table cells, buttons, inputs, nav items): `14px` (`0.875rem`), weight `400`/`500`/`600`, line-height `1.5` (`16px` on coarse-pointer inputs to prevent iOS auto-zoom).
  - Compact metadata (`small`, captions, table headers, chart axis labels): `13px` (`0.8125rem`), weight `400`/`500`. **Zero `< 13px` text above the fold** (only inline semantic status badges inside dense tables/rows may use `12px`).
  - Exempt architectural display steps: Page `<h1>` `24px` (`700`, `-0.03em`), Primary monthly KPI figure `38px` (`clamp(28px, 3vw, 38px)`, `700`, `-0.035em`, `line-height: 1.12`), Brand wordmark `17px` (`700`, `-0.03em`).
- **Copy hygiene:** Direct Korean financial language; no `<br><em>` italic splits, no em-dashes (`—`) in prose copy (use `—` only as an empty-cell placeholder in tables/ratios), no eyebrow kickers above section titles.

### 5.3 Geometry, Surfaces & Motion
- **Borders & Radii:** Crisp `1px solid var(--color-border)` seams; `10px` radius on top-level panels/sheets, `8px` on inputs/buttons/segmented controls, `6px` on nested active pills. No nested bordered cards inside cards—separate subsections with whitespace, `1px` dividers, or subtle `#FAFBFD` footer bands.
- **Shadows:** Flat hairline elevation on page panels; crisp restrained shadow (`0 16px 48px rgba(15, 23, 42, 0.14)`) exclusively on floating overlays (`Drawer`, `Modal`).
- **Motion:** Explicit property transitions only (`background-color`, `border-color`, `color`, `opacity`, `transform`), `150ms–200ms cubic-bezier(0.22, 1, 0.36, 1)`. Zero `transition: all` / `transition-all`. Global `@media (prefers-reduced-motion: reduce)` suppresses animations/transitions cleanly.

---

## 6. Workspace Shell & Navigation

### Desktop (`> 820px`) — Option 1: Slim Architectural Sidebar (`232px`)
- Fixed `232px` left sidebar (`#FFFFFF`, `1px` right border `#E2E6ED`, sticky `100dvh`):
  - **Top:** `CardNote` brand mark (minimal geometric `28×28` `#0F3D5E` ledger emblem + bold wordmark).
  - **Primary Nav:**
    - `내 가계부` (`#/ledger`, remembers last ledger query via `ledgerDestination`)
    - `카드 관리` (`#/cards`)
    - `그룹` (`#/groups`) with collapsible joined-group tree indented behind a `1px` vertical guide, showing group name and member count (`N명`), auto-expanding when a group route is active and scrolling the active group into view.
  - **Bottom Pinned Footer:** `1px` top hairline separating the `ProfileAvatar` + display name + `내 계정` link (`#/settings`).
- **Main Workspace Column:** Fluid right column on `#F7F8FA`, centered inner container `max-width: 1128px` (`padding: 30px 40px 48px`, tightening gracefully at `<= 1100px` to `208px` rail + `24px` padding).

### Mobile (`<= 820px`)
- Sidebar hidden.
- Compact sticky top bar (`52px`, `#FFFFFF`, `1px` bottom border): `CardNote` mark on left, `ProfileAvatar` (`내 계정`) trigger on right (hidden when already on `/settings`, which renders its own `← 뒤로` header).
- Fixed bottom navigation bar (`#FFFFFF`, `1px` top border, `env(safe-area-inset-bottom)` padding): 3 equal columns (`내 가계부`, `카드 관리`, `그룹`), `>= 48px` tap height, clear active marine tint.

### Global Utility & Status Chrome
- Skip-to-content link (`본문으로 이동`) targeting `#work-area`.
- Accessible `aria-live="polite"` toast/inline notice bar at top of `#work-area` (4.8s auto-dismiss + close button).
- Route-recovery empty state (`#/not-found`) and boot/error screens using shared `EmptyState`/`ErrorState`/`Skeleton` primitives.

---

## 7. Screen-by-Screen Design & Option B Elevations

### 7.1 Ledger Workspace (`Personal` & `Group`)

#### Header & Shared Scope Bar
- **Personal Header:** `<h1>내 가계부</h1>` on left; last sync timestamp + `거래 갱신` action on right.
- **Control Bar (`1px` bottom hairline):**
  - Left: Connected `SegmentedControl` (`통계` | `달력` | `거래 내역`) — `aria-pressed` / `role="group"`.
  - Right: `MonthStepper` (`<` + accessible Radix Popover Year/Month picker labeled `YYYY년 M월` with keyboard navigation + `>`) + `필터` button (opening the `FilterModal`, showing active count if filters are applied).
- **Active Filter Bar:** Appears directly beneath the control bar only when filters are active; each active filter is an interactive removable button (`label ×`) preserving exact `main` clear semantics.

#### View 1: `통계` (Stats)
1. **Primary Swiss Balance Sheet** (`grid-template-columns: minmax(290px, 0.85fr) 1px minmax(0, 1.35fr)` on desktop; stacked on `<= 900px`):
   - **Left:** `{M}월 카드 지출` (or `공유 지출`), `38px` tabular net amount, single-line comparison sentence (`지난달 같은 기간보다 <strong>X</strong> 덜 썼어요/더 썼어요`, positive `#0F766E` when less, negative `#B91C1C` when more), provisional count note when `estimated_count > 0`, bottom hairline action row (`거래 내역 보기 →` + `다른 통화 N개` currency switcher disclosure).
   - **Right — Vector SVG `SpendingTrend`:**
     - Powered by existing pure `buildSpendingTrend(data, currency)` logic.
     - Crisp responsive SVG (`viewBox` driven by `ResizeObserver` container width so stroke widths & labels never distort): `#EAEEF4` horizontal gridlines, `#CBD3DF` zero baseline, tabular Y-axis ticks, X-axis day labels (`1일`, active day highlighted in `#0F3D5E`, midpoint, month end), dashed `#94A3B8` comparison series (`11월`), solid `2.4px` `#0F3D5E` current series (`12월`) with subtle `5.5%` marine area wash, interactive pointer click/drag scrubbing, `날짜별 금액 ▾` toggle revealing accessible `<input type="range">` scrubber, clickable current/previous period cumulative cards (drilling to that exact day), and collapsible `전체 날짜 표` accessible data table.
2. **Lower Asymmetric Insight Grid** (`1.18fr / 0.82fr` on desktop, stacked on `<= 900px`):
   - Rendered whenever `data.total > 0` **OR** `data.category_changes` has entries for the active currency (fixing `main`'s omission of prior-period-only changes when the current month is empty).
   - **Left — `CategoryBreakdown` + Full `category_changes` Elevation (Option B):**
     - Header: `카테고리별 지출` + active currency / `상위 3개 · 전월 동기간 대비`.
     - Shows top 3 major categories (expandable to all via `카테고리 전체 N개 보기 ▾`). Each row displays: major name, share % (with explicit refund/zero denominator note when `!allPositive`), tabular amount, **inline month-over-month delta** (`-48,000원` / `+24,000원` from `category_changes` when a comparison period exists), `4px` horizontal progress bar (`#0F3D5E` lead bar, `#94A3B8` others), and expand chevron revealing minor categories (and member breakdown in groups).
     - Footer bar includes `전월 대비 변동 항목 전체 비교 >` (when `category_changes` exist for the active currency), toggling a clean inline comparison list showing **all** returned `category_changes` for the currency (including categories spent only in the prior period), with current, previous, delta, and one-click period-comparison modal to drill into either period's transactions.
   - **Right Aside Stack:**
     - `MemberTotals` (group ledgers only): clean hairline list of members with avatar, display name (`· 나`), multi-currency totals or `공유 거래 없음`, clicking focuses that member.
     - `Recent` (`최근 거래`): up to 4 most recent rows with merchant, `검토 필요` semantic status marker (only when genuinely needed), date · category (or member in groups) · short card label, right-aligned tabular amount; clicking opens the route-backed **Transaction Inspector Drawer**.
     - Personal Review Callout (when `!group && review_count > 0`): crisp white panel with `3px` amber left rule (`자동 분류 검토 대기 N건`, `검토 열기 →`) jumping to review-filtered transactions.

#### View 2: `달력` (Calendar — Option B Unified Split Pane)
- **Desktop (`>= 1024px`) when a day is selected:** 2-column split (`minmax(0, 1.15fr) minmax(360px, 0.85fr)`) for **both personal and group** ledgers (when no day is selected, calendar expands cleanly across the full workspace width).
- **Calendar Grid:** Header (`날짜별 지출`, bold monthly net total, `OtherCurrencies` switcher, `오늘` button), 7-column hairline grid (`일`–`토`), roving keyboard focus (`ArrowLeft/Right/Up/Down`, `Home`, `End`), circular `#0F3D5E` today indicator, selected day tinted `#EDF3F8` with `#0F3D5E` border, future dates muted & `aria-disabled`, compact KRW/selected-currency net amount + subtle `취소` / negative marker.
- **Selected-Day Pane:** `DayBreakdown` (day title with `tabIndex={-1}` receiving focus on select, day totals, `날짜 해제` returning focus to the calendar cell, group member subtotals if group) + that day's transaction rows opening the Inspector Drawer.

#### View 3: `거래 내역` (Transactions — Option B Semantic Sortable Table)
- **Toolbar:** Inline search input (`가맹점, 카테고리, 금액 검색`, clear button, submit), `이번 달 / 최근 3개월` period selector when searching or custom range active, and personal `분류 검토` action bar (batch-confirm current page proposals, retry filtered failures, retry all) when in review/failed mode.
- **Desktop (`> 760px`) — Semantic `<table>`:**
  - Header bar: `{N}건의 거래`, multi-currency totals, personal `CSV` export download link (`./api/dashboard/personal/export?...`).
  - Proper `<table>` with `<thead>` columns:
    - **날짜** (sortable header toggling newest `""` ↔ `oldest`, with `aria-sort`)
    - **가맹점** (merchant + kind/status subline)
    - **카드** (or **결제한 사람 · 카드** in groups, with `ProfileAvatar`)
    - **카테고리** (category + `검토 필요` marker)
    - **순결제액** (right-aligned sortable header toggling `amount_high` ↔ `amount_low`, with `aria-sort` + `잠정` note)
  - **Smart date grouping:** When sorted chronologically (`""` or `oldest`), render clean subtle `#FAFBFD` date-group divider rows (`12월 6일 (일)`); when sorted by amount (`amount_high` or `amount_low`), omit group divider rows and display the date cleanly in the `날짜` column so consecutive dates never repeat awkwardly.
  - Clicking any row opens the route-backed **Transaction Inspector Drawer**, highlighting the selected row while the drawer is open.
- **Mobile (`<= 760px`):** Clean responsive 2-column stacked list grouped by date (or showing inline date on amount sort) with `>= 56px` tap rows and quick sort selector in the filter dialog.
- **Pagination:** Clean bottom bar (`이전`, `1–75건`, `다음`) preserving offset-out-of-bounds recovery.

#### Transaction Inspector Drawer (`TransactionInspector` — Option B Right-Side Drawer)
- Route-backed (`#/ledger/transactions/{id}` and `#/groups/{id}/transactions/{id}`) using Radix `Dialog` with focus trap, Escape handling, and busy-close guard.
- **Desktop (`>= 768px`):** Fixed right-hand `460px` slide-over drawer (`#FFFFFF`, `1px` left border, subtle dim backdrop keeping the ledger visible behind it).
- **Mobile (`< 768px`):** Bottom sheet (`max-height: 92dvh`, rounded top `14px`, safe-area bottom padding).
- **Layout:**
  - **Sticky Header:** Merchant name, full Korean date/weekday, close button, prominent tabular net amount band (`순결제액 · 잠정`), and when in personal review mode, compact review-queue progress bar (`current/total건`, `이전`, `잠시 보류`).
  - **Scrollable Body:** Hairline `<dl>` fact rows (owner avatar/name, card, status/kind, category), collapsible `분류 출처` & model reason, `PaymentHistory` (original approval + reversal entries + estimated/total reconciliation copy), Category Edit Form (major/minor selects, stale-revision conflict resolution card preserving dirty edits, personal `merchant_rule` display/delete + `앞으로 이 가맹점에 적용` checkbox, live `SharingImpact` gain/loss preview with focus management and 5-minute confirmation token), and collapsible `PrivateNotes` (`메모` + `태그` for personal owner only).
  - **Sticky Footer:** Context-aware primary CTA (`제안 분류 확인` / `분류 확인하고 다음 거래` / `분류 저장` / `확인하고 저장`, or `미분류로 확정` / `나중에 검토` when cleared, plus `확인 취소` when impact preview is open).
- **Focus restoration:** Preserves exact `main` post-close/post-refresh focus restoration (`data-ledger-row` by ID → nearest surviving row → result heading → workspace).
- **Read-only reuse (Sharing Preview — local-state backed, NOT route-backed):** Group NL Sharing Workbench opens the exact same drawer shell in `editable={false}` mode using component-local `privateId` state inside `GroupRoom` (matching `main`'s `groups.jsx` behavior). It intentionally does **not** push `#/ledger/transactions/{id}` or `#/groups/{id}/transactions/{id}` onto the hash URL, so unshared transactions stay strictly read-only, the in-progress `ShareWorkspace` draft and prompt history survive opening/closing previews, focus returns to the triggering preview row on close, and browser Back/Forward/reload cleanly discards the transient preview without leaking into personal edit mode.

---

### 7.2 Groups & Natural-Language Sharing (`#/groups`, `#/groups/{id}`, `#/invite/{token}`)

- **Group Directory (`#/groups`):** Header + `그룹 만들기` primary button revealing clean inline creation panel; hairline-bordered group card grid showing group name, member count, role, and right chevron.
- **Group Room (`#/groups/{id}`):**
  - Top back button (`← 뒤로`), group title + `{N}명 · 그룹장/구성원`, and on the `공유 장부` tab, a crisp interactive status button (`내 거래 공유 중` / `내 거래 공유 안 함` with lock icon) toggling `share=scope`.
  - Dismissible new-member visibility banner (`POST /activity/seen`) when `new_member_count > 0`.
  - Clean bottom-ruled tab bar: `공유 장부` | `구성원 관리` | `활동`.
  - **Visibility-aware polling & tab-switch revalidation *(architect call)*:**
    - `useGroupMetadata` refreshes `/groups/{id}?include_transactions=false` on focus, `visibilitychange`, and a 10s interval only while visible; any `401/403/404` immediately clears all cached room/ledger state and renders the access-error recovery view.
    - Inactive group tabs (`공유 장부`, `구성원 관리`, `활동`) do **not** run background polling while hidden.
    - Returning to a tab (`showView`) immediately revalidates group metadata and triggers a foreground refresh of the newly active tab. Specifically, when returning to `공유 장부` (or after any membership/sharing mutation), clear stale ledger rows and show the loading skeleton until fresh server authorization and sharing scope data return—never flashing potentially revoked transactions from an inactive tab.
- **NL Sharing Workbench (`share=scope` — Option B Desktop Split Pane):**
  - Expands cleanly above the group ledger when opened (never crowds the default ledger view when closed).
  - **Desktop (`>= 960px`) 2-column hairline-split workspace (`minmax(320px, 0.95fr) 1px minmax(0, 1.15fr)`):**
    - *Left Column (Scope & Authoring):* Current sharing rule summary + category-change notice + action controls (`현재 공유 중인 거래 보기`, `현재 범위 수정`, `새 범위로 교체`, `공유 중지`); natural-language prompt `<textarea>` (500 chars), collapsible multi-turn revision history (up to 10 turns), first-time quick examples (`식비만 공유`, `주말 거래만 공유`), `공유 범위 확인` / `초안 버리기` / `닫기`.
    - *Right Column (Live Review & Consent):* Displays either the currently shared transactions list (paginated 5/page) OR the active server draft review:
      - `검토한 공유 범위` heading (`tabIndex={-1}` focused when draft arrives), server-generated rule summary, amber-left-bordered `판단 기준` assumptions box, visibility notice (past + future + future members), audience & diff summary (`{groupName} · 구성원 N명 · 추가 A건 · 제외 B건`), `공유될 거래 | 새로 공유 | 공유에서 제외` segmented tabs, 5-row clickable preview (opening read-only `TransactionInspector`), pagination, and explicit primary `이 범위로 공유` confirmation button (disabled until preview loads and prompt textarea has no unsent edits).
      - Preserves `409` stale-draft reset with preserved prompt history.
  - **Mobile (`< 960px`):** Stacks Left Column directly above Right Column cleanly.
- **Members, Invitations & Activity:**
  - `구성원 관리`: Hairline member list (avatar, display name `· 나`, email, monthly shared transaction count, role, `내 그룹 별명` inline form, owner `내보내기` confirmation modal), owner `구성원 초대` form (with historical visibility warning), `초대 현황` table/list (status, retained-link indicator, last sent & expiry timestamps, resend/cancel actions), owner `그룹 정보 편집` inline form, and `그룹 나가기` section with role/last-member-aware confirmation modal.
  - `활동`: Paginated chronological activity log (`before` cursor), noting actor-only visibility for sharing events.
- **Invitation Page (`#/invite/{token}`):** Focused institutional card displaying target group, inviter, recipient account, history visibility notice, `거절` / `초대 수락` actions, and wrong-account switch / transient retry / terminal recovery.

---

### 7.3 Cards & CODEF Connection (`#/cards`, `#/cards/connect`, `#/cards/issuer/{code}`, `#/cards/{id}`)

- **Cards Overview:** Header + smart primary CTA (`카드사 연결` / `등록할 카드 선택` / `카드사 다시 인증`).
  - **Registered Cards Grid:** Crisp `1.586:1` Swiss card plates inside clean hairline tiles. Each card displays either the attributed 2017 ARKO NH 문화누리카드 image (strict alias match only) or a refined CardNote plate (pure white issuer wordmark plaque + minimal institutional dark/slate plate tailored subtly per issuer + masked last-4 tabular digits), card label, masked number, and unavailable warning if applicable.
  - **Archived Cards:** Collapsible `<details>` (`수집을 중단한 카드 N장`) with `이전 거래 보기 →`.
  - **Connected Issuers Panel:** Hairline rows with uniform white issuer wordmark container, issuer name, freshness/sync status (`마지막 갱신`, `데이터 기준`, `다시 인증 필요` / `마지막 조회 실패` / `연결 해제 확인 필요`), and direct actions (`보유 카드 관리`, `등록할 카드 선택`, `카드사 다시 인증`).
- **3-Step Connect Wizard (`#/cards/connect`):** Horizontal hairline stepper (`1 카드사 선택` → `2 카드사 연결` → `3 등록할 카드 선택`), 7-issuer grid (NH, 삼성, 신한 prioritized), security disclosure + mock-mode guidance (`demo`/`demo`), selectable discovered cards with checkboxes, and step-4 registration summary linking straight to imported transactions.
- **Issuer Holdings & Card Detail:** Preserves discover reload, partial-refresh retry, unregister modal, disconnect modal (mock vs live CODEF copy), and focus restoration to trigger buttons.

---

### 7.4 Auth, Verification & Public Info (`#/login`, `#/register`, `#/forgot`, `#/reset`, `#/verify`, `#/help`, `#/privacy`, `#/terms`)

- **Desktop Split Gate (`44%` / `56%`):**
  - Left column (`#0F3D5E` deep marine institutional surface): Light `CardNote` brand mark at top; crisp headline `"내 카드 지출을 한눈에, 공유는 확인한 범위만."` + 1 concise sentence; a clean, flat Swiss hairline ledger specimen card (`#FFFFFF`, zero tilt/rotation!) showing an example monthly total (`₩1,428,500`), 2-line comparison delta, and a `가족 장부 · 확인한 조건만 공유` footer; bottom security note (`확인한 범위만 그룹에 공유됩니다`).
  - Right column (`#FFFFFF`): Clean centered form (`max-width: 380px`) with route-focused `<h1>`, spacious `44px` hairline inputs, password visibility toggles, primary `#0F3D5E` submit button, and bottom legal nav (`개인정보 처리방침`, `이용약관`, `도움말·문의`).
- **Mobile (`<= 820px`):** Single-column white surface with `CardNote` wordmark, brief 2-line orientation, and immediate form above the fold.
- Preserves full email verification screen (auto-verify token, 1s countdown resend timer, inline email correction, visibility/focus recheck, switch account), password reset request/confirm, privacy/terms articles, and help/support form with reference number output.

---

### 7.5 Account Settings (`#/settings`, `#/settings/email/{token}`)

- Single-column institutional settings container (`max-width: 720px`) with `← 뒤로` and `<h1>내 계정</h1>`, divided into 3 clean hairline-ruled panels:
  1. **프로필:** Interactive circular avatar upload (`<= 5MB`, WebP `320×320` crop modal with zoom/X/Y sliders + delete confirmation modal) and inline display-name editor.
  2. **로그인 및 보안:** Login email row with verified semantic badge, email change/verification modal, pending-change banner with deadline & cancel confirmation modal, `/settings/email/{token}` preview & confirm modal, password reset trigger, and logout action.
  3. **데이터 관리:** JSON account export (programmatic blob download verifying `application/json` content-type) and `계정 삭제` confirmation modal requiring current password + literal `"계정 삭제"` input with `active_connections`/`older_connections` recovery links.
- Footer link to `도움말 및 문의`.

---

## 8. Frontend Code Architecture & Parallel `astra` Execution Plan

```text
frontend/
├── index.html                    # theme-color="#F7F8FA", entry /src/main.jsx
├── vite.config.js                # unchanged: base "./", assetsDir "static/ui", /api proxy
├── jsconfig.json                 # unchanged: "@/*" -> "./src/*"
├── scripts/publish-ui.mjs        # unchanged: atomic copy to ledger/static/
└── src/
    ├── main.jsx                  # imports @fontsource-variable/noto-sans-kr, theme.css, App
    ├── styles/
    │   └── theme.css             # Tailwind v4 @import + @theme Swiss tokens, tabular-nums, a11y, reduced-motion
    ├── core/
    │   ├── client.js             # ./api/ fetch wrapper, error/Retry-After, money/date/month formatters
    │   ├── navigation.js         # exact hash route parser, legacy redirects, next allowlist, routeTarget
    │   ├── ledger-filters.js     # exact ledger query parser/serializer + validation
    │   ├── session.js            # history owner/previous helpers, cross-tab localStorage sync, useApiQuery
    │   ├── card-assets.js        # licensed issuer marks & NH 2017 문화누리카드 matcher
    │   ├── spending-trend.js     # pure daily cumulative builder (preserved + tested)
    │   └── transaction-utils.js  # type/category labels, card short labels, category_changes & sort helpers
    ├── ui/
    │   ├── Brand.jsx             # CardNote geometric emblem + wordmark
    │   ├── Button.jsx            # cva variants (primary, secondary, ghost, danger)
    │   ├── Dialogs.jsx           # Modal (centered) + Drawer (desktop right slide-over / mobile bottom sheet)
    │   ├── SegmentedControl.jsx  # connected tab/view switcher
    │   ├── Feedback.jsx          # Avatar, EmptyState, ErrorState, Skeleton, InlineNotice, StatusBadge
    │   └── AppShell.jsx          # 232px Sidebar + group tree + Mobile top/bottom chrome + skip link
    └── features/
        ├── auth/                 # AuthShell, CredentialsForm, RecoveryForm, VerificationView, LegalAndHelp
        ├── ledger/               # Dashboard, LedgerControls, BalanceSheet, SpendingTrendSvg,
        │                         # CategoryBreakdown, CalendarSplitView, TransactionsTable,
        │                         # TransactionInspector, FilterDialog, ComparisonModal
        ├── groups/               # GroupDirectory, GroupRoom, SharingWorkbench,
        │                         # MembersPanel, ActivityPanel, InvitationView, ConfirmDialog
        ├── cards/                # CardsOverview, CardPlate, ConnectWizard, IssuerHoldings, CardDetail
        └── settings/             # SettingsPage, AvatarCropper, EmailChangeSection, AccountRemoval
```

- **Cleanup:** Remove legacy `frontend/src/product/` and unused `frontend/src/components/ui/` + `frontend/components.json` (or update `components.json` only if needed; removing dead shadcn boilerplate prevents dual styling sources).
- **Testing & Verification:**
  - Pure JS unit tests via Node `node --test`: `spending-trend.test.js`, `navigation.test.js`, `ledger-filters.test.js`, `transaction-utils.test.js`.
  - Production Vite build (`vite build`) + `tests/test_app.py` (and full `python -m unittest discover -s tests`).
  - Headless Playwright + `/snap/bin/chromium` end-to-end verification against an isolated mock-mode FastAPI server (temporary SQLite DB, zero touch on live data), capturing & visually inspecting desktop (`1440×900`) and mobile (`390×844`) screenshots across Auth, Personal Ledger (Stats, Calendar, Transactions, Inspector Drawer), Group Room (NL Sharing Workbench, Members, Activity), Cards (Connect + Overview), and Settings, checking every item in `gemini-frontend-design`'s Pre-Delivery Checklist.

---

## 9. Decisions Explicitly Left to the Builder

- Internal component prop naming, React hook decomposition, and file splitting within each `src/features/<domain>/` folder.
- Exact responsive breakpoint tuning between `768px` and `1100px` (provided desktop `>= 1280px` and mobile `390×844` hit all layout & zero-overflow goals).
- Exact Lucide icon selection and stroke weights (`1.75`–`2.0`), skeleton loading placeholder shapes, and subtle hover micro-transitions within the `150ms–200ms` ease-out envelope.
- Whether `frontend/components.json` and `frontend/src/lib/utils.js` are deleted or folded into `src/ui/cn.js` (leaving zero unused files).
