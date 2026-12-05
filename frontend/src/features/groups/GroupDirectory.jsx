import { useEffect, useRef, useState } from "react"
import { ChevronRight, Plus, Users } from "lucide-react"
import { formatNumber, request } from "../../core/client.js"
import { useApiQuery } from "../../core/session.js"
import { Button } from "../../ui/Button.jsx"
import { EmptyState, ErrorState, ScreenSkeleton } from "../../ui/Feedback.jsx"
import { GROUP_ROLES, useDocumentVisible } from "./groups-state.js"

const INPUT_CLASS =
  "h-10 w-full rounded-[var(--radius-control)] border border-border-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-tertiary transition-[border-color,background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] focus:border-accent focus:outline-none read-only:bg-subtle read-only:text-ink-secondary disabled:bg-subtle disabled:text-ink-tertiary"

/**
 * Group directory screen listing joined groups and offering an inline group-creation panel.
 */
export function GroupDirectory({ navigate, notify, onGroupChanged }) {
  const docVisible = useDocumentVisible()
  const [revision, setRevision] = useState(0)
  const result = useApiQuery("/groups", revision, {
    enabled: docVisible,
    keepData: true,
  })
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const entryRef = useRef(null)
  const nameRef = useRef(null)
  const mountedRef = useRef(true)
  const controllerRef = useRef(null)
  const requestGenRef = useRef(0)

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
    if (adding) nameRef.current?.focus()
  }, [adding])

  function closeCreate() {
    requestGenRef.current += 1
    controllerRef.current?.abort()
    controllerRef.current = null
    setBusy(false)
    setAdding(false)
    setError("")
    entryRef.current?.focus()
  }

  async function create(event) {
    event.preventDefault()
    if (busy) return
    const value = String(new FormData(event.currentTarget).get("name") ?? "").trim()
    if (!value) {
      setError("그룹 이름을 입력해 주세요.")
      nameRef.current?.focus()
      return
    }
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const gen = (requestGenRef.current += 1)
    setError("")
    setBusy(true)
    try {
      const { group } = await request("/groups", {
        method: "POST",
        body: { name: value },
        signal: controller.signal,
      })
      if (controller.signal.aborted || !mountedRef.current || requestGenRef.current !== gen) return
      onGroupChanged?.()
      notify("그룹을 만들었어요.")
      navigate(`/groups/${group.id}`)
    } catch (failure) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        requestGenRef.current !== gen ||
        failure?.name === "AbortError"
      ) {
        return
      }
      setError(failure.message)
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
      }
      if (mountedRef.current && requestGenRef.current === gen) {
        setBusy(false)
      }
    }
  }

  const groups = result.data?.groups ?? []

  return (
    <div className="grid min-w-0 gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[24px] leading-tight font-bold tracking-[-0.03em] text-ink break-words">
            공유 그룹
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
            가족이나 모임과 선택한 카드 거래를 한 장부에서 확인하세요.
          </p>
        </div>

        <Button
          ref={entryRef}
          type="button"
          variant="primary"
          aria-expanded={adding}
          aria-controls={adding ? "new-group" : undefined}
          onClick={() => (adding ? closeCreate() : setAdding(true))}
        >
          <Plus size={16} strokeWidth={1.85} aria-hidden="true" />
          <span>그룹 만들기</span>
        </Button>
      </header>

      {adding && (
        <section
          id="new-group"
          aria-labelledby="new-group-heading"
          className="rounded-[var(--radius-panel)] border border-border bg-surface p-5"
        >
          <h2 id="new-group-heading" className="text-base font-semibold tracking-[-0.02em] text-ink">
            새 그룹
          </h2>
          <form onSubmit={create} aria-busy={busy} className="mt-3.5 grid gap-3">
            <div className="flex flex-wrap items-end gap-2.5">
              <div className="grid min-w-[200px] flex-1 gap-1.5">
                <label htmlFor="new-group-name" className="text-[13px] font-medium text-ink-secondary">
                  그룹 이름
                </label>
                <input
                  ref={nameRef}
                  id="new-group-name"
                  name="name"
                  placeholder="가족 장부"
                  maxLength={100}
                  required
                  readOnly={busy}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="secondary" onClick={closeCreate} disabled={busy}>
                  취소
                </Button>
                <Button type="submit" variant="primary" disabled={busy}>
                  {busy ? "만드는 중…" : "만들기"}
                </Button>
              </div>
            </div>
            {error && (
              <p className="text-[13px] font-medium text-negative break-words" role="alert">
                {error}
              </p>
            )}
          </form>
        </section>
      )}

      {!result.data && result.loading && (
        <ScreenSkeleton title="그룹을 불러오는 중이에요…" variant="list" />
      )}

      {!result.data && !result.loading && result.error && (
        <ErrorState message={result.error} retry={() => setRevision((value) => value + 1)} />
      )}

      {result.data && groups.length === 0 && (
        <EmptyState
          icon={Users}
          title="아직 참여한 그룹이 없어요"
          description="그룹을 만들어 구성원을 초대하거나, 받은 초대 링크로 참여할 수 있어요."
        />
      )}

      {groups.length > 0 && (
        <ul
          aria-label="참여한 그룹"
          className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))] gap-3.5 p-0"
        >
          {groups.map((group) => (
            <li key={group.id}>
              <a
                href={`#/groups/${group.id}`}
                onClick={(event) => {
                  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                  event.preventDefault()
                  navigate(`/groups/${group.id}`)
                }}
                className="group flex h-full min-h-[88px] items-center gap-3.5 rounded-[var(--radius-panel)] border border-border bg-surface px-4 py-4 text-ink transition-[background-color,border-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-border-strong hover:bg-hover"
              >
                <span
                  aria-hidden="true"
                  className="inline-grid h-10 w-10 shrink-0 place-items-center rounded-[var(--radius-control)] border border-border bg-subtle text-accent"
                >
                  <Users size={19} strokeWidth={1.8} />
                </span>
                <span className="min-w-0 flex-1">
                  <strong className="block truncate text-[15px] font-semibold tracking-[-0.015em] text-ink">
                    {group.name}
                  </strong>
                  <span className="mt-0.5 block tabular-nums text-[13px] text-ink-tertiary">
                    {formatNumber(group.member_count)}명 · {GROUP_ROLES[group.role] || group.role}
                  </span>
                </span>
                <ChevronRight
                  size={18}
                  strokeWidth={1.85}
                  aria-hidden="true"
                  className="ml-auto shrink-0 text-ink-tertiary transition-[color,transform] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-0.5 group-hover:text-accent"
                />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
