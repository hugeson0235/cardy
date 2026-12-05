import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  ArrowDownLeft, ArrowLeft, ArrowRight, ChevronRight, LockKeyhole,
  LogOut, Mail, Plus, RefreshCw, ShieldCheck, Users,
} from 'lucide-react'
import Dashboard from './dashboard.jsx'
import { dateLabel, money, monthLabel, request } from './client.js'
import { Modal, ProfileAvatar } from './primitives.jsx'
import { currentRoute, routeTarget } from './navigation.js'
import { TransactionModal } from './transaction-modal.jsx'
import './groups.css'

const roles = { owner: '그룹장', member: '구성원' }
const counts = new Intl.NumberFormat('ko-KR')
const categoryScopeNote = '카테고리가 새로 분류되거나 바뀌면 공유되는 거래가 달라질 수 있어요.'
const invitationHistoryNote = '새 구성원은 이미 공유된 과거 거래와 앞으로 이 그룹에 공유되는 거래를 볼 수 있어요.'
const activityTime = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: 'numeric',
})

function useGroupQuery(path, revision = 0, { method = 'GET', body, keepData = false } = {}) {
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    request(path, { method, body, signal: controller.signal }).then(
      data => { if (!controller.signal.aborted) setResult({ path, revision, data }) },
      error => { if (!controller.signal.aborted) setResult({ path, revision, error }) },
    )
    return () => controller.abort()
  }, [path, revision, method, body])
  if (result?.path !== path || (result.revision !== revision && !(keepData && result.data))) return null
  return result
}

function QuietGroupState({ title, detail, action }) {
  return (
    <section className="paper quiet-state group-quiet">
      <span className="group-emblem"><Users size={21} aria-hidden="true" /></span>
      <h2>{title}</h2>
      {detail && <p>{detail}</p>}
      {action}
    </section>
  )
}

function GroupBack({ navigate, back }) {
  return (
    <button type="button" className="group-back" onClick={() => back ? back('/groups') : navigate('/groups')}>
      <ArrowLeft size={16} aria-hidden="true" /> 뒤로
    </button>
  )
}

