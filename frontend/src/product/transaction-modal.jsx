import { useEffect, useRef, useState } from "react"
import { CircleHelp } from "lucide-react"
import { dateLabel, money, request } from "./client"
import { Modal, ProfileAvatar } from "./primitives"
import { categoryDisplay, categorySource, ReviewMarker, shortCardLabel, typeLabels } from "./transaction-display"
import "./transaction-modal.css"

function SharingImpact({ impact }) {
  const heading = useRef(null)
  useEffect(() => { heading.current?.focus() }, [impact])
  return <section className="category-sharing-impact" aria-labelledby="category-sharing-impact-title">
    <h3 id="category-sharing-impact-title" ref={heading} tabIndex={-1}>그룹 공유가 바뀌어요</h3>
    {impact.gain.length > 0 && <div>
      <strong>이 거래가 새로 보이는 그룹</strong>
      <ul>{impact.gain.map((group) => <li key={group.id}>{group.name}</li>)}</ul>
    </div>}
    {impact.lose.length > 0 && <div>
      <strong>이 거래가 더는 보이지 않는 그룹</strong>
      <ul>{impact.lose.map((group) => <li key={group.id}>{group.name}</li>)}</ul>
    </div>}
  </section>
}

function PaymentHistory({ row }) {
  if (row.status === "approved" && !row.standalone_reversal) return null
  const reversals = row.reversals ?? []
  const canceledMinor = Math.max(0, row.amount_minor - row.net_minor)
  const known = reversals.filter((event) => !event.net_estimated)
    .reduce((total, event) => total + Math.max(0, -event.net_minor), 0)
  return <section className="payment-history" aria-labelledby="payment-history-title">
    <h3 id="payment-history-title">승인 및 취소 내역</h3>
    <dl className="detail-facts">
      <div><dt>{row.standalone_reversal ? "취소 접수" : "최초 승인"}</dt><dd>{dateLabel(row.occurred_on)} · {money(row.standalone_reversal ? row.net_minor : row.amount_minor, row.currency)}</dd></div>
      {reversals.map((event, index) => <div key={index}><dt>{typeLabels[event.status]}</dt><dd>
        {dateLabel(event.occurred_on)}{event.occurred_at ? ` ${event.occurred_at.slice(0, 5)}` : ""} · {event.net_estimated && !event.net_minor ? "금액 미확인" : money(Math.abs(event.net_minor), event.currency)}
      </dd></div>)}
      {!row.standalone_reversal && !row.net_estimated && <div><dt>취소 합계</dt><dd>{money(canceledMinor, row.currency)}</dd></div>}
    </dl>
    {row.net_estimated ? <p>카드사에서 정확한 취소 금액을 확인하는 중이에요.</p>
      : !row.standalone_reversal && (!reversals.length || known < canceledMinor) && <p>{row.reversals
        ? "승인액과 순결제액으로 취소 합계를 확인했어요. 일부 취소 날짜는 제공되지 않았어요."
        : "공유된 승인액과 순결제액으로 취소 합계를 표시해요."}</p>}
  </section>
}

function PrivateNotes({ row, onSaved }) {
  const [metadata, setMetadata] = useState(row.private)
  const [note, setNote] = useState(row.private.note)
  const [tags, setTags] = useState(row.private.tags.join(", "))
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState("")
  const [error, setError] = useState("")
  const selectedTags = tags.split(",").map((tag) => tag.trim()).filter(Boolean)
  const altered = note !== metadata.note || selectedTags.join(", ") !== metadata.tags.join(", ")

  async function save(event) {
    event.preventDefault()
    setStatus("")
    if (selectedTags.length > 10 || selectedTags.some((tag) => tag.length > 30)) {
      setError("태그는 10개까지, 한 태그당 30자까지 입력할 수 있어요.")
      return
    }
    setError("")
    setBusy(true)
    try {
      const result = await request(`/dashboard/personal/transactions/${row.id}/private`, {
        method: "PUT", body: { note, tags: selectedTags },
      })
      setMetadata(result.private)
      setNote(result.private.note)
      setTags(result.private.tags.join(", "))
      setStatus("개인 메모와 태그를 저장했어요.")
      onSaved?.()
    } catch (issue) { setError(issue.message) }
    finally { setBusy(false) }
  }

  return <details className="detail-private">
    <summary>개인 메모·태그{metadata.tags.length ? ` · ${metadata.tags.join(", ")}` : ""}</summary>
    <p>내 가계부의 검색에 사용돼요. 그룹에서는 나만의 메모와 태그가 보이지 않아요.</p>
    <form onSubmit={save}>
      <label className="field-label">메모<textarea className="field-input" rows={3} maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} /></label>
      <label className="field-label">태그 (쉼표로 구분)<input className="field-input" maxLength={330} value={tags} onChange={(event) => setTags(event.target.value)} /></label>
      <button type="submit" className="btn btn-secondary" disabled={busy || !altered}>개인 메모·태그 저장</button>
      {error && <p className="error-line" role="alert">{error}</p>}
      <p className="row-caption" role="status">{status}</p>
    </form>
  </details>
}

