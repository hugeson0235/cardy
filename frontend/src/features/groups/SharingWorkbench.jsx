import { useEffect, useId, useRef, useState } from "react"
import { ChevronRight, LockKeyhole, ShieldCheck } from "lucide-react"
import { dateLabel, formatNumber, money, request } from "../../core/client.js"
import { useApiQuery } from "../../core/session.js"
import { Button } from "../../ui/Button.jsx"
import { SegmentedControl } from "../../ui/SegmentedControl.jsx"
import { cn } from "../../ui/cn.js"
import {
  CATEGORY_SCOPE_NOTE,
  FIRST_SHARE_EXAMPLES,
  SHARE_PROMPT_LIMIT,
  SHARE_REVIEW_LIMIT,
  SHARE_REVIEW_VIEWS,
  canChangeShareWorkbench,
  canConfirmShareDraft,
  useDocumentVisible,
} from "./groups-state.js"

const TEXTAREA_CLASS =
  "min-h-[96px] w-full resize-y rounded-[var(--radius-control)] border border-border-strong bg-surface px-3 py-2.5 text-sm leading-relaxed text-ink placeholder:text-ink-tertiary transition-[border-color,background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] focus:border-accent focus:outline-none read-only:bg-subtle read-only:text-ink-secondary"

export function ShareReviewRows({
  draft,
  view,
  offset,
  page,
  onView,
  onPage,
  onRetry,
  onTransaction,
}) {
  const activeView = SHARE_REVIEW_VIEWS.find((item) => item.id === view)
  const label = draft ? activeView?.title || "공유될 거래" : "현재 공유 중인 거래"

  return (
    <section
      aria-label={draft ? "공유 전 거래 확인" : label}
      className="grid gap-3 border-t border-border pt-3.5"
    >
      {draft && (
        <SegmentedControl
          label="검토할 거래"
          layout="grid"
          value={view}
          options={SHARE_REVIEW_VIEWS.map((item) => ({
            id: item.id,
            label: item.title,
            count: draft[item.count] ?? 0,
          }))}
          onChange={onView}
        />
      )}

      {!page && (
        <p className="py-2 text-[13px] text-ink-tertiary" role="status">
          거래를 불러오는 중…
        </p>
      )}

      {page?.error && (
        <div className="flex flex-wrap items-center gap-3 py-1">
          <p className="text-[13px] font-medium text-negative break-words" role="alert">
            {page.error}
          </p>
          <Button type="button" variant="link" size="sm" onClick={onRetry} className="px-0">
            다시 불러오기
          </Button>
        </div>
      )}

      {page?.data && (
        <>
          {page.data.transactions.length > 0 ? (
            <ul aria-label={label} className="m-0 divide-y divide-border border-y border-border list-none p-0">
              {page.data.transactions.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    aria-label={`${row.merchant} 내 거래 상세`}
                    onClick={(event) => onTransaction(row.id, event.currentTarget)}
                    className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-2 py-2.5 text-left transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover"
                  >
                    <span className="min-w-0">
                      <strong className="block truncate text-sm font-semibold text-ink">
                        {row.merchant}
                      </strong>
                      <span className="mt-0.5 block truncate tabular-nums text-[13px] text-ink-tertiary">
                        {dateLabel(row.occurred_on)} · {row.card_label} · {row.category_label}
                      </span>
                    </span>
                    <span className="tabular-nums text-right whitespace-nowrap">
                      <strong className="block text-sm font-semibold text-ink">
                        {money(row.net_minor, row.currency)}
                      </strong>
                      {Boolean(row.net_estimated) && (
                        <span className="block text-[13px] font-normal text-ink-tertiary">
                          잠정
                        </span>
                      )}
                    </span>
                    <ChevronRight
                      size={15}
                      strokeWidth={1.85}
                      aria-hidden="true"
                      className="text-ink-tertiary"
                    />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-2 text-[13px] text-ink-tertiary">
              이 목록에 해당하는 거래가 없어요.
            </p>
          )}

          {page.data.total > SHARE_REVIEW_LIMIT && (
            <div
              aria-label="검토 거래 페이지"
              className="flex flex-wrap items-center justify-end gap-2.5 pt-1"
            >
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={offset === 0}
                onClick={() => onPage(Math.max(0, offset - SHARE_REVIEW_LIMIT))}
              >
                이전 거래
              </Button>
              <span className="tabular-nums text-[13px] text-ink-secondary" role="status">
                {formatNumber(offset + 1)}–
                {formatNumber(Math.min(offset + SHARE_REVIEW_LIMIT, page.data.total))}건
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={offset + SHARE_REVIEW_LIMIT >= page.data.total}
                onClick={() => onPage(offset + SHARE_REVIEW_LIMIT)}
              >
                다음 거래
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function CurrentSharing({ path, revision, active, docVisible, onTransaction }) {
  const [offset, setOffset] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const queryPath = active ? `${path}/transactions?limit=${SHARE_REVIEW_LIMIT}&offset=${offset}` : ""
  const result = useApiQuery(queryPath, `${revision}.${attempt}`, {
    enabled: Boolean(active && docVisible),
    keepData: Boolean(active),
  })
  const total = result.data?.total

  useEffect(() => {
    if (total !== undefined && offset > 0 && offset >= total) {
      setOffset(Math.floor(Math.max(0, total - 1) / SHARE_REVIEW_LIMIT) * SHARE_REVIEW_LIMIT)
    }
  }, [total, offset])

  const page = result.error
    ? { error: result.error }
    : result.data
      ? { data: result.data }
      : null

  return (
    <div className="grid gap-3">
      <h3 className="text-base font-semibold tracking-[-0.02em] text-ink">현재 공유 중인 거래</h3>
      <ShareReviewRows
        offset={offset}
        page={page}
        onPage={setOffset}
        onTransaction={onTransaction}
        onRetry={() => setAttempt((value) => value + 1)}
      />
    </div>
  )
}

function useShareSession({
  path,
  mode,
  active,
  resetEpoch,
  reviewContext,
  docVisible,
  locked = false,
  sharedConfirmingRef,
  onSaved,
}) {
  const [prompt, setPrompt] = useState("")
  const [history, setHistory] = useState([])
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [view, setView] = useState("matches")
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState(null)
  const [attempt, setAttempt] = useState(0)

  const inputRef = useRef(null)
  const reviewRef = useRef(null)
  const mountedRef = useRef(true)
  const sessionGenRef = useRef(0)
  const actionControllerRef = useRef(null)
  const onSavedRef = useRef(onSaved)
  const lockedRef = useRef(locked)
  const scopeRef = useRef({ path, resetEpoch })
  const initializedRef = useRef(false)

  useEffect(() => {
    onSavedRef.current = onSaved
  }, [onSaved])

  useEffect(() => {
    lockedRef.current = locked
  }, [locked])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      sessionGenRef.current += 1
      actionControllerRef.current?.abort()
      actionControllerRef.current = null
      if (sharedConfirmingRef) sharedConfirmingRef.current = false
    }
  }, [sharedConfirmingRef])

  useEffect(() => {
    scopeRef.current = { path, resetEpoch }
    if (!initializedRef.current) {
      initializedRef.current = true
      return
    }
    sessionGenRef.current += 1
    actionControllerRef.current?.abort()
    actionControllerRef.current = null
    if (sharedConfirmingRef) sharedConfirmingRef.current = false
    setPrompt("")
    setHistory([])
    setDraft(null)
    setBusy("")
    setError("")
    setView("matches")
    setOffset(0)
    setPage(null)
    setAttempt(0)
  }, [path, resetEpoch])

  const token = draft?.draft_token ?? ""
  const currentPage =
    page?.token === token &&
    page?.view === view &&
    page?.offset === offset &&
    page?.attempt === attempt &&
    page?.reviewContext === reviewContext
      ? page
      : null

  useEffect(() => {
    if (!active) return
    if (draft) reviewRef.current?.focus()
    else inputRef.current?.focus()
  }, [active, draft])

  useEffect(() => {
    if (!token || !active || !docVisible) return undefined
    const controller = new AbortController()
    const gen = sessionGenRef.current
    const reqPath = path
    const reqReset = resetEpoch

    request(`${reqPath}/draft/transactions`, {
      method: "POST",
      body: { draft_token: token, view, offset, limit: SHARE_REVIEW_LIMIT },
      signal: controller.signal,
    }).then(
      (data) => {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          sessionGenRef.current !== gen ||
          scopeRef.current.path !== reqPath ||
          scopeRef.current.resetEpoch !== reqReset
        ) {
          return
        }
        setPage({ token, view, offset, attempt, reviewContext, data })
      },
      (failure) => {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          sessionGenRef.current !== gen ||
          scopeRef.current.path !== reqPath ||
          scopeRef.current.resetEpoch !== reqReset ||
          failure?.name === "AbortError"
        ) {
          return
        }
        if (failure.status === 409) {
          setDraft(null)
          setError(failure.message)
          inputRef.current?.focus()
        } else {
          setPage({ token, view, offset, attempt, reviewContext, error: failure.message })
        }
      },
    )
    return () => controller.abort()
  }, [token, view, offset, attempt, path, active, docVisible, reviewContext, resetEpoch])

  async function preview(event) {
    event.preventDefault()
    const next = prompt.trim()
    if (
      sharedConfirmingRef?.current ||
      lockedRef.current ||
      busy ||
      (!next && (draft || !history.length)) ||
      (next && history.length >= SHARE_PROMPT_LIMIT)
    ) {
      return
    }
    const turns = next ? [...history, next] : history
    actionControllerRef.current?.abort()
    const controller = new AbortController()
    actionControllerRef.current = controller
    const gen = sessionGenRef.current
    const reqPath = path
    const reqReset = resetEpoch

    setBusy("preview")
    setError("")
    try {
      const result = await request(`${reqPath}/draft`, {
        method: "POST",
        body: {
          prompt: turns.at(-1),
          ...(draft
            ? { previous_draft_token: draft.draft_token }
            : { edit_active: mode === "edit", history: turns.slice(0, -1) }),
        },
        signal: controller.signal,
      })
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        sessionGenRef.current !== gen ||
        scopeRef.current.path !== reqPath ||
        scopeRef.current.resetEpoch !== reqReset
      ) {
        return
      }
      setHistory(turns)
      setDraft(result)
      setPrompt("")
      setView("matches")
      setOffset(0)
    } catch (failure) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        sessionGenRef.current !== gen ||
        scopeRef.current.path !== reqPath ||
        scopeRef.current.resetEpoch !== reqReset ||
        failure?.name === "AbortError"
      ) {
        return
      }
      if (failure.status === 409 && draft) {
        setDraft(null)
        setError("검토하던 범위가 만료되었거나 변경됐어요. 이전 요청과 수정 내용을 다시 확인해 주세요.")
      } else {
        setError(failure.message)
      }
      inputRef.current?.focus()
    } finally {
      if (actionControllerRef.current === controller) {
        actionControllerRef.current = null
      }
      if (
        mountedRef.current &&
        sessionGenRef.current === gen &&
        scopeRef.current.path === reqPath &&
        scopeRef.current.resetEpoch === reqReset
      ) {
        setBusy("")
      }
    }
  }

  async function confirm() {
    if (
      sharedConfirmingRef?.current ||
      lockedRef.current ||
      !canConfirmShareDraft({ busy, draft, pageData: currentPage?.data, promptText: prompt })
    ) {
      return
    }
    actionControllerRef.current?.abort()
    const controller = new AbortController()
    actionControllerRef.current = controller
    const gen = sessionGenRef.current
    const reqPath = path
    const reqReset = resetEpoch

    if (sharedConfirmingRef) sharedConfirmingRef.current = true
    setBusy("confirm")
    setError("")
    try {
      const result = await request(`${reqPath}/confirm`, {
        method: "POST",
        body: { draft_token: draft.draft_token },
        signal: controller.signal,
      })
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        sessionGenRef.current !== gen ||
        scopeRef.current.path !== reqPath ||
        scopeRef.current.resetEpoch !== reqReset
      ) {
        return
      }
      onSavedRef.current?.(result)
    } catch (failure) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        sessionGenRef.current !== gen ||
        scopeRef.current.path !== reqPath ||
        scopeRef.current.resetEpoch !== reqReset ||
        failure?.name === "AbortError"
      ) {
        return
      }
      if (failure.status === 409) {
        setDraft(null)
        inputRef.current?.focus()
      }
      setError(failure.message)
    } finally {
      if (actionControllerRef.current === controller) {
        actionControllerRef.current = null
      }
      if (
        mountedRef.current &&
        sessionGenRef.current === gen &&
        scopeRef.current.path === reqPath &&
        scopeRef.current.resetEpoch === reqReset
      ) {
        if (sharedConfirmingRef) sharedConfirmingRef.current = false
        setBusy("")
      }
    }
  }

  function discard() {
    if (sharedConfirmingRef?.current || lockedRef.current || busy) return
    sessionGenRef.current += 1
    actionControllerRef.current?.abort()
    actionControllerRef.current = null
    setDraft(null)
    setHistory([])
    setPrompt("")
    setBusy("")
    setError("")
    setPage(null)
    inputRef.current?.focus()
  }

  return {
    prompt,
    setPrompt,
    history,
    draft,
    busy,
    error,
    setError,
    view,
    setView,
    offset,
    setOffset,
    setAttempt,
    currentPage,
    inputRef,
    reviewRef,
    preview,
    confirm,
    discard,
  }
}

