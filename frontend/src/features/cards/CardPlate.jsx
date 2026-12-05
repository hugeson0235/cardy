import { useState } from "react"
import { CreditCard } from "lucide-react"
import { dateLabel } from "../../core/client.js"
import { assetUrl, issuerAssets, productAsset } from "../../core/card-assets.js"
import { StatusBadge } from "../../ui/Feedback.jsx"
import { cn } from "../../ui/cn.js"
import { connectionIssueInfo } from "./cards-utils.js"

const PLATE_TONES = {
  "0304": {
    surface: "bg-accent text-white border-accent-hover",
    sub: "text-white/85",
  },
  "0303": {
    surface: "bg-accent-hover text-white border-ink",
    sub: "text-white/85",
  },
  "0306": {
    surface: "bg-ink text-white border-ink",
    sub: "text-white/85",
  },
  "0301": {
    surface: "bg-ink-secondary text-white border-ink-secondary",
    sub: "text-white/85",
  },
  "0305": {
    surface: "bg-accent text-white border-accent-hover",
    sub: "text-white/85",
  },
  "0309": {
    surface: "bg-ink text-white border-ink",
    sub: "text-white/85",
  },
  "0315": {
    surface: "bg-subtle text-ink border-border-strong",
    sub: "text-ink-secondary",
  },
}

const DEFAULT_PLATE_TONE = {
  surface: "bg-subtle text-ink border-border-strong",
  sub: "text-ink-secondary",
}

/**
 * Uniform white plaque rendering approved issuer wordmarks or crisp CardNote typography fallback (`JB카드`).
 */
export function IssuerMark({ code, name, className }) {
  const [failedFile, setFailedFile] = useState("")
  const { file, label } = issuerAssets[code] ?? {}
  const showImage = Boolean(file) && failedFile !== file
  const fallbackText = label || name || code || ""

  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-grid h-[34px] w-[104px] shrink-0 place-items-center rounded-[var(--radius-pill)] border border-border bg-surface px-2 text-center text-[13px] leading-none font-bold text-ink select-none",
        className,
      )}
    >
      {showImage ? (
        <img
          src={assetUrl(file)}
          alt=""
          onError={() => setFailedFile(file)}
          className="block h-[18px] w-full object-contain"
        />
      ) : (
        <span className="max-w-full truncate tracking-[-0.02em]">{fallbackText}</span>
      )}
    </span>
  )
}

/**
 * Licensed card product preview (strictly for exact NH 문화누리카드 matches) or 1.586:1 Swiss card plate.
 */
export function CardPreview({ card, className }) {
  const [failedProductFile, setFailedProductFile] = useState("")
  const product = productAsset(card)

  if (product && failedProductFile !== product.file) {
    return (
      <figure className={cn("m-0 grid gap-1.5", className)}>
        <div className="aspect-[1.586/1] w-full overflow-hidden rounded-[var(--radius-panel)] border border-border bg-subtle">
          <img
            src={assetUrl(product.file)}
            alt={`${card?.issuer_name ? `${card.issuer_name} ` : ""}${product.name} 공식 이미지`}
            onError={() => setFailedProductFile(product.file)}
            className="block h-full w-full object-contain"
          />
        </div>
        <figcaption className="text-center text-[13px] leading-snug text-ink-secondary">
          {product.caption} · {product.credit}
        </figcaption>
      </figure>
    )
  }

  const tone = PLATE_TONES[card?.issuer] ?? DEFAULT_PLATE_TONE

  return (
    <div
      className={cn(
        "flex aspect-[1.586/1] w-full min-w-0 flex-col justify-between gap-2 rounded-[var(--radius-panel)] border p-4",
        tone.surface,
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <IssuerMark
          code={card?.issuer}
          name={card?.issuer_name}
          className="max-w-[calc(100%-28px)]"
        />
        <CreditCard size={18} strokeWidth={1.7} aria-hidden="true" className={cn("shrink-0", tone.sub)} />
      </div>

      <div className="grid min-w-0 gap-1">
        {card?.label && (
          <span className={cn("truncate text-[13px] font-medium", tone.sub)}>{card.label}</span>
        )}
        <div className="flex min-w-0 items-baseline justify-between gap-2">
          <span className={cn("text-[13px] font-semibold tracking-[-0.02em]", tone.sub)}>
            CardNote
          </span>
          <span className="tabular-nums text-[13px] font-semibold tracking-[0.04em] whitespace-nowrap">
            {card?.masked_number || "••••"}
          </span>
        </div>
      </div>
    </div>
  )
}

/**
 * Semantic registration badge shared across card holdings and detail screens.
 */
export function CardStatusBadge({ card }) {
  if (card?.registered) {
    return <StatusBadge tone="positive">등록됨</StatusBadge>
  }
  if (card?.unregistered_at) {
    return <StatusBadge tone="neutral">등록 해제됨</StatusBadge>
  }
  return <StatusBadge tone="neutral">미등록</StatusBadge>
}

/**
 * Connection freshness timestamp summary paired with semantic sync issue badge when applicable.
 */
export function ConnectionFreshness({ connection }) {
  const {
    last_success_at: last,
    synced_through: through,
    sync_status: status,
    last_discovered_at: discovered,
  } = connection
  const issue = connectionIssueInfo(status)

  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-secondary">
      <span className="tabular-nums">
        {last
          ? `마지막 갱신 ${dateLabel(last, { year: "numeric", hour: "numeric", minute: "2-digit" })}`
          : through
            ? "이전 갱신 시각 미기록"
            : discovered
              ? "첫 가져오기 대기 중"
              : "보유 카드 확인 대기 중"}
        {through && ` · 데이터 기준 ${dateLabel(through, { year: "numeric" })}`}
      </span>
      {issue.label && <StatusBadge tone={issue.tone}>{issue.label}</StatusBadge>}
    </div>
  )
}