export function TransactionModal({ row, taxonomy, editable, onClose, onSaved, onReviewed, nextEnabled, reviewPosition, onPrevious, onSkip, onPrivateSaved, onRefresh }) {
  const currentMajor = row.category?.major_id || ""
  const currentMinor = row.category?.minor_id || ""
  const revision = row.category?.revision
  const sourceKey = revision || [currentMajor, currentMinor, row.category?.source, row.category?.state, row.category?.reason_code, row.category?.reviewed].join("|")
  const latestSource = useRef(sourceKey)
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

  useEffect(() => {
    latestSource.current = sourceKey
    if (sourceKey === baseline) return
    setImpact(null)
    if (!dirty) {
      setBaseline(sourceKey)
      setMajor(currentMajor)
      setMinor(currentMinor)
    }
  }, [sourceKey, baseline, dirty, currentMajor, currentMinor])

  function edit() {
    setDirty(true)
    setImpact(null)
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
    setBusy("save")
    setError("")
    const choice = { major_id: major || null, minor_id: minor || null }
    const body = { ...choice, ...(disposition ? { disposition } : {}), ...(applyToMerchant ? { apply_to_merchant: true } : {}),
      ...(revision ? { expected_revision: revision } : {}) }
    try {
      if (!impact) {
        const preview = await request(base + "/impact", { method: "POST", body: choice })
        if (latestSource.current !== sourceKey) return
        if (preview.confirmation_token) {
          setPendingDisposition(disposition)
          setImpact(preview)
          return
        }
      }
      if (impact?.confirmation_token) body.confirmation_token = impact.confirmation_token
      const result = await request(base, { method: "PUT", body })
      await onSaved(result.category)
    } catch (issue) {
      if (issue.status === 409) {
        setImpact(null)
        onRefresh?.()
      }
      setError(issue.message)
    } finally {
      setBusy("")
    }
  }

  async function review() {
    if (busy || !reviewable || updatedDuringEdit) return
    setBusy("review")
    setError("")
    try {
      const result = await request(base + "/review", {
        method: "POST", body: { major_id: currentMajor, minor_id: currentMinor || null },
      })
      await onReviewed(result.category)
    } catch (issue) {
      if (issue.status === 409) onRefresh?.()
      setError(issue.message)
    }
    finally { setBusy("") }
  }

  async function removeRule() {
    setBusy("rule")
    setError("")
    try {
      await request(base + "/merchant-rule", { method: "DELETE" })
      setRule(null)
      onPrivateSaved?.()
    } catch (issue) { setError(issue.message) }
    finally { setBusy("") }
  }

  const saveLabel = impact ? (nextEnabled ? "확인하고 다음 거래" : "확인하고 저장")
    : nextEnabled ? "저장하고 다음 거래" : "분류 저장"
  return <Modal open onOpenChange={(open) => { if (!open && !busy) onClose() }} title={row.merchant}
    description={dateLabel(row.occurred_on, { year: "numeric", weekday: "long" })}>
    {reviewPosition && <div className="review-navigation" aria-label="분류 검토 진행">
      <strong aria-live="polite">{reviewPosition.current}/{reviewPosition.total}건</strong>
      <button type="button" className="btn btn-secondary" disabled={!onPrevious || !!busy} onClick={onPrevious}>이전</button>
      <button type="button" className="btn btn-secondary" disabled={!onSkip || !!busy} onClick={onSkip}>잠시 보류</button>
    </div>}
    <div className="detail-amount"><span>순결제액{row.net_estimated ? " · 잠정" : ""}</span><strong>{money(row.net_minor, row.currency)}</strong></div>
    <dl className="detail-facts">
      <div><dt>결제한 사람</dt><dd className="detail-owner"><ProfileAvatar name={ownerName} src={row.avatar_url} />{ownerName}</dd></div>
      <div><dt>카드</dt><dd>{shortCardLabel(row)}</dd></div>
      <div><dt>거래 상태</dt><dd>{typeLabels[row.status] ?? row.status}{typeLabels[row.kind] ? ` · ${typeLabels[row.kind]}` : ""}</dd></div>
      <div><dt>카테고리</dt><dd>{categoryDisplay(row, taxonomy)} <ReviewMarker category={row.category} /></dd></div>
    </dl>
    <PaymentHistory row={row} />
    {editable && <details className="detail-source"><summary>분류 출처 · {categorySource(row.category)}</summary>
      {row.category?.reviewed && row.category.source !== "manual" && <p>확인 전 출처는 {categorySource({ ...row.category, reviewed: false })}예요.</p>}
      {row.category?.reason && <p className="detail-reason"><CircleHelp size={15}/><span>{row.category.reason}</span></p>}
    </details>}
    {editable && <form className="detail-edit" onSubmit={save} aria-busy={!!busy}>
      <div>
        <label className="field-label">대분류
          <select className="field-input" value={major} onChange={(event) => {
            setMajor(event.target.value)
            setMinor("")
            if (!event.target.value) setApplyToMerchant(false)
            setPendingDisposition(null)
            edit()
          }} disabled={!!busy}>
            <option value="">미분류</option>{taxonomy.list.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="field-label">소분류
          <select className="field-input" value={minor} onChange={(event) => { setMinor(event.target.value); edit() }} disabled={!options.length || !!busy}>
            <option value="">소분류 없음</option>{options.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
      </div>
      {updatedDuringEdit && <section className="category-sharing-impact" role="status">
        <strong>편집 중 거래 분류가 바뀌었어요.</strong>
        <p>현재 분류는 {categoryDisplay(row, taxonomy)}이고, 입력한 선택은 유지했어요.</p>
        <footer className="category-edit-actions">
          <button type="button" className="btn btn-secondary" onClick={() => { setBaseline(sourceKey); setError("") }}>내 선택 유지</button>
          <button type="button" className="btn btn-secondary" onClick={acceptUpdate}>현재 분류 사용</button>
        </footer>
      </section>}
      {row.private && <section className="merchant-rule">
        {rule && <p>저장된 가맹점 규칙 · {taxonomy.minor[rule.minor_id] || taxonomy.major[rule.major_id]}
          <button type="button" className="text-btn" onClick={removeRule} disabled={!!busy}>규칙 삭제</button></p>}
        {major && <label><input type="checkbox" checked={applyToMerchant} disabled={!!busy} onChange={(event) => { setApplyToMerchant(event.target.checked); edit() }} />앞으로 이 가맹점에 적용</label>}
        {major && applyToMerchant && <p>새로 들어오는 이 가맹점의 거래에 적용돼요. 분류를 조건으로 쓰는 그룹에서 앞으로 보이는 거래가 바뀔 수 있어요.</p>}
      </section>}
      {impact && <SharingImpact impact={impact} />}
      {error && <p className="error-line" role="alert">{error}</p>}
      <footer className="category-edit-actions">
        {impact ? <button type="submit" className="btn btn-primary" disabled={!!busy || updatedDuringEdit}>{saveLabel}</button>
          : !major ? <>
            {row.category?.state !== "unclassified" && <button type="button" className="btn btn-primary" disabled={!!busy || updatedDuringEdit} onClick={(event) => save(event, "confirmed")}>미분류로 확정</button>}
            <button type="button" className="btn btn-secondary" disabled={!!busy || updatedDuringEdit || (!changed && row.category?.reason_code === "manual_clear")} onClick={(event) => save(event, "later")}>나중에 검토</button>
          </> : reviewable ? <button type="button" className="btn btn-primary" onClick={review} disabled={!!busy || updatedDuringEdit}>
            {busy === "review" ? "확인 중…" : nextEnabled ? "분류 확인하고 다음 거래" : "제안 분류 확인"}
          </button> : <button type="submit" className="btn btn-primary" disabled={!!busy || updatedDuringEdit || (!changed && !applyToMerchant)}>
            {busy === "save" ? "공유 영향 확인 중…" : saveLabel}
          </button>}
        {impact && <button type="button" className="text-btn" disabled={!!busy} onClick={() => { setImpact(null); setPendingDisposition(null) }}>확인 취소</button>}
      </footer>
    </form>}
    {editable && row.private && <PrivateNotes row={row} onSaved={onPrivateSaved} />}
  </Modal>
}
