import { useEffect, useState } from "react"
import { RefreshCw } from "lucide-react"
import { formatNumber } from "../../core/client.js"
import { useApiQuery } from "../../core/session.js"
import { Button } from "../../ui/Button.jsx"
import {
  ACTIVITY_LABELS,
  formatGroupIsoTimestamp,
  formatGroupTimestamp,
  shouldKeepCachedTabData,
  useDocumentVisible,
} from "./groups-state.js"

/**
 * Chronological group activity log with `before`-cursor pagination gated on `active && docVisible`.
 */
export function ActivityPanel({ path, revision, active }) {
  const docVisible = useDocumentVisible()
  const [before, setBefore] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    setBefore(null)
  }, [path, active])

  const queryPath = active ? `${path}/activity${before ? `?before=${before}` : ""}` : ""
  const result = useApiQuery(queryPath, `${before ? 0 : revision}.${attempt}`, {
    enabled: Boolean(active && docVisible),
    keepData: Boolean(active) && shouldKeepCachedTabData("activity", false),
  })

  return (
    <section
      aria-labelledby="group-activity-heading"
      className="rounded-[var(--radius-panel)] border border-border bg-surface p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h2
          id="group-activity-heading"
          className="text-base font-semibold tracking-[-0.02em] text-ink"
        >
          그룹 활동
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setBefore(null)
            setAttempt((value) => value + 1)
          }}
        >
          <RefreshCw size={14} strokeWidth={1.85} aria-hidden="true" />
          <span>새로고침</span>
        </Button>
      </div>

      <p className="mt-1.5 text-[13px] leading-relaxed text-ink-secondary">
        구성원 참여·탈퇴와 내 공유 변경을 볼 수 있어요. 내 공유 변경 내역은 나에게만 보여요.
      </p>

      {!result.data && result.loading && (
        <p className="mt-4 text-[13px] text-ink-tertiary" role="status">
          활동을 확인하는 중이에요…
        </p>
      )}

      {result.error && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <p className="text-[13px] font-medium text-negative break-words" role="alert">
            {result.error}
          </p>
          <Button
            type="button"
            variant="link"
            size="sm"
            onClick={() => {
              setBefore(null)
              setAttempt((value) => value + 1)
            }}
            className="px-0"
          >
            다시 시도
          </Button>
        </div>
      )}

      {result.data &&
        (result.data.events.length > 0 ? (
          <ul className="m-0 mt-3 divide-y divide-border border-t border-border list-none p-0">
            {result.data.events.map((event) => (
              <li
                key={event.id}
                className="flex flex-wrap items-center justify-between gap-2.5 py-3"
              >
                <div className="min-w-0 flex-1">
                  <strong className="block text-sm font-semibold text-ink">
                    {ACTIVITY_LABELS[event.kind] || event.kind}
                  </strong>
                  {event.after_count !== null && (
                    <span className="mt-0.5 block tabular-nums text-[13px] text-ink-secondary">
                      공개 거래 {formatNumber(event.before_count)}건에서{" "}
                      {formatNumber(event.after_count)}건으로 변경
                    </span>
                  )}
                </div>
                <time
                  dateTime={formatGroupIsoTimestamp(event.created_at)}
                  className="tabular-nums text-[13px] text-ink-tertiary"
                >
                  {formatGroupTimestamp(event.created_at)}
                </time>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-[13px] text-ink-tertiary">표시할 그룹 활동이 없어요.</p>
        ))}

      {(before || result.data?.before) && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3.5">
          {before && (
            <Button type="button" variant="secondary" size="sm" onClick={() => setBefore(null)}>
              최근 활동
            </Button>
          )}
          {result.data?.before && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setBefore(result.data.before)}
            >
              이전 활동
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