function SharePromptForm({ session, mode, hasActiveScope, locked, onClose }) {
  const promptId = useId()
  const directionsId = useId()
  const { prompt, setPrompt, history, draft, busy, error, setError, inputRef, preview, discard } =
    session
  const controlsLocked = Boolean(busy) || locked

  return (
    <form onSubmit={preview} aria-busy={busy === "preview" || locked} className="grid gap-3 border-t border-border pt-4">
      {history.length > 0 && (
        <details className="border-b border-border pb-2.5 text-[13px] text-ink-secondary">
          <summary className="cursor-pointer font-semibold text-ink">
            이 초안의 요청과 수정 <span className="tabular-nums">{formatNumber(history.length)}개</span>
          </summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5 break-words">
            {history.map((turn, index) => (
              <li key={index}>{turn}</li>
            ))}
          </ol>
        </details>
      )}

      <div className="grid gap-1.5">
        <label htmlFor={promptId} className="text-[13px] font-medium text-ink-secondary">
          {history.length
            ? "이 범위에서 무엇을 바꿀까요?"
            : mode === "edit"
              ? "현재 공유 범위에서 무엇을 바꿀까요?"
              : "어떤 거래를 공유할까요?"}
        </label>
        <textarea
          ref={inputRef}
          id={promptId}
          rows={3}
          maxLength={500}
          required={!history.length}
          readOnly={controlsLocked || history.length >= SHARE_PROMPT_LIMIT}
          value={prompt}
          onChange={(event) => {
            if (controlsLocked) return
            setPrompt(event.currentTarget.value)
            setError("")
          }}
          aria-invalid={Boolean(error && prompt.trim())}
          aria-describedby={directionsId}
          placeholder={
            draft || mode === "edit"
              ? "예: 카페는 빼고 주말 거래만 공유해 줘"
              : "예: 데이트와 관련된 거래를 골라서 공유해 줘"
          }
          className={TEXTAREA_CLASS}
        />
        <p id={directionsId} className="text-[13px] leading-relaxed text-ink-tertiary">
          {history.length >= SHARE_PROMPT_LIMIT
            ? "이 초안의 수정 한도에 도달했어요. 검토 중인 범위를 저장하거나 새로 작성할 수 있어요."
            : history.length
              ? "수정한 범위를 다시 검토한 뒤 공유할 수 있어요."
              : mode === "edit"
                ? "지금 공유 중인 범위에 수정 내용을 적용해요."
                : hasActiveScope
                  ? "새 요청으로 범위를 만든 다음 현재 범위와 비교해요."
                  : "카드, 거래 유형, 카테고리, 가맹점, 금액, 날짜와 요일을 조합하거나 빼고 싶은 조건을 적어 주세요."}
        </p>
      </div>

      {!hasActiveScope && !history.length && !prompt && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="공유 요청 예시">
          {FIRST_SHARE_EXAMPLES.map((example) => (
            <Button
              key={example}
              type="button"
              variant="secondary"
              size="sm"
              disabled={controlsLocked}
              onClick={() => {
                if (controlsLocked) return
                setPrompt(example)
                setError("")
                inputRef.current?.focus()
              }}
            >
              {example}
            </Button>
          ))}
        </div>
      )}

      {error && (
        <p className="text-[13px] font-medium text-negative break-words" role="alert">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={controlsLocked}
          onClick={() => {
            if (!controlsLocked) onClose?.()
          }}
        >
          닫기
        </Button>
        <Button
          type="submit"
          variant="secondary"
          disabled={
            controlsLocked ||
            (!prompt.trim() && (Boolean(draft) || !history.length)) ||
            (Boolean(prompt.trim()) && history.length >= SHARE_PROMPT_LIMIT)
          }
        >
          {busy === "preview"
            ? "범위 확인 중…"
            : draft
              ? "수정 범위 확인"
              : history.length
                ? "초안 다시 검토"
                : "공유 범위 확인"}
        </Button>
        {(history.length > 0 || prompt.trim()) && (
          <Button
            type="button"
            variant="link"
            size="sm"
            disabled={controlsLocked}
            onClick={discard}
            className="text-negative"
          >
            초안 버리기
          </Button>
        )}
      </div>
    </form>
  )
}

export function ShareDraftReview({ session, groupName, memberCount, locked, onTransaction }) {
  const reviewId = useId()
  const {
    draft,
    busy,
    prompt,
    view,
    setView,
    offset,
    setOffset,
    setAttempt,
    currentPage,
    reviewRef,
    confirm,
  } = session

  const canConfirm =
    !locked &&
    canConfirmShareDraft({
      busy,
      draft,
      pageData: currentPage?.data,
      promptText: prompt,
    })

  return (
    <section aria-labelledby={reviewId} className="grid gap-3.5">
      <div className="flex items-center gap-2 text-accent">
        <ShieldCheck size={18} strokeWidth={1.85} aria-hidden="true" />
        <h3
          id={reviewId}
          ref={reviewRef}
          tabIndex={-1}
          className="text-base font-semibold tracking-[-0.02em] text-ink outline-none"
        >
          검토한 공유 범위
        </h3>
      </div>

      <p className="text-sm leading-relaxed font-semibold text-ink break-words">{draft.summary}</p>

      {draft.assumptions?.length > 0 && (
        <div className="grid gap-1.5 rounded-[var(--radius-control)] border border-warning-border bg-warning-soft px-3.5 py-2.5 text-[13px]">
          <strong className="font-semibold text-warning">판단 기준</strong>
          <ul className="m-0 list-disc space-y-0.5 pl-5 text-ink-secondary break-words">
            {draft.assumptions.map((assumption, index) => (
              <li key={index}>{assumption}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid gap-1 text-[13px] leading-relaxed text-ink-secondary">
        <p>
          이 조건에 맞는 과거 거래와 앞으로 들어올 거래는 현재 구성원과 나중에 참여하는 구성원이 볼 수 있어요.
        </p>
        {draft.category_based && <p className="text-ink-tertiary">{CATEGORY_SCOPE_NOTE}</p>}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3.5">
        <div className="min-w-0">
          <strong className="block truncate text-sm font-semibold text-ink">{groupName}</strong>
          <p className="mt-0.5 tabular-nums text-[13px] text-ink-secondary">
            구성원 {formatNumber(memberCount)}명 · 공유될 거래 {formatNumber(draft.match_count ?? 0)}건 · 추가{" "}
            {formatNumber(draft.added_count ?? 0)}건 · 제외 {formatNumber(draft.removed_count ?? 0)}건
          </p>
        </div>
        <Button type="button" variant="primary" disabled={!canConfirm} onClick={confirm}>
          {busy === "confirm" ? "공유하는 중…" : "이 범위로 공유"}
        </Button>
      </div>

      <ShareReviewRows
        draft={draft}
        view={view}
        offset={offset}
        page={currentPage}
        onView={(next) => {
          setView(next)
          setOffset(0)
        }}
        onPage={setOffset}
        onRetry={() => setAttempt((value) => value + 1)}
        onTransaction={onTransaction}
      />
    </section>
  )
}

/**
 * Option B split-pane NL sharing workbench (>= 960px 2-column split, < 960px stacked).
 */
export function SharingWorkbench({
  data,
  path,
  active,
  resetEpoch,
  groupName,
  memberCount,
  reviewContext,
  revision,
  reading,
  editing,
  openedModes,
  firstScopeSetup,
  externalLocked = false,
  workbenchRef,
  onConfirmingChange,
  onToggleReading,
  onOpenShare,
  onStopSharing,
  onCloseEditor,
  onSaved,
  onTransaction,
}) {
  const docVisible = useDocumentVisible()
  const hasActiveScope = Boolean(data?.filter)
  const sharedConfirmingRef = useRef(false)

  const editSession = useShareSession({
    path,
    mode: "edit",
    active: active && editing === "edit",
    resetEpoch,
    reviewContext,
    docVisible,
    locked: externalLocked,
    sharedConfirmingRef,
    onSaved,
  })

  const replaceSession = useShareSession({
    path,
    mode: "replace",
    active: active && editing === "replace",
    resetEpoch,
    reviewContext,
    docVisible,
    locked: externalLocked,
    sharedConfirmingRef,
    onSaved,
  })

  const confirming = editSession.busy === "confirm" || replaceSession.busy === "confirm"
  const workbenchLocked = !canChangeShareWorkbench({
    busy: externalLocked,
    confirming,
  })

  useEffect(() => {
    onConfirmingChange?.(confirming)
    return () => onConfirmingChange?.(false)
  }, [confirming, onConfirmingChange])

  const activeSession = editing === "edit" ? editSession : editing === "replace" ? replaceSession : null

  return (
    <section
      ref={workbenchRef}
      id="group-consent"
      aria-labelledby="group-consent-title"
      aria-busy={workbenchLocked}
      hidden={!active}
      className="rounded-[var(--radius-panel)] border border-border bg-surface p-5 sm:p-6"
    >
      <div className="grid grid-cols-1 gap-5 min-[960px]:grid-cols-[minmax(320px,0.95fr)_1px_minmax(0,1.15fr)] min-[960px]:items-start min-[960px]:gap-6">
        <div className="grid min-w-0 content-start gap-4">
          <div className="grid gap-1.5">
            <h2
              id="group-consent-title"
              className="text-base font-semibold tracking-[-0.02em] text-ink"
            >
              내 공유 범위
            </h2>
            <p className="text-sm leading-relaxed text-ink-secondary break-words">
              {data.filter_summary || "이 그룹에 공유 중인 거래가 없어요."}
            </p>
            {data.filter_category_based && (
              <p className="text-[13px] leading-relaxed text-ink-tertiary">{CATEGORY_SCOPE_NOTE}</p>
            )}
          </div>

          {firstScopeSetup && openedModes.includes("edit") && (
            <p
              role="status"
              className="border-l-2 border-accent py-0.5 pl-3 text-[13px] text-ink-secondary"
            >
              공유가 중지됐어요. 새 범위를 작성하고 검토할 수 있어요.
            </p>
          )}

          {data.filter && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={workbenchLocked}
                aria-expanded={reading}
                onClick={() => {
                  if (!workbenchLocked) onToggleReading?.()
                }}
              >
                {reading ? "현재 거래 목록 닫기" : "현재 공유 중인 거래 보기"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={workbenchLocked}
                aria-expanded={editing === "edit"}
                onClick={() => {
                  if (!workbenchLocked) onOpenShare?.("edit")
                }}
                className={cn(editing === "edit" && "border-accent bg-accent-soft text-accent")}
              >
                현재 범위 수정
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={workbenchLocked}
                aria-expanded={editing === "replace"}
                onClick={() => {
                  if (!workbenchLocked) onOpenShare?.("replace")
                }}
                className={cn(editing === "replace" && "border-accent bg-accent-soft text-accent")}
              >
                새 범위로 교체
              </Button>
              <Button
                type="button"
                variant="link"
                size="sm"
                disabled={workbenchLocked}
                onClick={() => {
                  if (!workbenchLocked) onStopSharing?.()
                }}
                className="text-negative"
              >
                공유 중지
              </Button>
            </div>
          )}

          {editing && activeSession && (
            <SharePromptForm
              session={activeSession}
              mode={editing}
              hasActiveScope={hasActiveScope}
              locked={workbenchLocked}
              onClose={onCloseEditor}
            />
          )}
        </div>

        <div aria-hidden="true" className="h-px bg-border min-[960px]:h-full min-[960px]:w-px" />

        <div className="min-w-0">
          {editing && activeSession?.draft ? (
            <ShareDraftReview
              session={activeSession}
              groupName={groupName}
              memberCount={memberCount}
              locked={externalLocked}
              onTransaction={onTransaction}
            />
          ) : reading && data.filter ? (
            <CurrentSharing
              key={JSON.stringify(data.filter)}
              path={path}
              revision={revision}
              active={active && reading}
              docVisible={docVisible}
              onTransaction={onTransaction}
            />
          ) : (
            <div className="grid min-h-[168px] place-content-center justify-items-center gap-2 px-4 py-8 text-center">
              <LockKeyhole size={20} strokeWidth={1.75} className="text-ink-tertiary" aria-hidden="true" />
              <p className="max-w-[36ch] text-[13px] leading-relaxed text-ink-secondary">
                {editing
                  ? "왼쪽에 공유 조건을 입력하고 확인을 누르면 적용될 거래와 변화 건수를 여기서 검토할 수 있어요."
                  : data.filter
                    ? "현재 공유 중인 거래를 펼쳐 확인하거나, 공유 범위를 수정·교체할 수 있어요."
                    : "공유할 조건을 입력해 이 그룹에 보여줄 거래를 직접 확인하세요."}
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
