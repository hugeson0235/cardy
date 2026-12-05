import { useEffect, useId, useRef, useState } from "react"
import { LogOut, Mail, RefreshCw } from "lucide-react"
import { formatNumber, monthLabel, request } from "../../core/client.js"
import { useApiQuery } from "../../core/session.js"
import { Button } from "../../ui/Button.jsx"
import { ProfileAvatar, StatusBadge } from "../../ui/Feedback.jsx"
import {
  GROUP_ROLES,
  INVITATION_HISTORY_NOTE,
  INVITE_STATUS_LABELS,
  formatGroupTimestamp,
  formatInvitationDeliveryNotice,
  retainedInviteLink,
  shouldKeepCachedTabData,
  useDocumentVisible,
} from "./groups-state.js"

const INPUT_CLASS =
  "h-10 w-full rounded-[var(--radius-control)] border border-border-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-tertiary transition-[border-color,background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] focus:border-accent focus:outline-none read-only:bg-subtle read-only:text-ink-secondary disabled:bg-subtle disabled:text-ink-tertiary"

function inviteStatusTone(invitation) {
  if (invitation.status === "accepted") return "positive"
  if (invitation.status === "failed" || invitation.status === "expired") return "negative"
  if (retainedInviteLink(invitation)) return "warning"
  return "neutral"
}

/**
 * Shared inline single-field form for editing the group name or the user's group alias.
 */
export function GroupLabelForm({
  title,
  field,
  description,
  value,
  maxLength,
  onSave,
  onClose,
}) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const inputRef = useRef(null)
  const mountedRef = useRef(true)
  const controllerRef = useRef(null)
  const requestGenRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    inputRef.current?.focus()
    return () => {
      mountedRef.current = false
      requestGenRef.current += 1
      controllerRef.current?.abort()
      controllerRef.current = null
    }
  }, [])

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    const nextValue = inputRef.current?.value.trim() ?? ""
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const gen = (requestGenRef.current += 1)
    setBusy(true)
    setError("")
    try {
      await onSave(nextValue, controller.signal)
      if (controller.signal.aborted || !mountedRef.current || requestGenRef.current !== gen) return
      onClose?.()
    } catch (failure) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        requestGenRef.current !== gen ||
        failure?.name === "AbortError"
      ) {
        return
      }
      setError(failure?.message || "요청을 처리하지 못했어요. 다시 시도해 주세요.")
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
      }
      if (mountedRef.current && requestGenRef.current === gen) {
        setBusy(false)
      }
    }
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="rounded-[var(--radius-panel)] border border-border bg-surface p-5 min-[780px]:col-span-2"
    >
      <h2 id={`${id}-title`} className="text-base font-semibold tracking-[-0.02em] text-ink">
        {title}
      </h2>
      {description && (
        <p id={`${id}-description`} className="mt-1.5 text-[13px] leading-relaxed text-ink-secondary">
          {description}
        </p>
      )}
      <form onSubmit={submit} aria-busy={busy} className="mt-3.5 grid gap-3">
        <div className="flex flex-wrap items-end gap-2.5">
          <div className="grid min-w-[200px] flex-1 gap-1.5">
            <label htmlFor={id} className="text-[13px] font-medium text-ink-secondary">
              {field}
            </label>
            <input
              ref={inputRef}
              id={id}
              defaultValue={value}
              maxLength={maxLength}
              readOnly={busy}
              required={!description}
              aria-describedby={description ? `${id}-description` : undefined}
              className={INPUT_CLASS}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
              취소
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? "저장 중…" : "저장"}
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
  )
}

