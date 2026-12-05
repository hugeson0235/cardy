import { useEffect, useRef, useState } from "react"
import { BookOpen, ChevronDown, ChevronRight, CreditCard, UsersRound } from "lucide-react"
import { Brand } from "./Brand.jsx"
import { cn } from "./cn.js"
import { InlineNotice, ProfileAvatar } from "./Feedback.jsx"

const NAV_PAGES = [
  { path: "/ledger", label: "내 가계부", icon: BookOpen },
  { path: "/cards", label: "카드 관리", icon: CreditCard },
  { path: "/groups", label: "그룹", icon: UsersRound },
]

function InternalLink({ to, navigate, children, onClick, ...props }) {
  return (
    <a
      {...props}
      href={`#${to}`}
      onClick={(event) => {
        onClick?.(event)
        if (
          event.defaultPrevented ||
          event.button ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return
        }
        event.preventDefault()
        navigate(to)
      }}
    >
      {children}
    </a>
  )
}

function SidebarNav({ active, groupId, groups, navigate, ledgerDestination }) {
  const containerRef = useRef(null)
  const [expanded, setExpanded] = useState(active === "/groups" || Boolean(groupId))

  useEffect(() => {
    if (active === "/groups" || groupId) {
      setExpanded(true)
    }
  }, [active, groupId])

  useEffect(() => {
    const nav = containerRef.current
    const current = expanded && groupId && nav?.querySelector("li a[aria-current=page]")
    if (!current) return
    const row = current.getBoundingClientRect()
    const area = nav.getBoundingClientRect()
    if (row.top < area.top) nav.scrollTop += row.top - area.top
    if (row.bottom > area.bottom) nav.scrollTop += row.bottom - area.bottom
  }, [expanded, groupId, groups])

  return (
    <nav ref={containerRef} className="side-nav" aria-label="주 메뉴">
      {NAV_PAGES.map(({ path, label, icon: Icon }) => {
        if (path === "/groups") {
          const groupRootActive = active === "/groups" && !groupId
          return (
            <div key={path} className="grid gap-1">
              <div
                className={cn(
                  "flex items-center gap-0.5 rounded-[var(--radius-control)] transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
                  active === "/groups" && "bg-accent-soft/65",
                )}
              >
                <InternalLink
                  to={path}
                  navigate={navigate}
                  aria-current={groupRootActive ? "page" : undefined}
                  className={cn(
                    "flex min-h-[42px] min-w-0 flex-1 items-center gap-2.5 rounded-[var(--radius-control)] px-3 text-sm transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
                    groupRootActive
                      ? "bg-accent-soft font-semibold text-accent"
                      : "font-medium text-ink-secondary hover:bg-hover hover:text-ink",
                  )}
                >
                  <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
                  <span className="truncate">{label}</span>
                </InternalLink>
                <button
                  type="button"
                  data-icon-button=""
                  aria-label={expanded ? "가입한 그룹 접기" : "가입한 그룹 펼치기"}
                  aria-expanded={expanded}
                  aria-controls="side-group-list"
                  onClick={() => setExpanded((prev) => !prev)}
                  className="mr-1 inline-grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-pill)] text-ink-tertiary transition-[background-color,color,transform] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover hover:text-ink"
                >
                  <ChevronDown
                    size={15}
                    strokeWidth={1.85}
                    aria-hidden="true"
                    className={cn(
                      "transition-transform duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
                      !expanded && "-rotate-90",
                    )}
                  />
                </button>
              </div>

              <ul
                id="side-group-list"
                hidden={!expanded}
                className="m-0 ml-5 grid list-none gap-0.5 border-l border-border p-0 pl-2.5"
              >
                {groups.map((group) => {
                  const isCurrent = groupId === group.id
                  return (
                    <li key={group.id}>
                      <InternalLink
                        to={`/groups/${group.id}`}
                        navigate={navigate}
                        aria-current={isCurrent ? "page" : undefined}
                        className={cn(
                          "flex min-h-[36px] items-center justify-between gap-2 rounded-[var(--radius-pill)] px-2.5 py-1.5 text-[13px] transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
                          isCurrent
                            ? "bg-accent-soft font-semibold text-accent"
                            : "font-medium text-ink-secondary hover:bg-hover hover:text-ink",
                        )}
                      >
                        <span className="min-w-0 truncate">{group.name}</span>
                        {group.member_count != null && (
                          <span
                            className={cn(
                              "shrink-0 tabular-nums text-[13px]",
                              isCurrent ? "text-accent" : "text-ink-tertiary",
                            )}
                          >
                            {group.member_count}명
                          </span>
                        )}
                      </InternalLink>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        }

        const to = path === "/ledger" ? ledgerDestination : path
        const isActive = active === path
        return (
          <InternalLink
            key={path}
            to={to}
            navigate={navigate}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "flex min-h-[42px] items-center gap-2.5 rounded-[var(--radius-control)] px-3 text-sm transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
              isActive
                ? "bg-accent-soft font-semibold text-accent"
                : "font-medium text-ink-secondary hover:bg-hover hover:text-ink",
            )}
          >
            <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
            <span className="truncate">{label}</span>
          </InternalLink>
        )
      })}
    </nav>
  )
}

/**
 * Swiss institutional workspace shell with 232px sticky sidebar, mobile top/bottom bars, and skip link.
 */
export function AppShell({
  user,
  active,
  groupId,
  groups = [],
  ledgerDestination = "/ledger",
  pageLabel,
  notice,
  onDismissNotice,
  navigate,
  workAreaRef,
  children,
}) {
  const displayName = user?.name || user?.email || "사용자"
  const noticeText = typeof notice === "string" ? notice : notice?.message

  return (
    <div className="app-shell">
      <a
        className="skip-control"
        href="#work-area"
        onClick={(event) => {
          event.preventDefault()
          const target = workAreaRef?.current || document.getElementById("work-area")
          target?.focus()
        }}
      >
        본문으로 이동
      </a>

      <aside className="side-rail">
        <div className="px-2">
          <InternalLink
            to={ledgerDestination}
            navigate={navigate}
            aria-label="CardNote 홈"
            className="inline-flex rounded-[var(--radius-control)] p-1"
          >
            <Brand />
          </InternalLink>
        </div>

        <SidebarNav
          active={active}
          groupId={groupId}
          groups={groups}
          navigate={navigate}
          ledgerDestination={ledgerDestination}
        />

        <div className="border-t border-border pt-3">
          <InternalLink
            to="/settings"
            navigate={navigate}
            aria-label="내 계정"
            aria-current={active === "/settings" ? "page" : undefined}
            title={user?.email ? `${displayName} · ${user.email}` : displayName}
            className={cn(
              "grid grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-[var(--radius-control)] border px-2.5 py-2 transition-[background-color,border-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
              active === "/settings"
                ? "border-accent/25 bg-accent-soft"
                : "border-transparent bg-surface hover:border-border hover:bg-hover",
            )}
          >
            <ProfileAvatar name={displayName} src={user?.avatar_url} size="md" />
            <div className="min-w-0">
              <strong className="block truncate text-[13px] leading-snug font-semibold text-ink">
                {displayName}
              </strong>
              <span className="block truncate text-[13px] leading-snug text-ink-tertiary">
                내 계정
              </span>
            </div>
            <ChevronRight size={15} strokeWidth={1.85} className="text-ink-tertiary" aria-hidden="true" />
          </InternalLink>
        </div>
      </aside>

      <div className="main-column">
        <header className="mobile-topbar">
          <InternalLink
            to={ledgerDestination}
            navigate={navigate}
            aria-label="CardNote 홈"
            className="inline-flex min-h-[44px] items-center rounded-[var(--radius-control)] py-1"
          >
            <Brand size="sm" />
          </InternalLink>
          {active !== "/settings" && (
            <InternalLink
              to="/settings"
              navigate={navigate}
              aria-label="내 계정"
              className="inline-grid h-11 w-11 -mr-1.5 place-items-center rounded-full"
            >
              <ProfileAvatar name={displayName} src={user?.avatar_url} size="sm" />
            </InternalLink>
          )}
        </header>

        <main
          ref={workAreaRef}
          id="work-area"
          tabIndex={-1}
          aria-label={pageLabel}
          className="work-area"
        >
          <div aria-live="polite" aria-atomic="true">
            <InlineNotice message={noticeText} onDismiss={onDismissNotice} />
          </div>
          {children}
        </main>
      </div>

      <nav className="bottom-nav" aria-label="모바일 메뉴">
        {NAV_PAGES.map(({ path, label, icon: Icon }) => {
          const to = path === "/ledger" ? ledgerDestination : path
          const isActive = active === path
          return (
            <InternalLink
              key={path}
              to={to}
              navigate={navigate}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "grid min-h-[48px] place-content-center justify-items-center gap-0.5 rounded-[var(--radius-control)] px-2 py-1 text-[13px] leading-tight transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
                isActive
                  ? "bg-accent-soft font-semibold text-accent"
                  : "font-medium text-ink-secondary hover:text-ink",
              )}
            >
              <Icon size={18} strokeWidth={1.85} aria-hidden="true" />
              <span>{label}</span>
            </InternalLink>
          )
        })}
      </nav>
    </div>
  )
}
