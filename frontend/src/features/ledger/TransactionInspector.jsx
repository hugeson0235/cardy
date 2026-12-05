import { useEffect, useId, useRef, useState } from "react"
import { ChevronDown, CircleHelp } from "lucide-react"
import { dateLabel, money, request } from "../../core/client.js"
import { categoryDisplay, categorySource, shortCardLabel, typeLabels } from "../../core/transaction-utils.js"
import { Button } from "../../ui/Button.jsx"
import { Drawer } from "../../ui/Dialogs.jsx"
import { ProfileAvatar } from "../../ui/Feedback.jsx"
import { ReviewStatusBadge } from "./RecentTransactions.jsx"
import {
  IMPACT_TOKEN_TTL_MS,
  computeImpactExpiresAt,
  isImpactTokenValid,
  reconcilePrivateNotesSave,
} from "./ledger-utils.js"

const CONTROL_FIELD_CLASS =
  "h-10 w-full rounded-[var(--radius-control)] border border-border-strong bg-surface px-3 text-sm text-ink transition-[border-color,background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] focus:border-accent focus:outline-none disabled:bg-subtle disabled:text-ink-tertiary"

export { IMPACT_TOKEN_TTL_MS }

function SharingImpact({ impact }) {
  const headingRef = useRef(null)
  const lastFocusedKeyRef = useRef(0)

  useEffect(() => {
    const focusKey = impact?.focusKey ?? 0
    if (focusKey > lastFocusedKeyRef.current) {
      lastFocusedKeyRef.current = focusKey
      headingRef.current?.focus()
    }
  }, [impact?.focusKey])

  return (
    <section
      aria-labelledby="category-sharing-impact-title"
      className="grid gap-2.5 rounded-[var(--radius-control)] border border-accent/25 bg-accent-soft px-4 py-3.5 text-[13px] text-ink"
    >
      <h3 id="category-sharing-impact-title" ref={headingRef} tabIndex={-1} className="text-sm font-semibold text-ink outline-none">
        그룹 공유가 바뀌어요
      </h3>
      {impact.gain?.length > 0 && (
        <div>
          <strong className="font-semibold text-ink">이 거래가 새로 보이는 그룹</strong>
          <ul className="mt-1 list-disc pl-5 text-ink-secondary">
            {impact.gain.map((group) => (
              <li key={group.id}>{group.name}</li>
            ))}
          </ul>
        </div>
      )}
      {impact.lose?.length > 0 && (
        <div>
          <strong className="font-semibold text-ink">이 거래가 더는 보이지 않는 그룹</strong>
          <ul className="mt-1 list-disc pl-5 text-ink-secondary">
            {impact.lose.map((group) => (
              <li key={group.id}>{group.name}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function PaymentHistory({ row }) {
  if (row.status === "approved" && !row.standalone_reversal) return null
  const reversals = row.reversals ?? []
  const canceledMinor = Math.max(0, row.amount_minor - row.net_minor)
  const known = reversals
    .filter((event) => !event.net_estimated)
    .reduce((total, event) => total + Math.max(0, -event.net_minor), 0)

  return (
    <section aria-labelledby="payment-history-title" className="grid gap-2.5 border-t border-border pt-4">
      <h3 id="payment-history-title" className="text-sm font-semibold text-ink">
        승인 및 취소 내역
      </h3>
      <dl className="grid gap-2 text-[13px]">
        <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-2">
          <dt className="text-ink-tertiary">{row.standalone_reversal ? "취소 접수" : "최초 승인"}</dt>
          <dd className="tabular-nums font-medium text-ink">
            {dateLabel(row.occurred_on)} · {money(row.standalone_reversal ? row.net_minor : row.amount_minor, row.currency)}
          </dd>
        </div>
        {reversals.map((event, index) => (
          <div key={index} className="grid grid-cols-[96px_minmax(0,1fr)] gap-2">
            <dt className="text-ink-tertiary">{typeLabels[event.status] ?? event.status}</dt>
            <dd className="tabular-nums font-medium text-ink">
              {dateLabel(event.occurred_on)}
              {event.occurred_at ? ` ${event.occurred_at.slice(0, 5)}` : ""} ·{" "}
              {event.net_estimated && !event.net_minor
                ? "금액 미확인"
                : money(Math.abs(event.net_minor), event.currency)}
            </dd>
          </div>
        ))}
        {!row.standalone_reversal && !row.net_estimated && (
          <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-2">
            <dt className="text-ink-tertiary">취소 합계</dt>
            <dd className="tabular-nums font-medium text-ink">{money(canceledMinor, row.currency)}</dd>
          </div>
        )}
      </dl>
      {row.net_estimated ? (
        <p className="text-[13px] leading-relaxed text-ink-tertiary">
          카드사에서 정확한 취소 금액을 확인하는 중이에요.
        </p>
      ) : (
        !row.standalone_reversal &&
        (!reversals.length || known < canceledMinor) && (
          <p className="text-[13px] leading-relaxed text-ink-tertiary">
            {row.reversals
              ? "승인액과 순결제액으로 취소 합계를 확인했어요. 일부 취소 날짜는 제공되지 않았어요."
              : "공유된 승인액과 순결제액으로 취소 합계를 표시해요."}
          </p>
        )
      )}
    </section>
  )
}

function PrivateNotes({ row, onSaved }) {
  const noteId = useId()
  const tagsId = useId()
  const controllerRef = useRef(null)
  const mountedRef = useRef(true)
  const saveGenRef = useRef(0)
  const latestDraftRef = useRef({ note: row.private.note, tags: row.private.tags.join(", ") })
  const [metadata, setMetadata] = useState(row.private)
  const [note, setNote] = useState(row.private.note)
  const [tags, setTags] = useState(row.private.tags.join(", "))
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState("")
  const [error, setError] = useState("")
  const selectedTags = tags
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean)
  const altered = note !== metadata.note || selectedTags.join(", ") !== metadata.tags.join(", ")

  useEffect(() => {
    latestDraftRef.current = { note, tags }
  }, [note, tags])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      saveGenRef.current += 1
      controllerRef.current?.abort()
      controllerRef.current = null
    }
  }, [row.id])

  async function save(event) {
    event.preventDefault()
    if (busy) return
    setStatus("")
    if (selectedTags.length > 10 || selectedTags.some((tag) => tag.length > 30)) {
      setError("태그는 10개까지, 한 태그당 30자까지 입력할 수 있어요.")
      return
    }
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const gen = (saveGenRef.current += 1)
    const savedNote = note
    const savedTags = tags
    setError("")
    setBusy(true)
    try {
      const result = await request(`/dashboard/personal/transactions/${row.id}/private`, {
        method: "PUT",
        body: { note: savedNote, tags: selectedTags },
        signal: controller.signal,
      })
      if (controller.signal.aborted || !mountedRef.current || saveGenRef.current !== gen) return
      const reconciled = reconcilePrivateNotesSave({
        savedNote,
        savedTags,
        currentNote: latestDraftRef.current.note,
        currentTags: latestDraftRef.current.tags,
        serverPrivate: result.private,
      })
      setMetadata(reconciled.metadata)
      setNote(reconciled.note)
      setTags(reconciled.tags)
      setStatus("개인 메모와 태그를 저장했어요.")
      onSaved?.()
    } catch (issue) {
      if (
        !controller.signal.aborted &&
        mountedRef.current &&
        saveGenRef.current === gen &&
        issue?.name !== "AbortError"
      ) {
        setError(issue.message)
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
      }
      if (mountedRef.current && saveGenRef.current === gen) {
        setBusy(false)
      }
    }
  }

  return (
    <details className="group border-t border-border pt-4">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-ink">
        <span className="min-w-0 truncate">
          개인 메모·태그{metadata.tags.length ? ` · ${metadata.tags.join(", ")}` : ""}
        </span>
        <ChevronDown
          size={16}
          strokeWidth={1.85}
          aria-hidden="true"
          className="shrink-0 text-ink-tertiary transition-transform duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-open:rotate-180"
        />
      </summary>

      <p className="mt-2 text-[13px] leading-relaxed text-ink-tertiary">
        내 가계부의 검색에 사용돼요. 그룹에서는 나만의 메모와 태그가 보이지 않아요.
      </p>

      <form onSubmit={save} aria-busy={busy} className="mt-3 grid gap-3">
        <div className="grid gap-1.5">
          <label htmlFor={noteId} className="text-[13px] font-medium text-ink-secondary">
            메모
          </label>
          <textarea
            id={noteId}
            rows={3}
            maxLength={1000}
            disabled={busy}
            value={note}
            onChange={(event) => {
              const nextNote = event.target.value
              latestDraftRef.current = { ...latestDraftRef.current, note: nextNote }
              setNote(nextNote)
            }}
            className="w-full resize-y rounded-[var(--radius-control)] border border-border-strong bg-surface px-3 py-2 text-sm text-ink transition-[border-color,background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] focus:border-accent focus:outline-none disabled:bg-subtle disabled:text-ink-tertiary"
          />
        </div>

        <div className="grid gap-1.5">
          <label htmlFor={tagsId} className="text-[13px] font-medium text-ink-secondary">
            태그 (쉼표로 구분)
          </label>
          <input
            id={tagsId}
            maxLength={330}
            disabled={busy}
            value={tags}
            onChange={(event) => {
              const nextTags = event.target.value
              latestDraftRef.current = { ...latestDraftRef.current, tags: nextTags }
              setTags(nextTags)
            }}
            className={CONTROL_FIELD_CLASS}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" size="sm" disabled={busy || !altered}>
            개인 메모·태그 저장
          </Button>
          {status && (
            <span role="status" className="text-[13px] text-positive">
              {status}
            </span>
          )}
        </div>

        {error && (
          <p className="text-[13px] font-medium text-negative" role="alert">
            {error}
          </p>
        )}
      </form>
    </details>
  )
}

/**
 * Right-hand slide-over inspector drawer (bottom sheet on mobile) for transaction review, editing, and read-only previews.
 */
export function TransactionInspector({
  row,
  taxonomy,
  editable,
  onClose,
  onCloseAutoFocus,
  onSaved,
  onReviewed,
  nextEnabled,
  reviewPosition,
  onPrevious,
  onSkip,
  onPrivateSaved,
  onRefresh,
  refreshError = "",
  impactTtlMs = IMPACT_TOKEN_TTL_MS,
}) {
  const formId = useId()
  const majorId = useId()
  const minorId = useId()
  const currentMajor = row.category?.major_id || ""
  const currentMinor = row.category?.minor_id || ""
  const revision = row.category?.revision
  const sourceKey =
    revision ||
    [currentMajor, currentMinor, row.category?.source, row.category?.state, row.category?.reason_code, row.category?.reviewed].join(
      "|",
    )
  const latestSource = useRef(sourceKey)
  const requestTokenRef = useRef(0)
  const requestControllerRef = useRef(null)
  const impactFocusSeqRef = useRef(0)
  const onRefreshRef = useRef(onRefresh)
  const [baseline, setBaseline] = useState(sourceKey)
  const [major, setMajor] = useState(currentMajor)
  const [minor, setMinor] = useState(currentMinor)
  const [dirty, setDirty] = useState(false)
  const [rule, setRule] = useState(row.merchant_rule)
  const [applyToMerchant, setApplyToMerchant] = useState(false)
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [impact, setImpact] = useState(null)
  const [pendingDisposition, setPendingDisposition] = useState(null)

  const base = `/transactions/${row.id}/category`
  const options = taxonomy.list.find((option) => option.id === major)?.children ?? []
  const changed = major !== currentMajor || minor !== currentMinor
  const updatedDuringEdit = dirty && sourceKey !== baseline
  const reviewable = row.category?.state === "classified" && row.category.needs_review && !changed && !applyToMerchant && onReviewed
  const ownerName = row.owner_display_name || row.owner_name
  const draftRef = useRef({ major, minor, sourceKey, busy, updatedDuringEdit, base, focusKey: 0 })

  useEffect(() => {
    onRefreshRef.current = onRefresh
  }, [onRefresh])

  useEffect(() => {
    draftRef.current = {
      major,
      minor,
      sourceKey,
      busy,
      updatedDuringEdit,
      base,
      focusKey: impact?.focusKey ?? impactFocusSeqRef.current,
    }
  })

  useEffect(() => {
    return () => {
      requestTokenRef.current += 1
      requestControllerRef.current?.abort()
    }
  }, [row.id])

  useEffect(() => {
    latestSource.current = sourceKey
    if (sourceKey === baseline) return
    setImpact(null)
    setPendingDisposition(null)
    if (!dirty) {
      setBaseline(sourceKey)
      setMajor(currentMajor)
      setMinor(currentMinor)
    }
  }, [sourceKey, baseline, dirty, currentMajor, currentMinor])

  useEffect(() => {
    const token = impact?.confirmation_token
    const expiresAt = impact?.expiresAt
    if (!token || !editable) return undefined
    const delay = typeof expiresAt === "number" ? Math.max(0, expiresAt - Date.now()) : impactTtlMs
    const timer = setTimeout(async () => {
      const snapshot = draftRef.current
      if (snapshot.busy || snapshot.updatedDuringEdit) return
      requestControllerRef.current?.abort()
      const controller = new AbortController()
      requestControllerRef.current = controller
      const requestId = (requestTokenRef.current += 1)
      setBusy("impact")
      setError("")
      const choice = { major_id: snapshot.major || null, minor_id: snapshot.minor || null }
      const requestedAt = Date.now()
      try {
        const preview = await request(`${snapshot.base}/impact`, {
          method: "POST",
          body: choice,
          signal: controller.signal,
        })
        if (
          controller.signal.aborted ||
          requestTokenRef.current !== requestId ||
          latestSource.current !== snapshot.sourceKey
        ) {
          return
        }
        if (preview.confirmation_token) {
          const serverExpiresAt = typeof preview.expires_at === "number" ? preview.expires_at * 1000 : null
          setImpact({
            ...preview,
            expiresAt: computeImpactExpiresAt({ requestedAt, impactTtlMs, serverExpiresAt }),
            focusKey: snapshot.focusKey,
          })
        } else {
          setImpact(null)
          setPendingDisposition(null)
        }
      } catch (issue) {
        if (controller.signal.aborted || requestTokenRef.current !== requestId) return
        setImpact(null)
        setPendingDisposition(null)
        if (issue.status === 409) onRefreshRef.current?.()
        setError(issue.message)
      } finally {
        if (!controller.signal.aborted && requestTokenRef.current === requestId) {
          setBusy("")
        }
      }
    }, delay)
    return () => clearTimeout(timer)
  }, [impact?.confirmation_token, impact?.expiresAt, row.id, impactTtlMs, editable])

  function edit() {
    setDirty(true)
    setImpact(null)
    setPendingDisposition(null)
    setError("")
  }

  function acceptUpdate() {
    setMajor(currentMajor)
    setMinor(currentMinor)
    setDirty(false)
    setApplyToMerchant(false)
    setBaseline(sourceKey)
    setError("")
  }

  async function save(event, disposition = pendingDisposition) {
    event.preventDefault()
    if (busy || updatedDuringEdit || (!major && !disposition) || (!changed && !applyToMerchant && !disposition)) return
    requestControllerRef.current?.abort()
    const controller = new AbortController()
    requestControllerRef.current = controller
    const requestId = (requestTokenRef.current += 1)
    setBusy("save")
    setError("")
    const choice = { major_id: major || null, minor_id: minor || null }
    const body = {
      ...choice,
      ...(disposition ? { disposition } : {}),
      ...(applyToMerchant ? { apply_to_merchant: true } : {}),
      ...(revision ? { expected_revision: revision } : {}),
    }
    const validImpact = isImpactTokenValid(impact, Date.now(), busy) ? impact : null
    try {
      if (!validImpact) {
        if (impact) setImpact(null)
        const requestedAt = Date.now()
        const preview = await request(`${base}/impact`, {
          method: "POST",
          body: choice,
          signal: controller.signal,
        })
        if (
          controller.signal.aborted ||
          requestTokenRef.current !== requestId ||
          latestSource.current !== sourceKey
        ) {
          return
        }
        if (preview.confirmation_token) {
          const serverExpiresAt = typeof preview.expires_at === "number" ? preview.expires_at * 1000 : null
          setPendingDisposition(disposition)
          setImpact({
            ...preview,
            expiresAt: computeImpactExpiresAt({ requestedAt, impactTtlMs, serverExpiresAt }),
            focusKey: (impactFocusSeqRef.current += 1),
          })
          return
        }
      } else {
        body.confirmation_token = validImpact.confirmation_token
      }
      const result = await request(base, { method: "PUT", body, signal: controller.signal })
      if (controller.signal.aborted || requestTokenRef.current !== requestId) return
      await onSaved(result.category)
    } catch (issue) {
      if (controller.signal.aborted || requestTokenRef.current !== requestId) return
      if (issue.status === 409) {
        setImpact(null)
        setPendingDisposition(null)
        onRefreshRef.current?.()
      }
      setError(issue.message)
    } finally {
      if (!controller.signal.aborted && requestTokenRef.current === requestId) {
        setBusy("")
      }
    }
  }

  async function review() {
    if (busy || !reviewable || updatedDuringEdit) return
    requestControllerRef.current?.abort()
    const controller = new AbortController()
    requestControllerRef.current = controller
    const requestId = (requestTokenRef.current += 1)
    setBusy("review")
    setError("")
    try {
      const result = await request(`${base}/review`, {
        method: "POST",
        body: { major_id: currentMajor, minor_id: currentMinor || null },
        signal: controller.signal,
      })
      if (controller.signal.aborted || requestTokenRef.current !== requestId) return
      await onReviewed(result.category)
    } catch (issue) {
      if (controller.signal.aborted || requestTokenRef.current !== requestId) return
      if (issue.status === 409) onRefreshRef.current?.()
      setError(issue.message)
    } finally {
      if (!controller.signal.aborted && requestTokenRef.current === requestId) {
        setBusy("")
      }
    }
  }

  async function removeRule() {
    requestControllerRef.current?.abort()
    const controller = new AbortController()
    requestControllerRef.current = controller
    const requestId = (requestTokenRef.current += 1)
    setBusy("rule")
    setError("")
    try {
      await request(`${base}/merchant-rule`, { method: "DELETE", signal: controller.signal })
      if (controller.signal.aborted || requestTokenRef.current !== requestId) return
      setRule(null)
      onPrivateSaved?.()
    } catch (issue) {
      if (!controller.signal.aborted && requestTokenRef.current === requestId) {
        setError(issue.message)
      }
    } finally {
      if (!controller.signal.aborted && requestTokenRef.current === requestId) {
        setBusy("")
      }
    }
  }

  const saveLabel = impact
    ? nextEnabled
      ? "확인하고 다음 거래"
      : "확인하고 저장"
    : nextEnabled
      ? "저장하고 다음 거래"
      : "분류 저장"

  const headerExtra = (
    <div className="grid gap-2.5">
      <div className="flex items-baseline justify-between gap-3 rounded-[var(--radius-control)] border border-border bg-subtle px-3.5 py-2.5">
        <span className="text-[13px] font-medium text-ink-secondary">
          순결제액{row.net_estimated ? " · 잠정" : ""}
        </span>
        <strong className="tabular-nums text-[22px] leading-tight font-bold tracking-[-0.03em] text-ink">
          {money(row.net_minor, row.currency)}
        </strong>
      </div>

      {reviewPosition && (
        <div
          aria-label="분류 검토 진행"
          className="grid gap-2 rounded-[var(--radius-control)] border border-border bg-surface-footer px-3 py-2.5"
        >
          <div className="flex flex-wrap items-center gap-2">
            <strong aria-live="polite" className="mr-auto tabular-nums text-[13px] font-semibold text-ink">
              {reviewPosition.current}/{reviewPosition.total}건
            </strong>
            <Button type="button" variant="secondary" size="sm" disabled={!onPrevious || Boolean(busy)} onClick={onPrevious}>
              이전
            </Button>
            <Button type="button" variant="secondary" size="sm" disabled={!onSkip || Boolean(busy)} onClick={onSkip}>
              잠시 보류
            </Button>
          </div>
          <div
            role="progressbar"
            aria-label="분류 검토 진행률"
            aria-valuemin={reviewPosition.total > 0 ? 1 : 0}
            aria-valuemax={Math.max(1, reviewPosition.total)}
            aria-valuenow={reviewPosition.current}
            aria-valuetext={`${reviewPosition.current}/${reviewPosition.total}건`}
            className="h-1.5 w-full overflow-hidden rounded-full bg-subtle"
          >
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{
                width: `${
                  reviewPosition.total > 0
                    ? Math.min(100, Math.max(0, (reviewPosition.current / reviewPosition.total) * 100))
                    : 0
                }%`,
              }}
            />
          </div>
        </div>
      )}
    </div>
  )

  const footer = editable ? (
    <div className="flex flex-wrap items-center gap-2.5">
      {impact ? (
        <>
          <Button type="submit" form={formId} variant="primary" disabled={Boolean(busy) || updatedDuringEdit}>
            {busy === "impact" ? "공유 영향 다시 확인 중…" : saveLabel}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={Boolean(busy)}
            onClick={() => {
              setImpact(null)
              setPendingDisposition(null)
            }}
          >
            확인 취소
          </Button>
        </>
      ) : !major ? (
        <>
          {row.category?.state !== "unclassified" && (
            <Button
              type="button"
              variant="primary"
              disabled={Boolean(busy) || updatedDuringEdit}
              onClick={(event) => save(event, "confirmed")}
            >
              미분류로 확정
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            disabled={Boolean(busy) || updatedDuringEdit || (!changed && row.category?.reason_code === "manual_clear")}
            onClick={(event) => save(event, "later")}
          >
            나중에 검토
          </Button>
        </>
      ) : reviewable ? (
        <Button
          type="button"
          variant="primary"
          disabled={Boolean(busy) || updatedDuringEdit}
          onClick={review}
        >
          {busy === "review" ? "확인 중…" : nextEnabled ? "분류 확인하고 다음 거래" : "제안 분류 확인"}
        </Button>
      ) : (
        <Button
          type="submit"
          form={formId}
          variant="primary"
          disabled={Boolean(busy) || updatedDuringEdit || (!changed && !applyToMerchant)}
        >
          {busy === "save" || busy === "impact" ? "공유 영향 확인 중…" : saveLabel}
        </Button>
      )}
    </div>
  ) : (
    <div className="flex justify-end">
      <Button type="button" variant="secondary" onClick={onClose}>
        닫기
      </Button>
    </div>
  )

  return (
    <Drawer
      open
      busy={Boolean(busy)}
      onOpenChange={(open) => {
        if (!open && !busy) onClose?.()
      }}
      onCloseAutoFocus={onCloseAutoFocus}
      title={row.merchant}
      description={dateLabel(row.occurred_on, { year: "numeric", weekday: "long" })}
      headerExtra={headerExtra}
      footer={footer}
    >
      <div className="grid gap-4">
        <dl className="grid divide-y divide-border border-b border-border text-sm">
          <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-2 py-2.5 first:pt-0">
            <dt className="text-[13px] text-ink-tertiary">결제한 사람</dt>
            <dd className="flex items-center gap-2 font-medium text-ink">
              <ProfileAvatar name={ownerName} src={row.avatar_url} size="sm" />
              <span className="truncate">{ownerName}</span>
            </dd>
          </div>
          <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-2 py-2.5">
            <dt className="text-[13px] text-ink-tertiary">카드</dt>
            <dd className="font-medium text-ink break-words">{shortCardLabel(row)}</dd>
          </div>
          <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-2 py-2.5">
            <dt className="text-[13px] text-ink-tertiary">거래 상태</dt>
            <dd className="font-medium text-ink">
              {typeLabels[row.status] ?? row.status}
              {typeLabels[row.kind] ? ` · ${typeLabels[row.kind]}` : ""}
            </dd>
          </div>
          <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-2 py-2.5">
            <dt className="text-[13px] text-ink-tertiary">카테고리</dt>
            <dd className="flex flex-wrap items-center gap-2 font-medium text-ink">
              <span>{categoryDisplay(row, taxonomy)}</span>
              <ReviewStatusBadge category={row.category} />
            </dd>
          </div>
        </dl>

        <PaymentHistory row={row} />

        {editable && (
          <details className="group border-t border-border pt-4">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-ink">
              <span>분류 출처 · {categorySource(row.category)}</span>
              <ChevronDown
                size={16}
                strokeWidth={1.85}
                aria-hidden="true"
                className="shrink-0 text-ink-tertiary transition-transform duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-open:rotate-180"
              />
            </summary>
            <div className="mt-2 grid gap-1.5 text-[13px] leading-relaxed text-ink-secondary">
              {row.category?.reviewed && row.category.source !== "manual" && (
                <p>확인 전 출처는 {categorySource({ ...row.category, reviewed: false })}예요.</p>
              )}
              {row.category?.reason && (
                <p className="flex items-start gap-2">
                  <CircleHelp size={15} strokeWidth={1.85} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
                  <span>{row.category.reason}</span>
                </p>
              )}
            </div>
          </details>
        )}

        {editable && (
          <form id={formId} onSubmit={save} aria-busy={Boolean(busy)} className="grid gap-4 border-t border-border pt-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <label htmlFor={majorId} className="text-[13px] font-medium text-ink-secondary">
                  대분류
                </label>
                <select
                  id={majorId}
                  value={major}
                  disabled={Boolean(busy)}
                  onChange={(event) => {
                    setMajor(event.target.value)
                    setMinor("")
                    if (!event.target.value) setApplyToMerchant(false)
                    setPendingDisposition(null)
                    edit()
                  }}
                  className={CONTROL_FIELD_CLASS}
                >
                  <option value="">미분류</option>
                  {taxonomy.list.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid gap-1.5">
                <label htmlFor={minorId} className="text-[13px] font-medium text-ink-secondary">
                  소분류
                </label>
                <select
                  id={minorId}
                  value={minor}
                  disabled={!options.length || Boolean(busy)}
                  onChange={(event) => {
                    setMinor(event.target.value)
                    edit()
                  }}
                  className={CONTROL_FIELD_CLASS}
                >
                  <option value="">소분류 없음</option>
                  {options.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {updatedDuringEdit && (
              <section
                role="status"
                className="grid gap-2 rounded-[var(--radius-control)] border border-warning-border bg-warning-soft px-4 py-3 text-[13px] text-ink"
              >
                <strong className="font-semibold text-warning">편집 중 거래 분류가 바뀌었어요.</strong>
                <p className="text-ink-secondary">
                  현재 분류는 {categoryDisplay(row, taxonomy)}이고, 입력한 선택은 유지했어요.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setBaseline(sourceKey)
                      setError("")
                    }}
                  >
                    내 선택 유지
                  </Button>
                  <Button type="button" variant="secondary" size="sm" onClick={acceptUpdate}>
                    현재 분류 사용
                  </Button>
                </div>
              </section>
            )}

            {row.private && (
              <section className="grid gap-2 text-[13px]">
                {rule && (
                  <p className="flex flex-wrap items-center gap-2 text-ink-secondary">
                    <span>
                      저장된 가맹점 규칙 · {taxonomy.minor[rule.minor_id] || taxonomy.major[rule.major_id]}
                    </span>
                    <Button type="button" variant="link" size="sm" onClick={removeRule} disabled={Boolean(busy)}>
                      규칙 삭제
                    </Button>
                  </p>
                )}
                {major && (
                  <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-ink">
                    <input
                      type="checkbox"
                      checked={applyToMerchant}
                      disabled={Boolean(busy)}
                      onChange={(event) => {
                        setApplyToMerchant(event.target.checked)
                        edit()
                      }}
                      className="h-4 w-4 accent-accent"
                    />
                    <span>앞으로 이 가맹점에 적용</span>
                  </label>
                )}
                {major && applyToMerchant && (
                  <p className="leading-relaxed text-ink-tertiary">
                    새로 들어오는 이 가맹점의 거래에 적용돼요. 분류를 조건으로 쓰는 그룹에서 앞으로 보이는 거래가 바뀔 수 있어요.
                  </p>
                )}
              </section>
            )}

            {impact && <SharingImpact impact={impact} />}

            {(error || refreshError) && (
              <p className="text-[13px] font-medium text-negative" role="alert">
                {error || refreshError}
              </p>
            )}
          </form>
        )}

        {editable && row.private && <PrivateNotes row={row} onSaved={onPrivateSaved} />}
      </div>
    </Drawer>
  )
}