function InvitationForm({ path, notify, changed }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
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
  }, [path])

  async function invite(event) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const email = String(new FormData(form).get("email") ?? "").trim()
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const gen = (requestGenRef.current += 1)
    setError("")
    setBusy(true)
    try {
      const { invitation } = await request(`${path}/invitations`, {
        method: "POST",
        body: { email },
        signal: controller.signal,
      })
      if (controller.signal.aborted || !mountedRef.current || requestGenRef.current !== gen) return
      form.reset()
      notify(formatInvitationDeliveryNotice(invitation))
      changed()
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

  return (
    <section
      aria-labelledby="group-inviting"
      className="rounded-[var(--radius-panel)] border border-border bg-surface p-5"
    >
      <h2
        id="group-inviting"
        className="flex items-center gap-2 text-base font-semibold tracking-[-0.02em] text-ink"
      >
        <Mail size={18} strokeWidth={1.85} className="text-accent" aria-hidden="true" />
        <span>구성원 초대</span>
      </h2>
      <p className="mt-1.5 text-[13px] leading-relaxed text-ink-secondary">
        {INVITATION_HISTORY_NOTE}
      </p>
      <form onSubmit={invite} aria-busy={busy} className="mt-4 grid gap-3">
        <div className="flex flex-wrap items-end gap-2.5">
          <div className="grid min-w-[200px] flex-1 gap-1.5">
            <label htmlFor="invite-email" className="text-[13px] font-medium text-ink-secondary">
              초대할 이메일
            </label>
            <input
              type="email"
              id="invite-email"
              name="email"
              autoComplete="email"
              placeholder="name@example.com"
              maxLength={320}
              required
              readOnly={busy}
              className={INPUT_CLASS}
            />
          </div>
          <Button type="submit" variant="primary" disabled={busy}>
            <Mail size={16} strokeWidth={1.85} aria-hidden="true" />
            <span>{busy ? "보내는 중…" : "초대 보내기"}</span>
          </Button>
        </div>
        {error && (
          <p className="text-[13px] font-medium text-negative break-words" role="alert">
            {error}
          </p>
        )}
      </form>
    </section>
  )
}

/**
 * Group member roster, alias editor, owner invitations, and leave controls (gated on active && docVisible).
 */
