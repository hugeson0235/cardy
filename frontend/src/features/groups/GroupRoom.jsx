import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { ArrowLeft, ChevronRight, LockKeyhole, Users } from "lucide-react"
import { formatNumber, request } from "../../core/client.js"
import { currentRoute, routeTarget } from "../../core/navigation.js"
import { useApiQuery } from "../../core/session.js"
import { Button } from "../../ui/Button.jsx"
import { Drawer } from "../../ui/Dialogs.jsx"
import { ErrorState, ScreenSkeleton } from "../../ui/Feedback.jsx"
import { SegmentedControl } from "../../ui/SegmentedControl.jsx"
import { cn } from "../../ui/cn.js"
import Dashboard, { TransactionInspector } from "../ledger/index.jsx"
import { ActivityPanel } from "./ActivityPanel.jsx"
import { ConfirmDialog } from "./ConfirmDialog.jsx"
import { GroupLabelForm, MembersPanel } from "./MembersPanel.jsx"
import { SharingWorkbench } from "./SharingWorkbench.jsx"
import {
  GROUP_ROLES,
  applyScopeFocusStep,
  canRenderGroupOverlays,
  groupRoomScopeKey,
  leaveGroupDetail,
  useDocumentVisible,
  useGroupMetadata,
} from "./groups-state.js"

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect

const GROUP_TABS = [
  { id: "ledger", label: "공유 장부" },
  { id: "members", label: "구성원 관리" },
  { id: "activity", label: "활동" },
]

function PrivateTransactionDrawer({ id, active, docVisible, onClose, onCloseAutoFocus }) {
  const [attempt, setAttempt] = useState(0)
  const txPath = id ? `/dashboard/personal/transactions/${id}` : ""
  const result = useApiQuery(txPath, attempt, {
    enabled: Boolean(id && active && docVisible),
    keepData: false,
  })
  const categories = useApiQuery("/categories", attempt, {
    enabled: Boolean(id && active && docVisible),
    keepData: false,
  })

  const taxonomy = useMemo(() => {
    const list = categories.data?.categories ?? []
    return {
      list,
      major: Object.fromEntries(list.map((major) => [major.id, major.name])),
      minor: Object.fromEntries(
        list.flatMap((major) => major.children.map((minor) => [minor.id, minor.name])),
      ),
    }
  }, [categories.data])

  const row = result.key === txPath ? result.data?.transaction : null
  if (row && categories.data?.categories) {
    return (
      <TransactionInspector
        key={id}
        row={row}
        taxonomy={taxonomy}
        editable={false}
        onClose={onClose}
        onCloseAutoFocus={onCloseAutoFocus}
      />
    )
  }

  const issue = result.error || categories.error
  return (
    <Drawer
      open={active}
      onOpenChange={(open) => {
        if (!open) onClose?.()
      }}
      onCloseAutoFocus={onCloseAutoFocus}
      title="내 거래 상세"
    >
      {issue ? (
        <ErrorState message={issue} retry={() => setAttempt((value) => value + 1)} />
      ) : (
        <ScreenSkeleton title="거래를 불러오는 중이에요…" variant="list" />
      )}
    </Drawer>
  )
}

/**
 * Inner group workspace keyed by group and account so group or account switches reset all state synchronously.
 */