export function GroupDirectory({ navigate, notify }) {
  const [revision, setRevision] = useState(0)
  const result = useGroupQuery('/groups', revision)
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const entry = useRef(null)
  const name = useRef(null)
  const groups = result?.data?.groups || []

  useEffect(() => {
    if (adding) name.current?.focus()
  }, [adding])

  function closeCreate() {
    setAdding(false)
    setError('')
    entry.current?.focus()
  }

  async function create(event) {
    event.preventDefault()
    if (busy) return
    const value = new FormData(event.currentTarget).get('name').trim()
    if (!value) {
      setError('그룹 이름을 입력해 주세요.')
      name.current?.focus()
      return
    }
    setError('')
    setBusy(true)
    try {
      const { group } = await request('/groups', { method: 'POST', body: { name: value } })
      notify('그룹을 만들었어요.')
      navigate('/groups/' + group.id)
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="groups-screen">
      <header className="groups-page-header">
        <div>
          <h1 className="screen-heading">공유 그룹</h1>
          <p className="screen-description">가족이나 모임과 선택한 카드 거래를 한 장부에서 확인하세요.</p>
        </div>
        <button ref={entry} type="button" className="btn btn-primary" onClick={() => setAdding(true)} aria-expanded={adding} aria-controls={adding ? 'new-group' : undefined}>
          <Plus size={17} aria-hidden="true" /> 그룹 만들기
        </button>
      </header>

      {adding && (
        <section id="new-group" className="paper group-form-panel" aria-labelledby="new-group-heading">
          <h2 id="new-group-heading">새 그룹</h2>
          <form onSubmit={create} aria-busy={busy}>
            <div className="group-form-row">
              <div className="group-field">
                <label className="field-label" htmlFor="new-group-name">그룹 이름</label>
                <input ref={name} id="new-group-name" name="name" className="field-input" placeholder="가족 장부" maxLength={100} required readOnly={busy} />
              </div>
              <div className="group-button-row">
                <button type="button" className="btn btn-secondary" onClick={closeCreate} disabled={busy}>취소</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? '만드는 중…' : '만들기'}</button>
              </div>
            </div>
            {error && <p className="error-line" role="alert">{error}</p>}
          </form>
        </section>
      )}

      {!result && <p className="paper group-loading" role="status">그룹을 불러오는 중이에요…</p>}
      {result?.error && (
        <QuietGroupState title="그룹을 불러오지 못했어요" detail={result.error.message}
          action={<button type="button" className="btn btn-secondary" onClick={() => setRevision(value => value + 1)}>다시 시도</button>} />
      )}
      {result?.data && !groups.length && (
        <QuietGroupState title="아직 참여한 그룹이 없어요" detail="그룹을 만들어 구성원을 초대하거나, 받은 초대 링크로 참여할 수 있어요." />
      )}
      {!!groups.length && (
        <ul className="group-directory" aria-label="참여한 그룹">
          {groups.map(group => (
            <li key={group.id}>
              <a className="paper group-directory-card" href={'#/groups/' + group.id} onClick={event => {
                if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                event.preventDefault()
                navigate('/groups/' + group.id)
              }}>
                <span className="group-emblem"><Users size={21} aria-hidden="true" /></span>
                <span className="group-card-copy">
                  <strong>{group.name}</strong>
                  <span className="row-caption">{counts.format(group.member_count)}명 · {roles[group.role]}</span>
                </span>
                <ChevronRight className="group-card-arrow" size={20} aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const shareReviewViews = [
  { id: 'matches', title: '공유될 거래', count: 'match_count' },
  { id: 'added', title: '새로 공유', count: 'added_count' },
  { id: 'removed', title: '공유에서 제외', count: 'removed_count' },
]
const shareReviewLimit = 5
const sharePromptLimit = 10
const firstShareExamples = ['식비만 공유', '주말 거래만 공유']

function ShareReviewRows({ draft, showChanges, view, offset, page, onView, onPage, onRetry, onTransaction }) {
  const label = draft ? shareReviewViews.find(item => item.id === view).title : '현재 공유 중인 거래'
  return (
    <section className="group-review-transactions" aria-label={draft ? '공유 전 거래 확인' : label}>
      {showChanges && <div className="group-review-views" role="group" aria-label="검토할 거래">
        {shareReviewViews.map(item => (
          <button key={item.id} type="button" className="btn btn-secondary" aria-pressed={view === item.id}
            onClick={() => onView(item.id)}>
            {item.title} <span>{counts.format(draft[item.count])}건</span>
          </button>
        ))}
      </div>}
      {!page && <p className="row-caption" role="status">거래를 불러오는 중…</p>}
      {page?.error && (
        <div className="group-button-row">
          <p className="error-line" role="alert">{page.error}</p>
          <button type="button" className="text-btn" onClick={onRetry}>다시 불러오기</button>
        </div>
      )}
      {page?.data && (
        <>
          {page.data.transactions.length ? (
            <ul className="group-review-list" aria-label={label}>
              {page.data.transactions.map(row => (
                <li key={row.id}>
                  <button type="button" className="group-review-transaction" aria-label={`${row.merchant} 내 거래 상세`}
                    onClick={event => onTransaction(row.id, event.currentTarget)}>
                    <div><strong>{row.merchant}</strong><span className="row-caption">{dateLabel(row.occurred_on)} · {row.card_label} · {row.category_label}</span></div>
                    <span className="group-review-money">{money(row.net_minor, row.currency)}{Boolean(row.net_estimated) && <small>잠정</small>}</span>
                    <ChevronRight size={15} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="row-caption group-review-empty">이 목록에 해당하는 거래가 없어요.</p>}
          {page.data.total > shareReviewLimit && (
            <div className="group-review-paging" aria-label="검토 거래 페이지">
              <button type="button" className="btn btn-secondary" disabled={offset === 0}
                onClick={() => onPage(Math.max(0, offset - shareReviewLimit))}>이전 거래</button>
              <span className="row-caption" role="status">{counts.format(offset + 1)}–{counts.format(Math.min(offset + shareReviewLimit, page.data.total))}건</span>
              <button type="button" className="btn btn-secondary" disabled={offset + shareReviewLimit >= page.data.total}
                onClick={() => onPage(offset + shareReviewLimit)}>다음 거래</button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function PrivateTransaction({ id, onClose }) {
  const result = useGroupQuery('/dashboard/personal/transactions/' + id)
  const categories = useGroupQuery('/categories')
  if (!result?.data || !categories?.data) return <Modal open onOpenChange={open => { if (!open) onClose() }} title="내 거래 상세">
    <p role={result?.error || categories?.error ? 'alert' : 'status'}>{result?.error?.message || categories?.error?.message || '거래를 불러오는 중이에요…'}</p>
  </Modal>
  const list = categories.data.categories
  const taxonomy = {
    list,
    major: Object.fromEntries(list.map(major => [major.id, major.name])),
    minor: Object.fromEntries(list.flatMap(major => major.children.map(minor => [minor.id, minor.name]))),
  }
  return <TransactionModal row={result.data.transaction} taxonomy={taxonomy} editable={false} onClose={onClose} />
}

function CurrentSharing({ path, revision, onTransaction }) {
  const [offset, setOffset] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const result = useGroupQuery(`${path}/transactions?limit=${shareReviewLimit}&offset=${offset}`, `${revision}.${attempt}`, { keepData: true })
  const page = result?.error ? { error: result.error.message } : result
  const total = result?.data?.total

  useEffect(() => {
    if (total !== undefined && offset > 0 && offset >= total) {
      setOffset(Math.floor(Math.max(0, total - 1) / shareReviewLimit) * shareReviewLimit)
    }
  }, [total, offset])

  return <ShareReviewRows offset={offset} page={page} onPage={setOffset} onTransaction={onTransaction}
    onRetry={() => setAttempt(value => value + 1)} />
}

function ShareWorkspace({ path, mode, active, groupName, memberCount, reviewContext, hasActiveScope, onSaved, onClose, onTransaction }) {
  const [prompt, setPrompt] = useState('')
  const [history, setHistory] = useState([])
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [view, setView] = useState('matches')
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const promptId = useId()
  const reviewId = useId()
  const directionsId = useId()
  const input = useRef(null)
  const review = useRef(null)
  const token = draft?.draft_token
  const currentPage = page?.token === token && page?.view === view && page?.offset === offset && page?.attempt === attempt
    && page?.reviewContext === reviewContext ? page : null

  useEffect(() => {
    if (!active) return
    if (draft) review.current?.focus()
    else input.current?.focus()
  }, [active, draft])
  useEffect(() => {
    if (!token || !active) return
    const controller = new AbortController()
    request(path + '/draft/transactions', {
      method: 'POST',
      body: { draft_token: token, view, offset, limit: shareReviewLimit },
      signal: controller.signal,
    }).then(data => {
      if (!controller.signal.aborted) setPage({ token, view, offset, attempt, reviewContext, data })
    }, failure => {
      if (controller.signal.aborted) return
      if (failure.status === 409) {
        setDraft(null)
        setError(failure.message)
        input.current?.focus()
      } else {
        setPage({ token, view, offset, attempt, reviewContext, error: failure.message })
      }
    })
    return () => controller.abort()
  }, [token, view, offset, attempt, path, active, reviewContext])

  async function preview(event) {
    event.preventDefault()
    const next = prompt.trim()
    if (busy || (!next && (draft || !history.length)) || (next && history.length >= sharePromptLimit)) return
    const turns = next ? [...history, next] : history
    setBusy('preview')
    setError('')
    try {
      const result = await request(path + '/draft', {
        method: 'POST',
        body: { prompt: turns.at(-1), ...(draft
          ? { previous_draft_token: draft.draft_token }
          : { edit_active: mode === 'edit', history: turns.slice(0, -1) }) },
      })
      setHistory(turns)
      setDraft(result)
      setPrompt('')
      setView('matches')
      setOffset(0)
    } catch (failure) {
      if (failure.status === 409 && draft) {
        setDraft(null)
        setError('검토하던 범위가 만료되었거나 변경됐어요. 이전 요청과 수정 내용을 다시 확인해 주세요.')
      } else {
        setError(failure.message)
      }
      input.current?.focus()
    } finally {
      setBusy('')
    }
  }

  async function confirm() {
    if (busy || !draft || !currentPage?.data || prompt.trim()) return
    setBusy('confirm')
    setError('')
    try {
      const result = await request(path + '/confirm', {
        method: 'POST', body: { draft_token: draft.draft_token },
      })
      onSaved(result)
    } catch (failure) {
      if (failure.status === 409) {
        setDraft(null)
        input.current?.focus()
      }
      setError(failure.message)
    } finally {
      setBusy('')
    }
  }

  function discard() {
    setDraft(null)
    setHistory([])
    setPrompt('')
    setError('')
    input.current?.focus()
  }

  return (
    <div className="group-share-workspace" hidden={!active}>
      <form className="group-share-form" onSubmit={preview} aria-busy={busy === 'preview'}>
        {history.length > 0 && <details className="group-review-history">
          <summary>이 초안의 요청과 수정 {counts.format(history.length)}개</summary>
          <ol>{history.map((turn, index) => <li key={index}>{turn}</li>)}</ol>
        </details>}
        <div className="group-field">
          <label htmlFor={promptId} className="field-label">{history.length ? '이 범위에서 무엇을 바꿀까요?'
            : mode === 'edit' ? '현재 공유 범위에서 무엇을 바꿀까요?' : '어떤 거래를 공유할까요?'}</label>
          <textarea ref={input} id={promptId} className="field-input" value={prompt}
            onChange={event => {
              setPrompt(event.currentTarget.value)
              setError('')
            }} rows={3} maxLength={500} required={!history.length} readOnly={Boolean(busy) || history.length >= sharePromptLimit}
            aria-invalid={Boolean(error && prompt.trim())} aria-describedby={directionsId}
            placeholder={draft || mode === 'edit' ? '예: 카페는 빼고 주말 거래만 공유해 줘' : '예: 데이트와 관련된 거래를 골라서 공유해 줘'} />
          <p id={directionsId} className="row-caption">{history.length >= sharePromptLimit
            ? '이 초안의 수정 한도에 도달했어요. 검토 중인 범위를 저장하거나 새로 작성할 수 있어요.' : history.length
            ? '수정한 범위를 다시 검토한 뒤 공유할 수 있어요.'
            : mode === 'edit' ? '지금 공유 중인 범위에 수정 내용을 적용해요.'
            : hasActiveScope ? '새 요청으로 범위를 만든 다음 현재 범위와 비교해요.'
            : '카드, 거래 유형, 카테고리, 가맹점, 금액, 날짜와 요일을 조합하거나 빼고 싶은 조건을 적어 주세요.'}</p>
        </div>
        {!hasActiveScope && !history.length && !prompt && <div className="group-button-row" role="group" aria-label="공유 요청 예시">
          {firstShareExamples.map(example => <button type="button" key={example} className="btn btn-secondary"
            onClick={() => { setPrompt(example); setError(''); input.current?.focus() }}>{example}</button>)}
        </div>}
        {error && <p className="error-line" role="alert">{error}</p>}
        <div className="group-button-row">
          <button type="button" className="text-btn" disabled={Boolean(busy)} onClick={onClose}>닫기</button>
          <button type="submit" className="btn btn-secondary"
            disabled={Boolean(busy) || (!prompt.trim() && (Boolean(draft) || !history.length)) || (Boolean(prompt.trim()) && history.length >= sharePromptLimit)}>
            {busy === 'preview' ? '범위 확인 중…' : draft ? '수정 범위 확인' : history.length ? '초안 다시 검토' : '공유 범위 확인'}
          </button>
          {(history.length > 0 || prompt.trim()) && <button type="button" className="group-danger-link"
            disabled={Boolean(busy)} onClick={discard}>초안 버리기</button>}
        </div>
      </form>
      {draft && (
        <section className="group-share-review" aria-labelledby={reviewId}>
          <div className="group-review-title">
            <ShieldCheck size={19} aria-hidden="true" />
            <h3 id={reviewId} tabIndex={-1} ref={review}>검토한 공유 범위</h3>
          </div>
          <p className="group-review-summary">{draft.summary}</p>
          {draft.assumptions?.length > 0 && (
            <div className="group-review-assumptions row-caption">
              <strong>판단 기준</strong>
              <ul>{draft.assumptions.map((assumption, index) => <li key={index}>{assumption}</li>)}</ul>
            </div>
          )}
          <p className="row-caption">이 조건에 맞는 과거 거래와 앞으로 들어올 거래는 현재 구성원과 나중에 참여하는 구성원이 볼 수 있어요.</p>
          {draft.category_based && <p className="row-caption">{categoryScopeNote}</p>}
          <div className="group-review-confirm">
            <div><strong>{groupName}</strong><p className="row-caption">구성원 {counts.format(memberCount)}명</p>
              <p className="row-caption">{hasActiveScope
              ? `추가 ${counts.format(draft.added_count)}건 · 제외 ${counts.format(draft.removed_count)}건`
              : `공유될 거래 ${counts.format(draft.match_count)}건`}</p></div>
            <button type="button" className="btn btn-primary" onClick={confirm}
              disabled={Boolean(busy) || !currentPage?.data || Boolean(prompt.trim())}>
              {busy === 'confirm' ? '공유하는 중…' : '이 범위로 공유'}
            </button>
          </div>
          <ShareReviewRows draft={draft} showChanges={hasActiveScope} view={view} offset={offset} page={currentPage} onView={next => {
            setView(next)
            setOffset(0)
          }} onPage={setOffset} onRetry={() => setAttempt(value => value + 1)} onTransaction={onTransaction} />
        </section>
      )}
    </div>
  )
}

function ConfirmGroupAction({ action, onClose, fallbackFocus }) {
  const dialog = useRef(null)
  const cancelButton = useRef(null)
  const applied = useRef(false)
  const titleId = useId()
  const detailId = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const element = dialog.current
    const opener = document.activeElement
    element.showModal()
    cancelButton.current?.focus()
    return () => {
      if (element.open) element.close()
      requestAnimationFrame(() => {
        if (opener?.isConnected && !(applied.current && action.focusPanel)) opener.focus()
        else fallbackFocus()
      })
    }
  }, [])

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action.run()
      applied.current = true
      onClose()
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="group-action-dialog" aria-labelledby={titleId} aria-describedby={detailId}
      onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
      <form onSubmit={submit} aria-busy={busy}>
        <h2 id={titleId}>{action.title}</h2>
        <p id={detailId}>{action.detail}</p>
        {error && <p className="error-line" role="alert">{error}</p>}
        <div className="group-button-row">
          <button type="button" className="btn btn-secondary" ref={cancelButton} onClick={onClose} disabled={busy}>취소</button>
          <button type="submit" className="btn btn-danger" disabled={busy}>{busy ? '처리 중…' : action.label}</button>
        </div>
      </form>
    </dialog>
  )
}

const inviteStatus = {
  pending: "응답 대기", accepted: "수락됨", failed: "발송 실패",
  expired: "만료됨", canceled: "취소됨", declined: "거절됨",
}

function retainedInviteLink(invitation) {
  return invitation.status === 'pending' && ['sent', 'legacy'].includes(invitation.delivery_status)
    && ['failed', 'unavailable'].includes(invitation.last_attempt_status)
}

function deliveryNotice(invitation) {
  if (!['pending', 'failed', 'expired'].includes(invitation.status)) return '초대 상태가 바뀌었어요. 초대 현황을 확인해 주세요.'
  if (retainedInviteLink(invitation)) return '재전송하지 못했어요. 이전에 보낸 초대 링크는 계속 사용할 수 있어요.'
  const status = invitation.last_attempt_status || invitation.delivery_status
  if (status === "sent") return "초대 메일을 보냈어요."
  if (status === "unavailable") return "메일 발송 환경이 설정되지 않았어요."
  return "초대 메일을 보내지 못했어요. 초대 목록에서 다시 보낼 수 있어요."
}

function InvitationForm({ path, notify, changed }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function invite(event) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const email = new FormData(form).get("email").trim()
    setError("")
    setBusy(true)
    try {
      const { invitation } = await request(path + "/invitations", { method: "POST", body: { email } })
      form.reset()
      notify(deliveryNotice(invitation))
      changed()
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="paper group-form-panel" aria-labelledby="group-inviting">
    <h2 id="group-inviting"><Mail size={19} aria-hidden="true" /> 구성원 초대</h2>
    <p className="row-caption group-form-note">{invitationHistoryNote}</p>
    <form onSubmit={invite} aria-busy={busy}>
      <div className="group-form-row">
        <div className="group-field">
          <label htmlFor="invite-email" className="field-label">초대할 이메일</label>
          <input type="email" id="invite-email" name="email" autoComplete="email"
            className="field-input" placeholder="name@example.com" maxLength={320} required readOnly={busy} />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          <Mail size={16} aria-hidden="true" /> {busy ? "보내는 중…" : "초대 보내기"}
        </button>
      </div>
      {error && <p className="error-line" role="alert">{error}</p>}
    </form>
  </section>
}

function GroupLabelForm({ title, field, description, value, maxLength, onSave, onClose }) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef(null)
  useEffect(() => { input.current?.focus() }, [])

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await onSave(input.current.value.trim())
      onClose()
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="paper group-form-panel group-label-form" aria-labelledby={id + '-title'}>
    <h2 id={id + '-title'}>{title}</h2>
    {description && <p className="row-caption group-form-note" id={id + '-description'}>{description}</p>}
    <form onSubmit={submit} aria-busy={busy}>
      <div className="group-form-row">
        <div className="group-field">
          <label className="field-label" htmlFor={id}>{field}</label>
          <input ref={input} className="field-input" id={id} defaultValue={value} maxLength={maxLength} readOnly={busy}
            required={!description} aria-describedby={description ? id + '-description' : undefined} />
        </div>
        <div className="group-button-row">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>취소</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? '저장 중…' : '저장'}</button>
        </div>
      </div>
      {error && <p className="error-line" role="alert">{error}</p>}
    </form>
  </section>
}

function MembersPanel({ data, user, path, changed, notify, ask, leave, active, routeSearch, revision, refreshing, refreshError }) {
  const [sending, setSending] = useState(null)
  const [inviteIssue, setInviteIssue] = useState('')
  const [editingAlias, setEditingAlias] = useState(false)
  const aliasButton = useRef(null)
  const owner = data.group.role === 'owner'
  const linkedMember = member => String(member.id) === String(user.id)
  const ownMember = data.members.find(linkedMember)
  const requestedMonth = new URLSearchParams(routeSearch).get('month') || ''
  const query = new URLSearchParams({ limit: '1' })
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth) && !requestedMonth.startsWith('0000-')) query.set('month', requestedMonth)
  const sharing = useGroupQuery(active ? '/dashboard' + path + '?' + query : null, revision, { keepData: true })
  const monthlySharing = new Map(sharing?.data?.members.map(member => [member.id, member.shared_count]))

  function closeAlias() {
    setEditingAlias(false)
    aliasButton.current?.focus()
  }

  async function resend(invitation) {
    if (sending !== null) return
    setSending(invitation.id)
    setInviteIssue('')
    try {
      const result = await request(path + '/invitations/' + invitation.id + '/resend', { method: 'POST' })
      notify(result.invitation.last_attempt_status === 'sent' && result.invitation.status === 'pending'
        ? '새 초대 메일을 보냈어요. 새 메일에 있는 링크를 사용해야 해요.' : deliveryNotice(result.invitation))
      changed()
    } catch (failure) {
      setInviteIssue(failure.message)
    } finally {
      setSending(null)
    }
  }

  return (
    <div className="group-manage">
      <section className="paper group-members" aria-labelledby="group-member-list">
        <div className="group-section-title">
          <h2 id="group-member-list">구성원</h2>
          <span className="row-caption">{counts.format(data.members.length)}명</span>
        </div>
        <p className="row-caption group-form-note">{sharing?.data ? `${monthLabel(sharing.data.month)} 공유 거래` : sharing?.error
          ? '이 기간의 공유 건수를 불러오지 못했어요.' : '이 기간의 공유 건수를 확인하는 중이에요…'}</p>
        <ul>
          {data.members.map(member => (
            <li key={member.id} className="group-member-row">
              <ProfileAvatar className="group-avatar" name={member.display_name} src={member.avatar_url} />
              <div className="group-member-copy">
                <strong>{member.display_name}{linkedMember(member) && <span className="group-self"> · 나</span>}</strong>
                {member.email && <span className="row-caption">{member.email}</span>}
                {monthlySharing.has(member.id) && <span className="row-caption">{monthlySharing.get(member.id)
                  ? `공유 거래 ${counts.format(monthlySharing.get(member.id))}건` : '이 기간 공유 없음'}</span>}
              </div>
              <span className="group-role">{roles[member.role]}</span>
              {linkedMember(member) && <button type="button" className="text-btn" ref={aliasButton}
                aria-expanded={editingAlias} onClick={() => editingAlias ? closeAlias() : setEditingAlias(true)}>내 그룹 별명</button>}
              {owner && !linkedMember(member) && (
                <button type="button" className="group-danger-link" aria-label={member.display_name + ' 내보내기'} onClick={() => ask({
                  title: '구성원을 내보낼까요?',
                  detail: member.display_name + ' 님이 그룹에서 나가고, 그동안 공유했던 거래도 장부에서 빠져요.',
                  label: '내보내기',
                  focusPanel: true,
                  run: async () => {
                    await request(path + '/members/' + member.id, { method: 'DELETE' })
                    changed(true)
                    notify('구성원을 내보냈어요.')
                  },
                })}>내보내기</button>
              )}
            </li>
          ))}
        </ul>
      </section>
      {editingAlias && <GroupLabelForm title="내 그룹 별명" field="별명" description="이 그룹 구성원에게만 보여요. 비워두면 프로필 이름을 사용해요."
        value={ownMember?.alias || ''} maxLength={32} onClose={closeAlias} onSave={async alias => {
          await request(path + '/members/me', { method: 'PATCH', body: { alias } })
          changed(true)
          notify(alias ? '그룹 별명을 저장했어요.' : '프로필 이름으로 돌아갔어요.')
        }} />}
      {owner && <InvitationForm path={path} changed={changed} notify={notify} />}
      {owner && data.invitations?.length > 0 && (
        <section className="paper group-members" aria-labelledby="group-pending-invitations">
          <div className="group-section-title"><h2 id="group-pending-invitations">초대 현황</h2>
            <button type="button" className="text-btn group-refresh" onClick={() => changed(true)} disabled={refreshing}>
              <RefreshCw size={15} aria-hidden="true" /> 새로고침
            </button>
          </div>
          <p className="row-caption group-form-note">재전송에 성공하면 이전 링크가 만료돼요. 가장 최근에 받은 메일의 링크를 사용해야 해요.</p>
          {refreshError && <p className="error-line" role="alert">{refreshError}</p>}
          {inviteIssue && <p className="error-line" role="alert">{inviteIssue}</p>}
          <ul>
            {data.invitations.map(invitation => {
              const canChange = ['pending', 'failed', 'expired'].includes(invitation.status)
              return <li key={invitation.id} className="group-member-row group-invite-row">
                <span className="group-avatar" aria-hidden="true"><Mail size={16} /></span>
                <div className="group-member-copy">
                  <strong>{invitation.email}</strong>
                  <span className="row-caption">{invitation.delivery_status === 'unavailable' && invitation.status === 'failed'
                    ? '메일 발송 설정 필요' : inviteStatus[invitation.status]}</span>
                  {retainedInviteLink(invitation) && <span className="row-caption">
                    최근 재전송 실패 · 이전 링크 사용 가능
                  </span>}
                  {invitation.sent_at && <span className="row-caption">
                    {invitation.delivery_status === 'sent' ? '마지막 발송' : '마지막 발송 시도'} {activityTime.format(invitation.sent_at * 1000)}
                  </span>}
                  <span className="row-caption">만료 {activityTime.format(invitation.expires_at * 1000)}</span>
                </div>
                {canChange && <div className="group-invite-controls">
                  <button type="button" className="text-btn" disabled={sending !== null || invitation.last_attempt_status === 'sending'}
                    aria-label={invitation.email + ' 초대 재전송'} onClick={() => resend(invitation)}>
                    {sending === invitation.id || invitation.last_attempt_status === 'sending' ? '보내는 중…' : '재전송'}
                  </button>
                  <button type="button" className="group-danger-link" aria-label={invitation.email + ' 초대 취소'} onClick={() => ask({
                    title: '초대를 취소할까요?',
                    detail: '이미 발송된 초대 링크도 바로 만료돼요.',
                    label: '초대 취소',
                    focusPanel: true,
                    run: async () => {
                      await request(path + '/invitations/' + invitation.id, { method: 'DELETE' })
                      changed()
                      notify('초대를 취소했어요.')
                    },
                  })}>취소</button>
                </div>}
              </li>
            })}
          </ul>
        </section>
      )}
      <section className="paper group-leave">
        <div>
          <h2>그룹 나가기</h2>
          <p className="row-caption">그룹에서 나가면 내가 공유한 거래도 함께 빠져요.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={leave}><LogOut size={17} aria-hidden="true" /> 그룹 나가기</button>
      </section>
    </div>
  )
}

function useGroupMetadata(path) {
  const [state, setState] = useState({ data: null, error: null, refreshing: false, refreshError: '', revision: 0 })
  const pending = useRef(null)

  const refresh = useCallback(() => {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setState(current => ({ ...current, refreshing: true, refreshError: '' }))
    request(path + '?include_transactions=false', { signal: controller.signal }).then(
      data => {
        if (!controller.signal.aborted) setState(current => ({
          data, error: null, refreshing: false, refreshError: '', revision: current.revision + 1,
        }))
      },
      error => {
        if (controller.signal.aborted) return
        setState(current => current.data && ![401, 403, 404].includes(error.status)
          ? { ...current, refreshing: false, refreshError: error.message }
          : { ...current, data: null, error, refreshing: false, refreshError: '' })
      },
    )
  }, [path])

  useEffect(() => {
    refresh()
    function whenVisible() { if (!document.hidden) refresh() }
    window.addEventListener('focus', whenVisible)
    document.addEventListener('visibilitychange', whenVisible)
    const timer = window.setInterval(whenVisible, 10_000)
    return () => {
      pending.current?.abort()
      window.removeEventListener('focus', whenVisible)
      document.removeEventListener('visibilitychange', whenVisible)
      window.clearInterval(timer)
    }
  }, [refresh])

  function updateData(patch) {
    setState(current => current.data ? { ...current, data: { ...current.data, ...patch } } : current)
  }

  return { ...state, refresh, updateData }
}

const activityLabels = {
  member_joined: '새 구성원이 참여했어요', member_left: '구성원 한 명이 그룹을 나갔어요',
  invite_sent: '구성원 초대 메일을 보냈어요', sharing_saved: '내 공유 범위를 저장했어요', sharing_stopped: '내 거래 공유를 중지했어요',
}

function ActivityPanel({ path, revision, active }) {
  const [before, setBefore] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const result = useGroupQuery(active ? `${path}/activity${before ? '?before=' + before : ''}` : null,
    `${before ? 0 : revision}.${attempt}`, { keepData: true })

  return <section className="paper group-members group-activity" aria-labelledby="group-activity-heading">
    <div className="group-section-title">
      <h2 id="group-activity-heading">그룹 활동</h2>
      <button type="button" className="text-btn group-refresh" onClick={() => { setBefore(null); setAttempt(value => value + 1) }}>
        <RefreshCw size={15} aria-hidden="true" /> 새로고침
      </button>
    </div>
    <p className="row-caption group-form-note">구성원 참여·탈퇴와 내 공유 변경을 볼 수 있어요. 내 공유 변경 내역은 나에게만 보여요.</p>
    {!result && <p className="row-caption" role="status">활동을 확인하는 중이에요…</p>}
    {result?.error && <p className="error-line" role="alert">{result.error.message}</p>}
    {result?.data && (result.data.events.length ? <ul>
      {result.data.events.map(event => <li className="group-member-row" key={event.id}>
        <div className="group-member-copy">
          <strong>{activityLabels[event.kind]}</strong>
          {event.after_count !== null && <span className="row-caption">
            공개 거래 {counts.format(event.before_count)}건에서 {counts.format(event.after_count)}건으로 변경
          </span>}
        </div>
        <time className="row-caption" dateTime={new Date(event.created_at * 1000).toISOString()}>{activityTime.format(event.created_at * 1000)}</time>
      </li>)}
    </ul> : <p className="row-caption group-form-note">표시할 그룹 활동이 없어요.</p>)}
    <div className="group-button-row">
      {before && <button type="button" className="text-btn" onClick={() => setBefore(null)}>최근 활동</button>}
      {result?.data?.before && <button type="button" className="text-btn" onClick={() => setBefore(result.data.before)}>이전 활동</button>}
    </div>
  </section>
}

function GroupRoom({ groupId, user, navigate, notify, back, routeSearch = '', transactionId, onGroupChanged }) {
  const path = '/groups/' + groupId
  const { data, error, refresh, updateData, refreshing, refreshError, revision } = useGroupMetadata(path)
  const [dashboardRevision, setDashboardRevision] = useState(0)
  const routeParams = new URLSearchParams(routeSearch)
  const panel = routeParams.get('panel')
  const tab = !transactionId && ['members', 'activity'].includes(panel) ? panel : 'ledger'
  const scopeOpen = tab === 'ledger' && !transactionId && routeParams.get('share') === 'scope'
  const firstScopeSetup = scopeOpen && Boolean(data) && !data?.filter
  const reviewContext = JSON.stringify([data?.filter, data?.members.map(member => [member.id, member.role])])
  const [reading, setReading] = useState(false)
  const [editing, setEditing] = useState(null)
  const [openedModes, setOpenedModes] = useState([])
  const [renaming, setRenaming] = useState(false)
  const [privateId, setPrivateId] = useState(null)
  const [action, setAction] = useState(null)
  const [seenError, setSeenError] = useState('')
  const [markingSeen, setMarkingSeen] = useState(false)
  const shareButton = useRef(null)
  const privateOpener = useRef(null)
  const renameButton = useRef(null)
  const manageHeading = useRef(null)
  const activityTab = useRef(null)

  useEffect(() => {
    if (!firstScopeSetup) return
    setOpenedModes(current => current.includes('replace') ? current : [...current, 'replace'])
    setEditing('replace')
  }, [firstScopeSetup])

  function changed(reloadLedger = false) {
    if (reloadLedger) setDashboardRevision(revision => revision + 1)
    refresh()
  }

  function showView(view) {
    if (view === tab) return
    const params = new URLSearchParams(routeSearch)
    params.delete('share')
    if (view !== 'ledger') params.set('panel', view)
    else params.delete('panel')
    navigate(routeTarget(path, params), { scroll: false })
    changed(true)
  }

  function showScope(open) {
    const live = currentRoute()
    if (live.path !== path) return
    const params = new URLSearchParams(live.search)
    if (['members', 'activity'].includes(params.get('panel'))) return
    if ((params.get('share') === 'scope') === open) return
    if (open) params.set('share', 'scope')
    else params.delete('share')
    navigate(routeTarget(path, params), { replace: true, scroll: false })
    if (!open) shareButton.current?.focus()
  }

  function openShare(mode) {
    setReading(false)
    setEditing(current => current === mode ? null : mode)
    setOpenedModes(current => current.includes(mode) ? current : [...current, mode])
  }

  function resetWorkspaces() {
    setReading(false)
    setEditing(null)
    setOpenedModes([])
  }

  function openPrivateTransaction(id, opener) {
    privateOpener.current = opener
    setPrivateId(id)
  }

  function closePrivateTransaction() {
    setPrivateId(null)
    requestAnimationFrame(() => privateOpener.current?.focus())
  }

  function closeRename() {
    setRenaming(false)
    renameButton.current?.focus()
  }

  async function markMembershipSeen() {
    if (markingSeen || !data?.new_member_event_id) return
    setMarkingSeen(true)
    setSeenError('')
    try {
      const result = await request(path + '/activity/seen', { method: 'POST', body: { event_id: data.new_member_event_id } })
      updateData(result)
      activityTab.current?.focus()
      refresh()
    } catch (failure) {
      setSeenError(failure.message)
    } finally {
      setMarkingSeen(false)
    }
  }

  function leave() {
    let detail = '이 그룹 장부를 볼 수 없고, 내가 공유한 거래도 빠져요.'
    if (data.group.role === 'owner') {
      detail = data.members.length > 1
        ? '내가 공유한 거래가 빠지고, 가장 먼저 가입한 구성원이 그룹장이 돼요.'
        : '마지막 구성원이 나가면 그룹과 남은 초대가 삭제돼요.'
    }
    setAction({
      title: '그룹에서 나갈까요?',
      detail,
      label: '그룹 나가기',
      run: async () => {
        await request(path + '/leave', { method: 'POST' })
        notify('그룹에서 나왔어요.')
        navigate('/groups')
      },
    })
  }

  function stopSharing() {
    setAction({
      title: '거래 공유를 중지할까요?',
      detail: '지금 공유 중인 내 거래가 이 그룹 장부에서 바로 빠져요.',
      label: '공유 중지',
      focusPanel: true,
      run: async () => {
        await request(path + '/filter', { method: 'DELETE' })
        updateData({ filter: null, filter_summary: null, filter_category_based: false })
        resetWorkspaces()
        showScope(false)
        changed(true)
        notify('거래 공유를 중지했어요.')
      },
    })
  }

  return (
    <div className="groups-screen group-room">
      <GroupBack navigate={navigate} back={back} />
      {!data && !error && <p className="paper group-loading" role="status">그룹 장부를 불러오는 중이에요…</p>}
      {error && <QuietGroupState title="그룹을 열 수 없어요" detail={error.message}
        action={<button type="button" className="btn btn-secondary" onClick={refresh}>다시 시도</button>} />}
      {data && (
        <>
          <header className="groups-page-header group-room-header">
            <div>
              <h1 className="screen-heading">{data.group.name}</h1>
              <p className="screen-description">{counts.format(data.members.length)}명 · {roles[data.group.role]}</p>
            </div>
            {tab === 'ledger' && !transactionId && <button type="button" className="group-scope-trigger" ref={shareButton}
              aria-expanded={scopeOpen} aria-controls="group-consent" onClick={() => showScope(!scopeOpen)}>
              <LockKeyhole size={15} aria-hidden="true" />
              <span>{data.filter ? '내 거래 공유 중' : '내 거래 공유 안 함'}</span><ChevronRight size={15} aria-hidden="true" />
            </button>}
            {tab === 'members' && data.group.role === 'owner' && <button type="button" className="text-btn" ref={renameButton}
              aria-expanded={renaming} onClick={() => renaming ? closeRename() : setRenaming(true)}>그룹 정보 편집</button>}
          </header>
          {tab === 'members' && renaming && data.group.role === 'owner' && <GroupLabelForm title="그룹 정보 편집" field="그룹 이름" maxLength={100}
            value={data.group.name} onClose={closeRename} onSave={async name => {
              const result = await request(path, { method: 'PATCH', body: { name } })
              updateData({ group: result.group })
              changed()
              onGroupChanged?.()
              notify('그룹 이름을 바꿨어요.')
            }} />}
          {data.new_member_count > 0 && <aside className="group-join-notice" aria-label="새 구성원 알림">
            <Users size={17} aria-hidden="true" />
            <p role="status">새 구성원 {counts.format(data.new_member_count)}명이 참여해, 이미 공유된 과거 거래와 앞으로 공유되는 거래를 볼 수 있어요.</p>
            <button type="button" className="text-btn" onClick={markMembershipSeen} disabled={markingSeen}>확인</button>
            {seenError && <p className="error-line" role="alert">{seenError}</p>}
          </aside>}
          <nav className="group-view-switch" aria-label="그룹 화면">
            <button type="button" aria-pressed={tab === 'ledger'} aria-controls="group-shared-ledger" onClick={() => showView('ledger')}>공유 장부</button>
            <button type="button" aria-pressed={tab === 'members'} aria-controls="group-manage-view" onClick={() => showView('members')}>구성원 관리</button>
            <button type="button" ref={activityTab} aria-pressed={tab === 'activity'} aria-controls="group-activity-view" onClick={() => showView('activity')}>활동</button>
          </nav>
          <section id="group-consent" className="paper group-consent" aria-labelledby="group-consent-title" hidden={!scopeOpen}>
            <div className="group-consent-copy">
              <h2 id="group-consent-title">내 공유 범위</h2>
              <p className="row-caption">{data.filter_summary || '이 그룹에 공유 중인 거래가 없어요.'}</p>
              {data.filter_category_based && <p className="row-caption">{categoryScopeNote}</p>}
            </div>
            {firstScopeSetup && openedModes.includes('edit') && <p className="row-caption" role="status">
              공유가 중지됐어요. 새 범위를 작성하고 검토할 수 있어요.
            </p>}
            {data.filter && <div className="group-button-row group-scope-actions">
              <button type="button" className="btn btn-secondary" aria-expanded={reading} onClick={() => {
                setReading(value => !value)
                setEditing(null)
              }}>{reading ? '현재 거래 목록 닫기' : '현재 공유 중인 거래 보기'}</button>
              <button type="button" className="text-btn" aria-expanded={editing === 'edit'}
                onClick={() => openShare('edit')}>현재 범위 수정</button>
              <button type="button" className="text-btn" aria-expanded={editing === 'replace'}
                onClick={() => openShare('replace')}>새 범위로 교체</button>
              <button type="button" className="group-danger-link" onClick={stopSharing}>공유 중지</button>
            </div>}
            {scopeOpen && reading && data.filter && <CurrentSharing key={JSON.stringify(data.filter)}
              path={path + '/filter'} revision={revision} onTransaction={openPrivateTransaction} />}
            {openedModes.map(mode => <ShareWorkspace key={mode} mode={mode} active={scopeOpen && editing === mode}
              groupName={data.group.name} memberCount={data.members.length} reviewContext={reviewContext}
              hasActiveScope={Boolean(data.filter)} path={path + '/filter'} onTransaction={openPrivateTransaction}
              onClose={() => {
                setEditing(null)
                if (data.filter) shareButton.current?.focus()
                else showScope(false)
              }} onSaved={result => {
                updateData({ filter: result.filter, filter_summary: result.summary, filter_category_based: result.category_based })
                resetWorkspaces()
                showScope(false)
                changed(true)
                notify('이 범위의 거래를 공유했어요.')
              }} />)}
          </section>
          <section id="group-shared-ledger" aria-label="공유 장부" hidden={tab !== 'ledger'}>
            <Dashboard groupId={groupId} revision={dashboardRevision} notify={notify} user={user} navigate={navigate} back={back} routeSearch={routeSearch} transactionId={transactionId} />
          </section>
          <section id="group-manage-view" ref={manageHeading} tabIndex={-1} aria-label="구성원 관리" hidden={tab !== 'members'}>
            <MembersPanel data={data} user={user} path={path} changed={changed} notify={notify} ask={setAction} leave={leave}
              active={tab === 'members'} routeSearch={routeSearch} revision={revision} refreshing={refreshing} refreshError={refreshError} />
          </section>
          <section id="group-activity-view" aria-label="그룹 활동" hidden={tab !== 'activity'}>
            <ActivityPanel path={path} revision={revision} active={tab === 'activity'} />
          </section>
        </>
      )}
      {action && <ConfirmGroupAction action={action} onClose={() => setAction(null)}
        fallbackFocus={() => (tab === 'members' ? manageHeading : shareButton).current?.focus()} />}
      {privateId && <PrivateTransaction id={privateId} onClose={closePrivateTransaction} />}
    </div>
  )
}

export function GroupSpace(props) {
  return <GroupRoom key={props.groupId} {...props} />
}

export function Invitation({ token, user, navigate, notify, onSwitchAccount }) {
  const validToken = /^[A-Za-z0-9_-]{43}$/.test(token)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const body = useMemo(() => ({ token }), [token])
  const preview = useGroupQuery(validToken && user ? '/groups/invitations/preview' : null, attempt, { method: 'POST', body })
  const issue = error || preview?.error
  const details = preview?.data

  async function respond(response) {
    if (busy || !details) return
    setBusy(response)
    setError(null)
    try {
      const result = await request('/groups/invitations/' + response, { method: 'POST', body: { token } })
      if (response === 'redeem') {
        notify('그룹에 참여했어요.')
        navigate('/groups/' + result.group.id, { replace: true })
      } else {
        notify('초대를 거절했어요.')
        navigate('/groups', { replace: true })
      }
    } catch (failure) {
      setError(failure)
    } finally {
      setBusy('')
    }
  }

  async function switchAccount() {
    if (busy || !onSwitchAccount) return
    setBusy('switch')
    try {
      await onSwitchAccount()
    } finally {
      setBusy('')
    }
  }

  function retry() {
    setError(null)
    setAttempt(value => value + 1)
  }

  return (
    <div className="groups-screen">
      <GroupBack navigate={navigate} />
      <section className="paper group-invitation" aria-labelledby="group-invite-title">
        <span className="group-emblem"><ArrowDownLeft size={24} aria-hidden="true" /></span>
        <h1 id="group-invite-title" className="screen-heading">그룹 초대</h1>
        {!validToken || !user ? <p className="screen-description">{validToken ? '초대받은 이메일로 로그인해 주세요.' : '초대 링크를 다시 확인해 주세요.'}</p>
          : issue ? <>
            <p className="error-line" role="alert">{issue.message}</p>
            <div className="group-button-row">
              {issue.code === 'wrong_account' && onSwitchAccount && <button type="button" className="btn btn-primary"
                disabled={Boolean(busy)} onClick={switchAccount}>{busy === 'switch' ? '전환 중…' : '다른 계정으로 계속'}</button>}
              {issue.status === 404 && issue.code !== 'wrong_account' && <button type="button" className="btn btn-secondary"
                onClick={() => navigate('/groups', { replace: true })}>그룹 목록</button>}
              {issue.status !== 404 && <button type="button" className="btn btn-secondary" onClick={retry}>다시 시도</button>}
            </div>
          </> : !details ? <p className="screen-description" role="status">초대를 확인하는 중이에요…</p>
          : <>
            <dl className="group-invite-target">
              <div><dt>참여할 그룹</dt><dd>{details.group.name}</dd></div>
              <div><dt>초대한 사람</dt><dd>{details.inviter_name || '그룹장'}</dd></div>
              <div><dt>참여할 계정</dt><dd>{details.email}</dd></div>
            </dl>
            <p className="screen-description">{invitationHistoryNote}</p>
            <div className="group-button-row">
              <button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => respond('decline')}>
                {busy === 'decline' ? '처리 중…' : '거절'}
              </button>
              <button type="button" className="btn btn-primary" disabled={Boolean(busy)} onClick={() => respond('redeem')}>
                {busy === 'redeem' ? '참여 중…' : '초대 수락'} <ArrowRight size={17} aria-hidden="true" />
              </button>
            </div>
          </>}
      </section>
    </div>
  )
}