export function MembersPanel({
  data,
  user,
  path,
  changed,
  notify,
  ask,
  leave,
  active,
  routeSearch,
  revision,
  refreshing,
  refreshError,
}) {
  const docVisible = useDocumentVisible()
  const [sending, setSending] = useState(null)
  const [inviteIssue, setInviteIssue] = useState("")
  const [editingAlias, setEditingAlias] = useState(false)

  const aliasButtonRef = useRef(null)
  const mountedRef = useRef(true)
  const resendControllerRef = useRef(null)
  const resendGenRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      resendGenRef.current += 1
      resendControllerRef.current?.abort()
      resendControllerRef.current = null
    }
  }, [path])

  const owner = data.group.role === "owner"
  const isSelf = (member) => String(member.id) === String(user?.id)
  const ownMember = data.members.find(isSelf)

  const requestedMonth = new URLSearchParams(routeSearch).get("month") || ""
  const query = new URLSearchParams({ limit: "1" })
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth) && !requestedMonth.startsWith("0000-")) {
    query.set("month", requestedMonth)
  }

  const sharing = useApiQuery(active ? `/dashboard${path}?${query}` : "", revision, {
    enabled: Boolean(active && docVisible),
    keepData: Boolean(active) && shouldKeepCachedTabData("members", false),
  })
  const monthlySharing = new Map(
    (sharing.data?.members ?? []).map((member) => [member.id, member.shared_count]),
  )

  function closeAlias() {
    setEditingAlias(false)
    aliasButtonRef.current?.focus()
  }

  async function resend(invitation) {
    if (sending !== null) return
    resendControllerRef.current?.abort()
    const controller = new AbortController()
    resendControllerRef.current = controller
    const gen = (resendGenRef.current += 1)
    setSending(invitation.id)
    setInviteIssue("")
    try {
      const result = await request(`${path}/invitations/${invitation.id}/resend`, {
        method: "POST",
        signal: controller.signal,
      })
      if (controller.signal.aborted || !mountedRef.current || resendGenRef.current !== gen) return
      notify(
        result.invitation.last_attempt_status === "sent" && result.invitation.status === "pending"
          ? "새 초대 메일을 보냈어요. 새 메일에 있는 링크를 사용해야 해요."
          : formatInvitationDeliveryNotice(result.invitation),
      )
      changed()
    } catch (failure) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        resendGenRef.current !== gen ||
        failure?.name === "AbortError"
      ) {
        return
      }
      setInviteIssue(failure.message)
    } finally {
      if (resendControllerRef.current === controller) {
        resendControllerRef.current = null
      }
      if (mountedRef.current && resendGenRef.current === gen) {
        setSending(null)
      }
    }
  }

  return (
    <div className="grid grid-cols-1 items-start gap-4 min-[780px]:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]">
      <section
        aria-labelledby="group-member-list"
        className="rounded-[var(--radius-panel)] border border-border bg-surface p-5"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="group-member-list" className="text-base font-semibold tracking-[-0.02em] text-ink">
            구성원
          </h2>
          <span className="tabular-nums text-[13px] font-medium text-ink-tertiary">
            {formatNumber(data.members.length)}명
          </span>
        </div>

        <p className="mt-1.5 text-[13px] text-ink-secondary">
          {sharing.data
            ? `${monthLabel(sharing.data.month)} 공유 거래`
            : sharing.error
              ? "이 기간의 공유 건수를 불러오지 못했어요."
              : "이 기간의 공유 건수를 확인하는 중이에요…"}
        </p>

        <ul className="m-0 mt-3 divide-y divide-border border-t border-border list-none p-0">
          {data.members.map((member) => {
            const self = isSelf(member)
            const sharedCount = monthlySharing.get(member.id)
            return (
              <li
                key={member.id}
                className="flex flex-wrap items-center gap-3 py-3"
              >
                <ProfileAvatar name={member.display_name} src={member.avatar_url} size="md" />
                <div className="min-w-[140px] flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <strong className="text-sm font-semibold text-ink break-words">
                      {member.display_name}
                    </strong>
                    {self && (
                      <span className="text-[13px] font-semibold text-accent">· 나</span>
                    )}
                  </div>
                  {member.email && (
                    <span className="mt-0.5 block text-[13px] text-ink-tertiary break-all">
                      {member.email}
                    </span>
                  )}
                  {monthlySharing.has(member.id) && (
                    <span className="mt-0.5 block tabular-nums text-[13px] text-ink-secondary">
                      {sharedCount
                        ? `공유 거래 ${formatNumber(sharedCount)}건`
                        : "이 기간 공유 없음"}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone="neutral">
                    {GROUP_ROLES[member.role] || member.role}
                  </StatusBadge>
                  {self && (
                    <Button
                      ref={aliasButtonRef}
                      type="button"
                      variant="link"
                      size="sm"
                      aria-expanded={editingAlias}
                      onClick={() => (editingAlias ? closeAlias() : setEditingAlias(true))}
                    >
                      내 그룹 별명
                    </Button>
                  )}
                  {owner && !self && (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      aria-label={`${member.display_name} 내보내기`}
                      onClick={() =>
                        ask({
                          title: "구성원을 내보낼까요?",
                          detail: `${member.display_name} 님이 그룹에서 나가고, 그동안 공유했던 거래도 장부에서 빠져요.`,
                          label: "내보내기",
                          focusPanel: true,
                          run: async (signal) => {
                            await request(`${path}/members/${member.id}`, { method: "DELETE", signal })
                            if (signal?.aborted) return
                            changed(true)
                            notify("구성원을 내보냈어요.")
                          },
                        })
                      }
                      className="text-negative"
                    >
                      내보내기
                    </Button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      </section>

      {editingAlias && (
        <GroupLabelForm
          title="내 그룹 별명"
          field="별명"
          description="이 그룹 구성원에게만 보여요. 비워두면 프로필 이름을 사용해요."
          value={ownMember?.alias || ""}
          maxLength={32}
          onClose={closeAlias}
          onSave={async (alias, signal) => {
            await request(`${path}/members/me`, { method: "PATCH", body: { alias }, signal })
            if (signal?.aborted) return
            changed(true)
            notify(alias ? "그룹 별명을 저장했어요." : "프로필 이름으로 돌아갔어요.")
          }}
        />
      )}

      {owner && <InvitationForm path={path} changed={changed} notify={notify} />}

      {owner && data.invitations?.length > 0 && (
        <section
          aria-labelledby="group-pending-invitations"
          className="rounded-[var(--radius-panel)] border border-border bg-surface p-5"
        >
          <div className="flex items-center justify-between gap-3">
            <h2
              id="group-pending-invitations"
              className="text-base font-semibold tracking-[-0.02em] text-ink"
            >
              초대 현황
            </h2>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => changed(true)}
              disabled={refreshing}
            >
              <RefreshCw
                size={14}
                strokeWidth={1.85}
                aria-hidden="true"
                className={refreshing ? "animate-spin" : undefined}
              />
              <span>새로고침</span>
            </Button>
          </div>

          <p className="mt-1.5 text-[13px] leading-relaxed text-ink-secondary">
            재전송에 성공하면 이전 링크가 만료돼요. 가장 최근에 받은 메일의 링크를 사용해야 해요.
          </p>

          {refreshError && (
            <p className="mt-2 text-[13px] font-medium text-negative break-words" role="alert">
              {refreshError}
            </p>
          )}
          {inviteIssue && (
            <p className="mt-2 text-[13px] font-medium text-negative break-words" role="alert">
              {inviteIssue}
            </p>
          )}

          <ul className="m-0 mt-3 divide-y divide-border border-t border-border list-none p-0">
            {data.invitations.map((invitation) => {
              const canChange = ["pending", "failed", "expired"].includes(invitation.status)
              const statusLabel =
                invitation.delivery_status === "unavailable" && invitation.status === "failed"
                  ? "메일 발송 설정 필요"
                  : INVITE_STATUS_LABELS[invitation.status] || invitation.status

              return (
                <li
                  key={invitation.id}
                  className="flex flex-wrap items-start justify-between gap-3 py-3"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span
                      aria-hidden="true"
                      className="inline-grid h-8 w-8 shrink-0 place-items-center rounded-full border border-border bg-subtle text-accent"
                    >
                      <Mail size={15} strokeWidth={1.85} />
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="text-sm font-semibold text-ink break-all">
                          {invitation.email}
                        </strong>
                        <StatusBadge tone={inviteStatusTone(invitation)}>
                          {statusLabel}
                        </StatusBadge>
                      </div>
                      {retainedInviteLink(invitation) && (
                        <p className="text-[13px] font-medium text-warning">
                          최근 재전송 실패 · 이전 링크 사용 가능
                        </p>
                      )}
                      {invitation.sent_at && (
                        <p className="tabular-nums text-[13px] text-ink-tertiary">
                          {invitation.delivery_status === "sent" ? "마지막 발송" : "마지막 발송 시도"}{" "}
                          {formatGroupTimestamp(invitation.sent_at)}
                        </p>
                      )}
                      <p className="tabular-nums text-[13px] text-ink-tertiary">
                        만료 {formatGroupTimestamp(invitation.expires_at)}
                      </p>
                    </div>
                  </div>

                  {canChange && (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        disabled={sending !== null || invitation.last_attempt_status === "sending"}
                        aria-label={`${invitation.email} 초대 재전송`}
                        onClick={() => resend(invitation)}
                      >
                        {sending === invitation.id || invitation.last_attempt_status === "sending"
                          ? "보내는 중…"
                          : "재전송"}
                      </Button>
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        aria-label={`${invitation.email} 초대 취소`}
                        onClick={() =>
                          ask({
                            title: "초대를 취소할까요?",
                            detail: "이미 발송된 초대 링크도 바로 만료돼요.",
                            label: "초대 취소",
                            focusPanel: true,
                            run: async (signal) => {
                              await request(`${path}/invitations/${invitation.id}`, {
                                method: "DELETE",
                                signal,
                              })
                              if (signal?.aborted) return
                              changed()
                              notify("초대를 취소했어요.")
                            },
                          })
                        }
                        className="text-negative"
                      >
                        취소
                      </Button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-panel)] border border-border bg-surface p-5 min-[780px]:col-span-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-[-0.02em] text-ink">그룹 나가기</h2>
          <p className="mt-1 text-[13px] text-ink-secondary">
            그룹에서 나가면 내가 공유한 거래도 함께 빠져요.
          </p>
        </div>
        <Button type="button" variant="secondary" onClick={leave}>
          <LogOut size={16} strokeWidth={1.85} aria-hidden="true" />
          <span>그룹 나가기</span>
        </Button>
      </section>
    </div>
  )
}