function GroupRoomBody({
  groupId,
  user,
  navigate,
  notify,
  back,
  routeSearch = "",
  transactionId,
  onGroupChanged,
}) {
  const path = `/groups/${groupId}`
  const userId = user?.id
  const docVisible = useDocumentVisible()
  const { data, error, refresh, updateData, refreshing, refreshError, revision } = useGroupMetadata(
    path,
    { visible: docVisible, userId },
  )

  const [dashboardRevision, setDashboardRevision] = useState(0)
  const [ledgerResetKey, setLedgerResetKey] = useState(0)
  const routeParams = new URLSearchParams(routeSearch)
  const panel = routeParams.get("panel")
  const tab = !transactionId && ["members", "activity"].includes(panel) ? panel : "ledger"
  const scopeOpen = tab === "ledger" && !transactionId && routeParams.get("share") === "scope"
  const firstScopeSetup = scopeOpen && Boolean(data) && !data?.filter
  const reviewContext = useMemo(
    () =>
      JSON.stringify([
        data?.filter ?? null,
        (data?.members ?? []).map((member) => [member.id, member.role]),
      ]),
    [data?.filter, data?.members],
  )
  const metaScopeSignature = data ? reviewContext : null

  const [reading, setReading] = useState(false)
  const [editing, setEditing] = useState(null)
  const [openedModes, setOpenedModes] = useState([])
  const [workbenchResetEpoch, setWorkbenchResetEpoch] = useState(0)
  const [confirmingShare, setConfirmingShare] = useState(false)
  const [pendingScopeFocus, setPendingScopeFocus] = useState(null)
  const [renaming, setRenaming] = useState(false)
  const [privateId, setPrivateId] = useState(null)
  const [action, setAction] = useState(null)
  const [seenError, setSeenError] = useState("")
  const [markingSeen, setMarkingSeen] = useState(false)

  const roomHeadingRef = useRef(null)
  const shareButtonRef = useRef(null)
  const workbenchRef = useRef(null)
  const privateOpenerRef = useRef(null)
  const prevPrivateIdRef = useRef(null)
  const renameButtonRef = useRef(null)
  const manageHeadingRef = useRef(null)
  const tabsNavRef = useRef(null)
  const prevTabRef = useRef(tab)
  const prevMetaScopeRef = useRef(null)
  const mountedRef = useRef(true)
  const roomGenRef = useRef(0)
  const seenControllerRef = useRef(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      roomGenRef.current += 1
      seenControllerRef.current?.abort()
      seenControllerRef.current = null
    }
  }, [])

  useEffect(() => {
    roomGenRef.current += 1
    seenControllerRef.current?.abort()
    seenControllerRef.current = null
    setPrivateId(null)
    privateOpenerRef.current = null
    setAction(null)
    setSeenError("")
    setMarkingSeen(false)
  }, [groupId, userId])

  useEffect(() => {
    if (!firstScopeSetup) return
    setOpenedModes((current) => (current.includes("replace") ? current : [...current, "replace"]))
    setEditing("replace")
  }, [firstScopeSetup])

  useEffect(() => {
    if (!metaScopeSignature) {
      prevMetaScopeRef.current = null
      return
    }
    if (prevMetaScopeRef.current !== null && prevMetaScopeRef.current !== metaScopeSignature) {
      setLedgerResetKey((value) => value + 1)
    }
    prevMetaScopeRef.current = metaScopeSignature
  }, [metaScopeSignature])

  useEffect(() => {
    if (prevTabRef.current === tab) return
    prevTabRef.current = tab
    setAction(null)
    if (tab !== "members") {
      setRenaming(false)
    }
    if (tab === "ledger") {
      setDashboardRevision((value) => value + 1)
    }
    refresh()
  }, [tab, refresh])

  useEffect(() => {
    privateOpenerRef.current = null
    setPrivateId(null)
  }, [tab, scopeOpen, routeSearch, transactionId])

  useEffect(() => {
    const prevId = prevPrivateIdRef.current
    prevPrivateIdRef.current = privateId
    if (!prevId || privateId || tab !== "ledger" || !scopeOpen) return undefined
    const frame = requestAnimationFrame(() => {
      const target = privateOpenerRef.current
      privateOpenerRef.current = null
      if (target && target.isConnected && typeof target.focus === "function") {
        target.focus()
      } else if (shareButtonRef.current?.isConnected) {
        shareButtonRef.current.focus()
      } else if (roomHeadingRef.current?.isConnected) {
        roomHeadingRef.current.focus()
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [privateId, tab, scopeOpen])

  useIsomorphicLayoutEffect(() => {
    applyScopeFocusStep({
      pendingScopeFocus,
      setPendingScopeFocus,
      scopeOpen,
      shareConfirming: confirmingShare,
      tab,
      transactionId,
      toggleElement: shareButtonRef.current,
      workbenchElement: workbenchRef.current,
    })
  }, [pendingScopeFocus, scopeOpen, confirmingShare, tab, transactionId, data])

  const changed = useCallback(
    (reloadLedger = false) => {
      if (reloadLedger) setDashboardRevision((value) => value + 1)
      refresh()
    },
    [refresh],
  )

  function showView(view) {
    if (confirmingShare || view === tab) return
    if (view !== "ledger") {
      privateOpenerRef.current = null
      setPrivateId(null)
      setPendingScopeFocus(null)
    }
    const params = new URLSearchParams(routeSearch)
    params.delete("share")
    if (view !== "ledger") params.set("panel", view)
    else params.delete("panel")
    navigate(routeTarget(path, params), { scroll: false })
  }

  function showScope(open, { force = false } = {}) {
    if (confirmingShare && !force) return
    if (force) setConfirmingShare(false)
    const live = currentRoute()
    if (live.path !== path) return
    const params = new URLSearchParams(live.search)
    if (["members", "activity"].includes(params.get("panel"))) return
    if ((params.get("share") === "scope") === open) {
      if (open) setPendingScopeFocus(null)
      return
    }
    if (open) {
      params.set("share", "scope")
      setPendingScopeFocus(null)
    } else {
      params.delete("share")
      privateOpenerRef.current = null
      setPrivateId(null)
      setPendingScopeFocus({ enteredClosed: false })
    }
    navigate(routeTarget(path, params), { replace: true, scroll: false })
  }

  function openShare(mode) {
    if (confirmingShare || action) return
    setReading(false)
    setEditing((current) => (current === mode ? null : mode))
    setOpenedModes((current) => (current.includes(mode) ? current : [...current, mode]))
  }

  function resetWorkspaces() {
    setReading(false)
    setEditing(null)
    setOpenedModes([])
    setWorkbenchResetEpoch((value) => value + 1)
  }

  function openPrivateTransaction(id, opener) {
    privateOpenerRef.current = opener ?? null
    setPrivateId(id)
  }

  function closePrivateTransaction() {
    setPrivateId(null)
  }

  function closeRename() {
    setRenaming(false)
    renameButtonRef.current?.focus()
  }

  async function markMembershipSeen() {
    if (markingSeen || !data?.new_member_event_id) return
    seenControllerRef.current?.abort()
    const controller = new AbortController()
    seenControllerRef.current = controller
    const gen = roomGenRef.current
    setMarkingSeen(true)
    setSeenError("")
    try {
      const result = await request(`${path}/activity/seen`, {
        method: "POST",
        body: { event_id: data.new_member_event_id },
        signal: controller.signal,
      })
      if (controller.signal.aborted || !mountedRef.current || roomGenRef.current !== gen) return
      updateData(result)
      const buttons = Array.from(tabsNavRef.current?.querySelectorAll("button") ?? [])
      const activityBtn = buttons.find((btn) => btn.textContent?.includes("활동"))
      activityBtn?.focus()
      refresh()
    } catch (failure) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        roomGenRef.current !== gen ||
        failure?.name === "AbortError"
      ) {
        return
      }
      setSeenError(failure.message)
    } finally {
      if (seenControllerRef.current === controller) {
        seenControllerRef.current = null
      }
      if (mountedRef.current && roomGenRef.current === gen) {
        setMarkingSeen(false)
      }
    }
  }

  function leave() {
    if (!data || confirmingShare) return
    setAction({
      title: "그룹에서 나갈까요?",
      detail: leaveGroupDetail(data.group, data.members.length),
      label: "그룹 나가기",
      run: async (signal) => {
        await request(`${path}/leave`, { method: "POST", signal })
        if (signal?.aborted) return
        onGroupChanged?.()
        notify("그룹에서 나왔어요.")
        navigate("/groups")
      },
    })
  }

  function stopSharing() {
    if (confirmingShare) return
    setAction({
      title: "거래 공유를 중지할까요?",
      detail: "지금 공유 중인 내 거래가 이 그룹 장부에서 바로 빠져요.",
      label: "공유 중지",
      focusPanel: true,
      run: async (signal) => {
        await request(`${path}/filter`, { method: "DELETE", signal })
        if (signal?.aborted) return
        setLedgerResetKey((value) => value + 1)
        updateData({ filter: null, filter_summary: null, filter_category_based: false })
        resetWorkspaces()
        showScope(false, { force: true })
        changed(true)
        notify("거래 공유를 중지했어요.")
      },
    })
  }

  const handlePrivateCloseAutoFocus = useCallback((event) => {
    event.preventDefault()
  }, [])

  const overlaysAllowed = canRenderGroupOverlays(data)

  return (
    <div className="grid min-w-0 gap-4">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => (back ? back("/groups") : navigate("/groups"))}
        className="-ml-2 justify-self-start text-ink-secondary"
      >
        <ArrowLeft size={16} strokeWidth={1.85} aria-hidden="true" />
        <span>뒤로</span>
      </Button>

      {!data && !error && (
        <ScreenSkeleton title="그룹 장부를 불러오는 중이에요…" />
      )}

      {error && (
        <ErrorState message={error.message} retry={refresh} />
      )}

      {data && (
        <>
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1
                ref={roomHeadingRef}
                tabIndex={-1}
                className="text-[24px] leading-tight font-bold tracking-[-0.03em] text-ink break-words outline-none"
              >
                {data.group.name}
              </h1>
              <p className="mt-1 tabular-nums text-[13px] text-ink-secondary">
                {formatNumber(data.members.length)}명 · {GROUP_ROLES[data.group.role] || data.group.role}
              </p>
            </div>

            {tab === "ledger" && !transactionId && (
              <button
                ref={shareButtonRef}
                type="button"
                disabled={confirmingShare}
                aria-expanded={scopeOpen}
                aria-controls="group-consent"
                onClick={() => showScope(!scopeOpen)}
                className={cn(
                  "inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-control)] border px-3 text-[13px] font-semibold transition-[background-color,border-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] disabled:pointer-events-none disabled:opacity-50",
                  data.filter
                    ? "border-accent/30 bg-accent-soft text-accent hover:bg-accent-soft"
                    : "border-border-strong bg-surface text-ink-secondary hover:bg-hover hover:text-ink",
                )}
              >
                <LockKeyhole size={15} strokeWidth={1.85} aria-hidden="true" />
                <span>{data.filter ? "내 거래 공유 중" : "내 거래 공유 안 함"}</span>
                <ChevronRight
                  size={15}
                  strokeWidth={1.85}
                  aria-hidden="true"
                  className={cn(
                    "transition-transform duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
                    scopeOpen && "rotate-90",
                  )}
                />
              </button>
            )}

            {tab === "members" && data.group.role === "owner" && (
              <Button
                ref={renameButtonRef}
                type="button"
                variant="link"
                size="sm"
                aria-expanded={renaming}
                onClick={() => (renaming ? closeRename() : setRenaming(true))}
              >
                그룹 정보 편집
              </Button>
            )}
          </header>

          {tab === "members" && renaming && data.group.role === "owner" && (
            <GroupLabelForm
              title="그룹 정보 편집"
              field="그룹 이름"
              maxLength={100}
              value={data.group.name}
              onClose={closeRename}
              onSave={async (name, signal) => {
                const result = await request(path, { method: "PATCH", body: { name }, signal })
                if (signal?.aborted) return
                updateData({ group: result.group })
                changed()
                onGroupChanged?.()
                notify("그룹 이름을 바꿨어요.")
              }}
            />
          )}

          {data.new_member_count > 0 && (
            <aside
              aria-label="새 구성원 알림"
              className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-[var(--radius-control)] border border-accent/25 bg-accent-soft px-4 py-3 text-[13px] text-ink"
            >
              <Users size={17} strokeWidth={1.85} className="shrink-0 text-accent" aria-hidden="true" />
              <p role="status" className="min-w-0 leading-relaxed">
                새 구성원{" "}
                <strong className="tabular-nums font-semibold">
                  {formatNumber(data.new_member_count)}명
                </strong>
                이 참여해, 이미 공유된 과거 거래와 앞으로 공유되는 거래를 볼 수 있어요.
              </p>
              <Button
                type="button"
                variant="link"
                size="sm"
                disabled={markingSeen}
                onClick={markMembershipSeen}
              >
                확인
              </Button>
              {seenError && (
                <p className="col-span-2 col-start-2 text-[13px] font-medium text-negative" role="alert">
                  {seenError}
                </p>
              )}
            </aside>
          )}

          <div ref={tabsNavRef} className="border-b border-border pb-3">
            <SegmentedControl
              label="그룹 화면"
              value={tab}
              options={GROUP_TABS}
              onChange={showView}
            />
          </div>

          <SharingWorkbench
            data={data}
            path={`${path}/filter`}
            active={scopeOpen}
            resetEpoch={workbenchResetEpoch}
            groupName={data.group.name}
            memberCount={data.members.length}
            reviewContext={reviewContext}
            revision={revision}
            reading={reading}
            editing={editing}
            openedModes={openedModes}
            firstScopeSetup={firstScopeSetup}
            externalLocked={Boolean(action)}
            workbenchRef={workbenchRef}
            onConfirmingChange={setConfirmingShare}
            onToggleReading={() => {
              if (confirmingShare || action) return
              setReading((value) => !value)
              setEditing(null)
            }}
            onOpenShare={openShare}
            onStopSharing={stopSharing}
            onCloseEditor={() => {
              if (confirmingShare || action) return
              setEditing(null)
              if (data.filter) shareButtonRef.current?.focus()
              else showScope(false)
            }}
            onSaved={(result) => {
              setLedgerResetKey((value) => value + 1)
              updateData({
                filter: result.filter,
                filter_summary: result.summary,
                filter_category_based: result.category_based,
              })
              resetWorkspaces()
              showScope(false, { force: true })
              changed(true)
              notify("이 범위의 거래를 공유했어요.")
            }}
            onTransaction={openPrivateTransaction}
          />

          <section id="group-shared-ledger" aria-label="공유 장부" hidden={tab !== "ledger"}>
            <Dashboard
              key={ledgerResetKey}
              groupId={groupId}
              active={tab === "ledger"}
              revision={dashboardRevision}
              notify={notify}
              user={user}
              navigate={navigate}
              back={back}
              routeSearch={routeSearch}
              transactionId={transactionId}
            />
          </section>

          <section
            id="group-manage-view"
            ref={manageHeadingRef}
            tabIndex={-1}
            aria-label="구성원 관리"
            hidden={tab !== "members"}
            className="outline-none"
          >
            <MembersPanel
              data={data}
              user={user}
              path={path}
              changed={changed}
              notify={notify}
              ask={setAction}
              leave={leave}
              active={tab === "members"}
              routeSearch={routeSearch}
              revision={revision}
              refreshing={refreshing}
              refreshError={refreshError}
            />
          </section>

          <section id="group-activity-view" aria-label="그룹 활동" hidden={tab !== "activity"}>
            <ActivityPanel path={path} revision={revision} active={tab === "activity"} />
          </section>

          <ConfirmDialog
            open={Boolean(action) && overlaysAllowed}
            action={action}
            onClose={() => setAction(null)}
            fallbackFocus={() =>
              (tab === "members" ? manageHeadingRef : shareButtonRef).current?.focus()
            }
          />

          {privateId && overlaysAllowed && scopeOpen && tab === "ledger" && (
            <PrivateTransactionDrawer
              key={`${groupRoomScopeKey(groupId, userId)}:${privateId}`}
              id={privateId}
              active={overlaysAllowed && scopeOpen && tab === "ledger"}
              docVisible={docVisible}
              onClose={closePrivateTransaction}
              onCloseAutoFocus={handlePrivateCloseAutoFocus}
            />
          )}
        </>
      )}
    </div>
  )
}

/**
 * Group room container keyed by both group ID and user ID to prevent cross-account or cross-group state leaks.
 */
export function GroupRoom(props) {
  return <GroupRoomBody key={groupRoomScopeKey(props.groupId, props.user?.id)} {...props} />
}

export function GroupSpace(props) {
  return <GroupRoom {...props} />
}
