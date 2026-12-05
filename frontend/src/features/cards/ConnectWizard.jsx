import { useEffect, useId, useRef, useState } from "react"
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, ChevronRight, Eye, EyeOff, LockKeyhole } from "lucide-react"
import { dateLabel, formatNumber, request } from "../../core/client.js"
import { Button } from "../../ui/Button.jsx"
import { StatusBadge } from "../../ui/Feedback.jsx"
import { cn } from "../../ui/cn.js"
import { CardPreview, IssuerMark } from "./CardPlate.jsx"
import {
  connectStageFor,
  reconcileSelectedCardIds,
  sortIssuersForConnect,
  transactionsPath,
} from "./cards-utils.js"

const WIZARD_STEPS = ["카드사 선택", "카드사 연결", "등록할 카드 선택"]

const FIELD_CLASS =
  "min-h-[44px] w-full min-w-0 rounded-[var(--radius-control)] border border-border-strong bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-ink-tertiary transition-[border-color,background-color] duration-[160ms] ease-[var(--ease-swiss)] focus:border-accent focus:outline-none disabled:bg-subtle disabled:text-ink-tertiary"

function HelpLink({ navigate, children }) {
  return (
    <a
      href="#/help?topic=cards"
      data-inline-link=""
      onClick={(event) => {
        if (!navigate || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        navigate("/help?topic=cards")
      }}
      className="font-semibold text-accent underline-offset-4 hover:underline"
    >
      {children}
    </a>
  )
}

function ConnectionHelp({ loginError = false, navigate }) {
  return (
    <div className="grid gap-2 border-t border-border pt-4 text-[13px] leading-relaxed text-ink-secondary">
      {!loginError && (
        <details>
          <summary className="cursor-pointer font-semibold text-ink">내 카드사가 없어요</summary>
          <p className="mt-1.5">
            이 목록의 카드사만 현재 아이디와 비밀번호로 연결할 수 있어요. 다른 카드사의 지원 여부는{" "}
            <HelpLink navigate={navigate}>도움말·문의</HelpLink>에서 물어볼 수 있어요.
          </p>
        </details>
      )}
      <details>
        <summary className="cursor-pointer font-semibold text-ink">로그인이 안 돼요</summary>
        <p className="mt-1.5">
          카드사 홈페이지에서 먼저 로그인해 보세요. 추가 인증을 요구하거나 오류가 계속되면 카드사와 오류 메시지를{" "}
          <HelpLink navigate={navigate}>도움말·문의</HelpLink>로 알려 주세요.
        </p>
      </details>
    </div>
  )
}

/**
 * Post-registration transaction import summary linking straight to the imported ledger slice.
 */
export function RegistrationSummary({ summary, navigate, onManage }) {
  const cards = summary.cards ?? []
  return (
    <div className="grid gap-3">
      <p className="tabular-nums text-base font-semibold tracking-[-0.02em] text-ink">
        {formatNumber(cards.length)}장 등록 · {formatNumber(summary.transaction_count ?? 0)}건 가져옴
      </p>
      <p className="tabular-nums text-sm text-ink-secondary">
        {dateLabel(summary.start)}~{dateLabel(summary.end)} 거래를 확인했어요.
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-2.5">
        <Button
          type="button"
          variant="primary"
          onClick={() => navigate(transactionsPath(cards, summary.start, summary.end))}
        >
          <span>가져온 거래 보기</span>
          <ArrowUpRight size={16} strokeWidth={1.85} aria-hidden="true" />
        </Button>
        {onManage && (
          <Button type="button" variant="secondary" onClick={onManage}>
            카드 관리
          </Button>
        )}
      </div>
    </div>
  )
}

/**
 * 3-step CODEF card connection wizard plus step-4 registration summary.
 */
export function ConnectWizard({
  overview,
  startIssuer = "",
  reconnect = false,
  onChange,
  onClose,
  onManage,
  navigate,
}) {
  const [issuer, setIssuer] = useState(startIssuer)
  const [stage, setStage] = useState(() =>
    connectStageFor(startIssuer, overview?.connections, overview?.issuers, reconnect),
  )
  const [error, setError] = useState("")
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [chosen, setChosen] = useState([])
  const [summary, setSummary] = useState(null)

  const headingRef = useRef(null)
  const mountedRef = useRef(true)
  const controllerRef = useRef(null)
  const requestGenRef = useRef(0)
  const usernameId = useId()
  const passwordId = useId()

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      requestGenRef.current += 1
      controllerRef.current?.abort()
      controllerRef.current = null
    }
  }, [])

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true })
  }, [stage, issuer])

  const connections = overview?.connections ?? []
  const supportedIssuers = overview?.issuers ?? []
  const cards = overview?.cards ?? []

  const activeLink = (code) =>
    connections.find((row) => row.issuer === code && !row.disconnect_pending)
  const supported = (code) => supportedIssuers.some((row) => row.code === code)

  const link = activeLink(issuer)
  const pendingDisconnect = connections.find(
    (row) => row.issuer === issuer && row.disconnect_pending,
  )
  const issuers = sortIssuersForConnect(supportedIssuers, connections)
  const discovered = cards.filter((card) => card.issuer === issuer && card.available)
  const options = discovered.filter((card) => !card.registered)
  const selectedIds = reconcileSelectedCardIds(chosen, cards, issuer)
  const issuerName = issuers.find((option) => option.code === issuer)?.name || issuer
  const isMock = overview?.mode === "mock"

  function selectIssuer(code) {
    setIssuer(code)
    setError("")
    setVisible(false)
    setChosen([])
    setStage(connectStageFor(code, connections, supportedIssuers))
  }

  function previousStep() {
    setError("")
    setVisible(false)
    setChosen([])
    setStage(1)
  }

  async function discover(event) {
    event.preventDefault()
    if (busy) return
    if (pendingDisconnect) {
      setStage(1)
      return
    }
    const fields = new FormData(event.currentTarget)
    const username = String(fields.get("id") ?? "")
    const password = String(fields.get("password") ?? "")

    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const gen = (requestGenRef.current += 1)

    setBusy(true)
    setError("")
    try {
      const result = await request("/cards/connections", {
        method: "POST",
        body: { issuer, username, password },
        signal: controller.signal,
      })
      if (controller.signal.aborted || !mountedRef.current || requestGenRef.current !== gen) return
      onChange?.(result)
      setChosen([])
      setStage(3)
    } catch (issue) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        requestGenRef.current !== gen ||
        issue?.name === "AbortError"
      ) {
        return
      }
      setError(issue.message)
      if (issue.status !== 409) {
        try {
          const fresh = await request("/cards", { signal: controller.signal })
          if (controller.signal.aborted || !mountedRef.current || requestGenRef.current !== gen) return
          onChange?.(fresh)
          if (
            !link &&
            fresh.connections.some(
              (connection) => connection.issuer === issuer && !connection.disconnect_pending,
            )
          ) {
            setError(
              `${issue.message} 카드사 연결은 저장됐어요. 보유 카드 확인을 다시 시도할 수 있어요.`,
            )
            setStage(3)
          }
        } catch {
          // Retain original connection error if fallback overview fetch fails.
        }
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
      }
      if (mountedRef.current && requestGenRef.current === gen) {
        setBusy(false)
      }
    }
  }

  async function loadChoices() {
    if (busy || reloading) return
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const gen = (requestGenRef.current += 1)

    setError("")
    setReloading(true)
    try {
      const result = await request(`/cards/connections/${issuer}/discover`, {
        method: "POST",
        signal: controller.signal,
      })
      if (controller.signal.aborted || !mountedRef.current || requestGenRef.current !== gen) return
      setChosen((ids) => reconcileSelectedCardIds(ids, result.cards, issuer))
      onChange?.(result)
    } catch (issue) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        requestGenRef.current !== gen ||
        issue?.name === "AbortError"
      ) {
        return
      }
      setError(issue.message)
      try {
        const fresh = await request("/cards", { signal: controller.signal })
        if (!controller.signal.aborted && mountedRef.current && requestGenRef.current === gen) {
          setChosen((ids) => reconcileSelectedCardIds(ids, fresh.cards, issuer))
          onChange?.(fresh)
        }
      } catch {
        // Retain discover error.
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
      }
      if (mountedRef.current && requestGenRef.current === gen) {
        setReloading(false)
      }
    }
  }

  async function register(event) {
    event.preventDefault()
    const validCardIds = reconcileSelectedCardIds(chosen, cards, issuer)
    if (busy || reloading || !validCardIds.length) {
      if (!validCardIds.length && chosen.length) setChosen([])
      return
    }
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const gen = (requestGenRef.current += 1)

    setBusy(true)
    setError("")
    try {
      const result = await request("/cards/register", {
        method: "POST",
        body: { card_ids: validCardIds },
        signal: controller.signal,
      })
      if (controller.signal.aborted || !mountedRef.current || requestGenRef.current !== gen) return
      onChange?.(result)
      if (result.registration) {
        setSummary(result.registration)
        setStage(4)
      } else {
        onManage?.()
      }
    } catch (issue) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        requestGenRef.current !== gen ||
        issue?.name === "AbortError"
      ) {
        return
      }
      setError(issue.message)
      try {
        const fresh = await request("/cards", { signal: controller.signal })
        if (!controller.signal.aborted && mountedRef.current && requestGenRef.current === gen) {
          setChosen((ids) => reconcileSelectedCardIds(ids, fresh.cards, issuer))
          onChange?.(fresh)
        }
      } catch {
        // Retain registration error.
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
      }
      if (mountedRef.current && requestGenRef.current === gen) {
        setBusy(false)
      }
    }
  }

  const activeStage = pendingDisconnect && stage < 4 ? 1 : stage
  const title =
    activeStage === 1
      ? "카드사 선택"
      : activeStage === 2
        ? `${issuerName} 연결`
        : activeStage === 3
          ? "등록할 카드 선택"
          : "카드를 등록했어요"

  return (
    <section
      aria-labelledby="connect-title"
      className="grid min-w-0 gap-5 rounded-[var(--radius-panel)] border border-border bg-surface p-5 sm:p-6"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1
          id="connect-title"
          ref={headingRef}
          tabIndex={-1}
          className="text-[24px] leading-tight font-bold tracking-[-0.03em] text-ink outline-none focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
        >
          {title}
        </h1>
        {stage < 4 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClose}
            disabled={busy || reloading}
          >
            연결 화면 닫기
          </Button>
        )}
      </header>

      <ol
        aria-label="연결 단계"
        className="m-0 grid grid-cols-3 items-start gap-2 border-b border-border pb-4 p-0 list-none sm:gap-4"
      >
        {WIZARD_STEPS.map((label, position) => {
          const stepNumber = position + 1
          const current = activeStage === stepNumber
          const completed = activeStage > stepNumber
          return (
            <li
              key={label}
              aria-current={current ? "step" : undefined}
              className={cn(
                "flex min-w-0 items-start gap-1.5 text-[13px] leading-snug sm:items-center sm:gap-2",
                current ? "font-semibold text-ink" : completed ? "font-medium text-accent" : "font-medium text-ink-tertiary",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "tabular-nums inline-grid h-5 w-5 shrink-0 place-items-center rounded-full text-[13px] font-semibold",
                  current
                    ? "bg-accent text-white"
                    : completed
                      ? "bg-accent-soft text-accent"
                      : "bg-subtle text-ink-secondary",
                )}
              >
                {completed ? <Check size={13} strokeWidth={2.2} /> : stepNumber}
              </span>
              <span className="min-w-0 break-keep">{label}</span>
            </li>
          )
        })}
      </ol>

      {activeStage === 1 && (
        <div className="grid gap-5">
          {pendingDisconnect && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-warning-border bg-warning-soft px-4 py-3 text-[13px] text-warning"
            >
              <span className="min-w-0 flex-1">
                {pendingDisconnect.issuer_name} 연결 해제가 아직 완료되지 않았어요. 보유 카드 관리에서 연결 해제를 먼저 마쳐 주세요.
              </span>
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={() => navigate(`/cards/issuer/${pendingDisconnect.issuer}`)}
              >
                연결 해제 상태 확인
              </Button>
            </div>
          )}
          <div
            aria-label="카드사 선택"
            className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
          >
            {issuers.map(({ code, name }) => {
              const existing = connections.find((connection) => connection.issuer === code)
              const statusNote = existing
                ? existing.disconnect_pending
                  ? "연결 해제 확인 필요"
                  : existing.sync_status === "reauth"
                    ? "다시 인증 필요"
                    : "연결됨 · 카드 선택"
                : ""
              return (
                <button
                  key={code}
                  type="button"
                  disabled={Boolean(existing?.disconnect_pending)}
                  onClick={() => selectIssuer(code)}
                  className="grid min-h-[60px] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-[var(--radius-control)] border border-border bg-surface px-3.5 py-2.5 text-left transition-[background-color,border-color] duration-[160ms] ease-[var(--ease-swiss)] hover:border-accent hover:bg-accent-soft/50 disabled:cursor-not-allowed disabled:opacity-55"
                >
                  <IssuerMark code={code} name={name} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-ink">{name}</span>
                    {statusNote && (
                      <span className="mt-0.5 block truncate text-[13px] text-ink-secondary">
                        {statusNote}
                      </span>
                    )}
                  </span>
                  <ChevronRight size={16} strokeWidth={1.85} className="text-ink-tertiary" aria-hidden="true" />
                </button>
              )
            })}
          </div>
          <ConnectionHelp navigate={navigate} />
        </div>
      )}

      {activeStage === 2 && (
        <form className="grid max-w-[440px] gap-4" onSubmit={discover} aria-busy={busy}>
          <div
            id="connection-notice"
            className="grid gap-2 rounded-[var(--radius-control)] border border-border bg-subtle px-4 py-3 text-[13px] leading-relaxed text-ink-secondary"
          >
            <p className="flex items-start gap-2 font-medium text-ink">
              <LockKeyhole size={16} strokeWidth={1.85} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
              <span>
                {isMock
                  ? "테스트 모드 · 아이디와 비밀번호에 demo를 입력하세요."
                  : "CODEF에 로그인 정보를 보내고 연결 ID를 암호화해 저장해요."}
              </span>
            </p>
            <details className="text-[13px] text-ink-secondary">
              <summary className="cursor-pointer font-semibold text-ink">전송·저장 정보 보기</summary>
              <div className="mt-2 grid gap-1.5">
                {isMock && (
                  <p>테스트 모드에서는 실제 카드사나 CODEF에 로그인 정보를 보내지 않아요.</p>
                )}
                <p>
                  실제 연결에서는 CODEF에 카드사 아이디와 암호화된 비밀번호를 보내요. 카드노트에 카드사 로그인 정보는 저장하지 않아요.
                </p>
                <p>
                  보유 카드 목록을 저장하고, 등록한 카드의 거래를 첫 등록 때 최근 3개월 범위에서 가져와 이후에도 갱신해요.
                </p>
              </div>
            </details>
          </div>

          <div className="grid gap-1.5">
            <label htmlFor={usernameId} className="text-sm font-medium text-ink">
              카드사 아이디
            </label>
            <input
              id={usernameId}
              name="id"
              className={FIELD_CLASS}
              autoComplete="off"
              maxLength={512}
              required
              disabled={busy}
            />
          </div>

          <div className="grid gap-1.5">
            <label htmlFor={passwordId} className="text-sm font-medium text-ink">
              카드사 비밀번호
            </label>
            <div className="relative">
              <input
                id={passwordId}
                name="password"
                className={cn(FIELD_CLASS, "pr-12")}
                type={visible ? "text" : "password"}
                autoComplete="off"
                maxLength={1024}
                required
                disabled={busy}
              />
              <button
                type="button"
                data-icon-button=""
                aria-label={visible ? "카드사 비밀번호 숨기기" : "카드사 비밀번호 표시"}
                aria-pressed={visible}
                onClick={() => setVisible((current) => !current)}
                className="absolute top-1/2 right-0.5 inline-grid h-10 w-10 -translate-y-1/2 place-items-center rounded-[var(--radius-pill)] text-ink-tertiary transition-[background-color,color] duration-[160ms] ease-[var(--ease-swiss)] hover:bg-hover hover:text-ink"
              >
                {visible ? (
                  <EyeOff size={18} strokeWidth={1.85} aria-hidden="true" />
                ) : (
                  <Eye size={18} strokeWidth={1.85} aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {error && (
            <p className="text-[13px] font-medium text-negative break-words" role="alert">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={previousStep} disabled={busy}>
              <ArrowLeft size={16} strokeWidth={1.85} aria-hidden="true" />
              <span>이전 단계</span>
            </Button>
            <Button
              type="submit"
              variant="primary"
              aria-describedby="connection-notice"
              disabled={busy}
            >
              <span>{busy ? "카드사 연결 중…" : "연결하고 보유 카드 확인"}</span>
              <ArrowRight size={16} strokeWidth={1.85} aria-hidden="true" />
            </Button>
          </div>

          {error && <ConnectionHelp loginError navigate={navigate} />}
        </form>
      )}

      {activeStage === 3 && (
        <form className="grid gap-5" onSubmit={register} aria-busy={busy || reloading}>
          <div className="grid gap-1">
            <h2 className="text-base font-semibold tracking-[-0.02em] text-ink">
              {issuerName} 연결됨
            </h2>
            <p className="text-sm text-ink-secondary">
              등록할 카드만 선택하면 거래를 가져와요. 나중에 등록해도 카드사 연결은 유지돼요.
            </p>
          </div>

          {!discovered.length && (
            <p className="text-sm text-ink-secondary">
              {link?.last_discovered_at
                ? "조회된 카드가 없어요."
                : "보유 카드 목록을 다시 확인해 주세요."}
            </p>
          )}

          {discovered.length > 0 && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {discovered.map((card) => {
                const selected = selectedIds.includes(card.id)
                return (
                  <label
                    key={card.id}
                    className={cn(
                      "grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-2.5 rounded-[var(--radius-panel)] p-2 transition-[background-color] duration-[160ms] ease-[var(--ease-swiss)]",
                      selected ? "bg-accent-soft" : "hover:bg-hover/70",
                      card.registered && "cursor-default",
                    )}
                  >
                    <CardPreview card={card} className="col-span-full" />
                    <div className="min-w-0">
                      <strong className="block truncate text-sm font-semibold text-ink">
                        {card.label}
                      </strong>
                      <span className="tabular-nums mt-0.5 block truncate text-[13px] text-ink-secondary">
                        {card.masked_number || card.issuer_name}
                      </span>
                    </div>
                    {card.registered ? (
                      <StatusBadge tone="positive">등록됨</StatusBadge>
                    ) : (
                      <input
                        type="checkbox"
                        checked={selected}
                        disabled={busy || reloading}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked
                          setChosen((ids) => {
                            const clean = reconcileSelectedCardIds(ids, cards, issuer)
                            return checked
                              ? clean.includes(card.id)
                                ? clean
                                : [...clean, card.id]
                              : clean.filter((id) => id !== card.id)
                          })
                        }}
                        aria-label={[card.label, card.masked_number, "선택"].filter(Boolean).join(" ")}
                        className="h-[18px] w-[18px] accent-accent"
                      />
                    )}
                  </label>
                )
              })}
            </div>
          )}

          {error && (
            <p className="text-[13px] font-medium text-negative break-words" role="alert">
              {error}
            </p>
          )}
          {error && <ConnectionHelp loginError navigate={navigate} />}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
            <Button
              type="button"
              variant="ghost"
              onClick={previousStep}
              disabled={busy || reloading}
              className="mr-auto"
            >
              <ArrowLeft size={16} strokeWidth={1.85} aria-hidden="true" />
              <span>이전 단계</span>
            </Button>

            {options.length || !discovered.length ? (
              <Button
                type="button"
                variant="secondary"
                onClick={onClose}
                disabled={busy || reloading}
              >
                나중에 등록
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                onClick={onManage}
                disabled={busy || reloading}
              >
                카드 관리
              </Button>
            )}

            <Button
              type="button"
              variant={discovered.length ? "secondary" : "primary"}
              disabled={busy || reloading}
              onClick={loadChoices}
            >
              {reloading ? "보유 카드 확인 중…" : "보유 카드 다시 확인"}
            </Button>

            {link?.sync_status === "reauth" && supported(issuer) && (
              <Button
                type="button"
                variant="secondary"
                disabled={busy || reloading}
                onClick={() => {
                  setError("")
                  setStage(2)
                }}
              >
                카드사 다시 인증
              </Button>
            )}

            {options.length > 0 && (
              <Button
                type="submit"
                variant="primary"
                disabled={busy || reloading || !selectedIds.length}
              >
                <span className="tabular-nums">
                  {busy
                    ? "거래를 가져오는 중…"
                    : selectedIds.length
                      ? `${selectedIds.length}장 등록하기`
                      : "카드 등록"}
                </span>
                <ArrowRight size={16} strokeWidth={1.85} aria-hidden="true" />
              </Button>
            )}
          </div>
        </form>
      )}

      {activeStage === 4 && summary && (
        <RegistrationSummary summary={summary} navigate={navigate} onManage={onManage} />
      )}
    </section>
  )
}
