import { useState } from "react"
import { Dialog } from "radix-ui"
import { ArrowUpRight, Layers2, X } from "lucide-react"

export function Brand({ light = false }) {
  return <span className={`wordmark${light ? " wordmark-light" : ""}`}><span className="wordmark-mark" aria-hidden="true"><Layers2 size={19} strokeWidth={2.1} /></span><strong>CardNote</strong></span>
}

export function ProfileAvatar({ name, src, className = "" }) {
  const [brokenSource, setBrokenSource] = useState("")
  const initial = Array.from(name || "?")[0]?.toUpperCase()
  return <span className={`profile-avatar ${className}`} aria-hidden="true">
    {src && brokenSource !== src ? <img src={src} alt="" onError={() => setBrokenSource(src)} /> : initial}
  </span>
}

export function ScreenSkeleton({ title = "장부를 불러오는 중" }) {
  return <div className="loading-layout" role="status" aria-label={title}><i /><i /><i /></div>
}

export function Fail({ message, retry }) {
  return <div className="paper quiet-state" role="alert"><strong>{message}</strong>{retry && <button className="btn btn-secondary" onClick={retry}>다시 시도</button>}</div>
}

export function Empty({ icon: Icon, title, description, action, onAction }) {
  return <div className="paper quiet-state">{Icon && <span className="empty-icon"><Icon size={22} /></span>}<strong>{title}</strong>{description && <p>{description}</p>}
    {action && <button className="btn btn-secondary" onClick={onAction}>{action}<ArrowUpRight size={15} /></button>}</div>
}

export function Modal({ open, onOpenChange, onCloseAutoFocus, title, description, children, className = "" }) {
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="modal-overlay" />
      <Dialog.Content className={`modal-panel ${className}`} aria-describedby={description ? undefined : null} onCloseAutoFocus={onCloseAutoFocus}>
        <div className="modal-heading"><Dialog.Title>{title}</Dialog.Title><Dialog.Close className="icon-btn" aria-label="닫기"><X size={19} /></Dialog.Close></div>
        {description && <Dialog.Description className="modal-description">{description}</Dialog.Description>}
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
