import { useEffect, useId, useRef, useState } from "react"
import { Eye, EyeOff, LockKeyhole } from "lucide-react"
import { Brand } from "../../ui/Brand.jsx"
import { cn } from "../../ui/cn.js"
import { authTarget } from "./auth-utils.js"

export const AUTH_LABEL_CLASS = "grid min-w-0 gap-1.5 text-sm font-medium text-ink"

export const AUTH_FIELD_CLASS =
  "min-h-[44px] w-full min-w-0 rounded-[var(--radius-control)] border border-border-strong bg-surface px-3.5 py-2.5 text-sm leading-[1.4] text-ink placeholder:text-ink-tertiary transition-[border-color,background-color] duration-[160ms] ease-[var(--ease-swiss)] focus:border-accent focus:outline-none focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"

/**
 * Hash-aware internal link preserving browser middle-click and modifier-key navigation.
 */
export function AuthLink({ to, navigate, children, className, onClick, ...props }) {
  return (
    <a
      {...props}
      href={`#${to}`}
      className={className}
      onClick={(event) => {
        onClick?.(event)
        if (
          !navigate ||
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

/**
 * Route-focused primary heading for auth, recovery, verification, and legal views.
 */
export function AuthHeading({ children }) {
  const headingRef = useRef(null)
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true })
  }, [children])

  return (
    <h1
      ref={headingRef}
      tabIndex={-1}
      className="text-[24px] leading-[1.25] font-bold tracking-[-0.03em] text-ink break-words focus:outline-none focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
    >
      {children}
    </h1>
  )
}

/**
 * Accessible alert banner for auth form and verification errors.
 */
export function AuthError({ message }) {
  if (!message) return null
  return (
    <p
      role="alert"
      className="rounded-[var(--radius-control)] border border-[#FECACA] bg-negative-soft px-3.5 py-2.5 text-[13px] leading-[1.5] text-negative break-words"
    >
      {message}
    </p>
  )
}

/**
 * Password input with accessible 44px visibility toggle button.
 */
export function PasswordField({ name = "password", label = "비밀번호", create = false }) {
  const [visible, setVisible] = useState(false)
  const id = useId()

  return (
    <div className={AUTH_LABEL_CLASS}>
      <label htmlFor={id}>{label}</label>
      <div className="relative">
        <input
          id={id}
          name={name}
          type={visible ? "text" : "password"}
          autoComplete={create ? "new-password" : "current-password"}
          placeholder={create ? "8자 이상 입력" : "비밀번호 입력"}
          required
          minLength={create ? 8 : undefined}
          maxLength={1024}
          className={cn(AUTH_FIELD_CLASS, "pr-12")}
        />
        <button
          type="button"
          data-icon-button=""
          aria-label={label + (visible ? " 숨기기" : " 표시")}
          aria-pressed={visible}
          onClick={() => setVisible((value) => !value)}
          className="absolute top-1/2 right-0.5 inline-grid h-11 w-11 -translate-y-1/2 place-items-center rounded-[var(--radius-pill)] text-ink-tertiary transition-[background-color,color] duration-[160ms] ease-[var(--ease-swiss)] hover:bg-hover hover:text-ink"
        >
          {visible ? <EyeOff size={18} strokeWidth={1.85} aria-hidden="true" /> : <Eye size={18} strokeWidth={1.85} aria-hidden="true" />}
        </button>
      </div>
    </div>
  )
}

const FOOTER_LINK_CLASS =
  "inline-flex min-h-[44px] items-center text-[13px] font-medium text-ink-secondary transition-[color] duration-[160ms] ease-[var(--ease-swiss)] hover:text-accent"

/**
 * Swiss Architectural Light auth shell: 44/56 split on desktop (>820px), direct single-column on mobile.
 */
export function AuthShell({ children, navigate, context }) {
  return (
    <main
      aria-label="CardNote 계정"
      className="min-h-dvh bg-surface min-[821px]:grid min-[821px]:grid-cols-[44%_56%]"
    >
      <aside className="hidden min-[821px]:flex min-[821px]:flex-col min-[821px]:justify-between bg-accent px-8 py-10 text-white lg:px-12 xl:px-14 xl:py-12">
        <div>
          <Brand light />
        </div>

        <div className="my-auto max-w-[420px] py-8">
          <h2 className="text-[28px] leading-[1.24] font-bold tracking-[-0.03em] text-white break-keep lg:text-[32px]">
            내 카드 지출을 한눈에, 공유는 확인한 범위만.
          </h2>
          <p className="mt-3.5 text-[15px] leading-[1.6] text-white/85 break-keep">
            카드 거래를 월별로 정리하고, 내가 확인한 조건의 거래만 그룹과 공유하세요.
          </p>

          <div
            aria-hidden="true"
            className="mt-8 overflow-hidden rounded-[var(--radius-panel)] border border-white/15 bg-surface text-ink"
          >
            <div className="p-5">
              <div className="text-[13px] font-medium text-ink-secondary">12월 카드 지출</div>
              <div className="mt-1.5 text-[28px] leading-[1.15] font-bold tracking-[-0.03em] text-ink tabular-nums">
                1,428,500원
              </div>
              <div className="mt-3 grid gap-1 text-[13px] leading-[1.45] text-ink-secondary tabular-nums">
                <p>
                  지난달 같은 기간보다 <strong className="font-semibold text-positive">84,200원</strong> 덜 썼어요
                </p>
                <p>전월 동기간 1,512,700원 대비 5.6% 감소</p>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-border bg-surface-footer px-5 py-3 text-[13px] font-medium text-ink-secondary">
              <span>가족 장부 · 확인한 조건만 공유</span>
              <LockKeyhole size={14} strokeWidth={1.85} className="text-accent" />
            </div>
          </div>
        </div>

        <p className="flex items-center gap-2 text-[13px] font-medium text-white/85">
          <LockKeyhole size={15} strokeWidth={1.85} aria-hidden="true" />
          <span>확인한 범위만 그룹에 공유됩니다</span>
        </p>
      </aside>

      <section className="flex min-h-dvh flex-col bg-surface px-5 pt-[max(24px,env(safe-area-inset-top))] pb-10 min-[821px]:px-10 min-[821px]:py-12">
        <div className="mx-auto w-full max-w-[380px] min-[821px]:my-auto">
          <div className="mb-6 min-[821px]:hidden">
            <Brand />
            <div className="mt-3.5 grid gap-1 text-[13px] leading-[1.55] text-ink-secondary">
              <p>카드 거래를 월별로 정리하는 가계부예요.</p>
              <p className="flex items-center gap-1.5">
                <LockKeyhole size={14} strokeWidth={1.85} className="shrink-0 text-accent" aria-hidden="true" />
                <span>확인한 범위만 그룹에 공유됩니다.</span>
              </p>
            </div>
          </div>

          {children}

          <nav className="mt-7 flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-3.5" aria-label="서비스 안내">
            <AuthLink to={authTarget("/privacy", context)} navigate={navigate} className={FOOTER_LINK_CLASS}>
              개인정보 처리방침
            </AuthLink>
            <AuthLink to={authTarget("/terms", context)} navigate={navigate} className={FOOTER_LINK_CLASS}>
              이용약관
            </AuthLink>
            <AuthLink to={authTarget("/help", context)} navigate={navigate} className={FOOTER_LINK_CLASS}>
              도움말·문의
            </AuthLink>
          </nav>
        </div>
      </section>
    </main>
  )
}
