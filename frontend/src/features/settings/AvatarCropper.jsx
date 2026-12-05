import { useCallback, useEffect, useRef, useState } from "react"
import { Camera, Trash2 } from "lucide-react"
import { request } from "../../core/client.js"
import { Button } from "../../ui/Button.jsx"
import { Modal } from "../../ui/Dialogs.jsx"
import { ProfileAvatar } from "../../ui/Feedback.jsx"
import {
  AVATAR_ACCEPT,
  AVATAR_DIMENSIONS,
  avatarBlobMimeType,
  encodeAvatarUploadBlob,
  isSupportedAvatarUploadBlob,
  validateAvatarFile,
} from "./settings-utils.js"

function abortError() {
  return typeof DOMException !== "undefined"
    ? new DOMException("Aborted", "AbortError")
    : Object.assign(new Error("Aborted"), { name: "AbortError" })
}

function loadPhoto(file, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError())
      return
    }
    const reader = new FileReader()
    let image = null
    let settled = false

    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort)
      reader.onload = null
      reader.onerror = null
      if (image) {
        image.onload = null
        image.onerror = null
      }
    }

    const fail = (err) => {
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    }

    const onAbort = () => {
      try {
        reader.abort()
      } catch {
        // Ignore reader abort errors on already-finished reads.
      }
      fail(abortError())
    }

    signal?.addEventListener("abort", onAbort, { once: true })

    reader.onerror = () => fail(reader.error || new Error("파일을 읽을 수 없어요."))
    reader.onload = () => {
      if (signal?.aborted) {
        fail(abortError())
        return
      }
      image = new Image()
      image.onerror = () => fail(new Error("이미지를 불러올 수 없어요."))
      image.onload = () => {
        if (settled) return
        if (!image.naturalWidth || !image.naturalHeight) {
          fail(new Error("유효한 이미지가 아니에요."))
          return
        }
        settled = true
        cleanup()
        resolve(image)
      }
      image.src = String(reader.result || "")
    }
    reader.readAsDataURL(file)
  })
}

function renderCrop(canvas, image, zoom, x, y) {
  const context = canvas?.getContext("2d")
  if (!context || !image?.naturalWidth || !image?.naturalHeight) return
  const size = canvas.width
  const scale = (size / Math.min(image.naturalWidth, image.naturalHeight)) * zoom
  const width = image.naturalWidth * scale
  const height = image.naturalHeight * scale
  context.clearRect(0, 0, size, size)
  context.drawImage(image, ((size - width) * x) / 100, ((size - height) * y) / 100, width, height)
}

/**
 * Interactive 320x320 circular avatar cropper (`PUT ./api/auth/avatar`) and removal confirmation modal.
 */
export function AvatarCropper({ user, onUserChange }) {
  const pickerRef = useRef(null)
  const openerRef = useRef(null)
  const removeButtonRef = useRef(null)
  const canvasRef = useRef(null)
  const mountedRef = useRef(true)
  const loadControllerRef = useRef(null)
  const actionControllerRef = useRef(null)
  const loadGenRef = useRef(0)
  const actionGenRef = useRef(0)

  const [candidate, setCandidate] = useState(null)
  const [removing, setRemoving] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [horizontal, setHorizontal] = useState(50)
  const [vertical, setVertical] = useState(50)
  const [busy, setBusy] = useState("")
  const [issue, setIssue] = useState("")
  const [saved, setSaved] = useState("")

  const name = user?.name || user?.email || ""

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      loadGenRef.current += 1
      actionGenRef.current += 1
      loadControllerRef.current?.abort()
      loadControllerRef.current = null
      actionControllerRef.current?.abort()
      actionControllerRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!candidate) return undefined
    const frame = requestAnimationFrame(() => {
      if (canvasRef.current) {
        renderCrop(canvasRef.current, candidate, zoom, horizontal, vertical)
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [candidate, zoom, horizontal, vertical])

  const setCanvasElement = useCallback(
    (node) => {
      canvasRef.current = node
      if (node && candidate) {
        renderCrop(node, candidate, zoom, horizontal, vertical)
      }
    },
    [candidate, zoom, horizontal, vertical],
  )

  async function select(event) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ""
    if (!file) return

    setIssue("")
    setSaved("")
    const validation = validateAvatarFile(file)
    if (!validation.ok) {
      setIssue(validation.error)
      return
    }

    loadControllerRef.current?.abort()
    const controller = new AbortController()
    loadControllerRef.current = controller
    const gen = (loadGenRef.current += 1)

    setBusy("load")
    try {
      const image = await loadPhoto(file, controller.signal)
      if (controller.signal.aborted || !mountedRef.current || loadGenRef.current !== gen) return
      setCandidate(image)
      setZoom(1)
      setHorizontal(50)
      setVertical(50)
    } catch (error) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        loadGenRef.current !== gen ||
        error?.name === "AbortError"
      ) {
        return
      }
      setIssue(
        "이 기기에서 사진을 열 수 없어요. HEIC·HEIF 사진은 JPG로 변환하거나 JPG, PNG, WebP 파일을 선택해 주세요.",
      )
    } finally {
      if (loadControllerRef.current === controller) {
        loadControllerRef.current = null
      }
      if (mountedRef.current && loadGenRef.current === gen) {
        setBusy("")
      }
    }
  }

  function closeEditor() {
    setCandidate(null)
    setRemoving(false)
    setIssue("")
  }

  async function savePhoto() {
    if (!canvasRef.current || !candidate || busy) return
    actionControllerRef.current?.abort()
    const controller = new AbortController()
    actionControllerRef.current = controller
    const gen = (actionGenRef.current += 1)
    const hadAvatar = Boolean(user?.avatar_url)

    setBusy("save")
    setIssue("")
    try {
      renderCrop(canvasRef.current, candidate, zoom, horizontal, vertical)
      const photo = await encodeAvatarUploadBlob(canvasRef.current)
      if (controller.signal.aborted || !mountedRef.current || actionGenRef.current !== gen) return
      if (!isSupportedAvatarUploadBlob(photo)) {
        throw new Error(
          "사진을 저장할 수 있는 이미지 형식으로 변환하지 못했어요. 다시 시도해 주세요.",
        )
      }
      const response = await fetch("./api/auth/avatar", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": avatarBlobMimeType(photo) || photo.type },
        body: photo,
        signal: controller.signal,
      })
      const data = await response.json().catch(() => null)
      if (controller.signal.aborted || !mountedRef.current || actionGenRef.current !== gen) return
      if (!response.ok) {
        const detail = data?.detail
        const message =
          typeof detail === "string" ? detail : detail?.message || "사진을 저장하지 못했어요."
        throw new Error(message)
      }
      if (onUserChange?.(data.user) === false) return
      setSaved(hadAvatar ? "프로필 사진을 변경했어요." : "프로필 사진을 등록했어요.")
      closeEditor()
    } catch (error) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        actionGenRef.current !== gen ||
        error?.name === "AbortError"
      ) {
        return
      }
      setIssue(error.message || "사진을 저장하지 못했어요.")
    } finally {
      if (actionControllerRef.current === controller) {
        actionControllerRef.current = null
      }
      if (mountedRef.current && actionGenRef.current === gen) {
        setBusy("")
      }
    }
  }

  async function deletePhoto() {
    if (busy) return
    actionControllerRef.current?.abort()
    const controller = new AbortController()
    actionControllerRef.current = controller
    const gen = (actionGenRef.current += 1)

    setBusy("remove")
    setIssue("")
    try {
      const result = await request("/auth/avatar", {
        method: "DELETE",
        signal: controller.signal,
      })
      if (controller.signal.aborted || !mountedRef.current || actionGenRef.current !== gen) return
      if (onUserChange?.(result.user) === false) return
      setSaved("프로필 사진을 삭제했어요.")
      closeEditor()
    } catch (error) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        actionGenRef.current !== gen ||
        error?.name === "AbortError"
      ) {
        return
      }
      setIssue(error.message || "사진을 삭제하지 못했어요.")
    } finally {
      if (actionControllerRef.current === controller) {
        actionControllerRef.current = null
      }
      if (mountedRef.current && actionGenRef.current === gen) {
        setBusy("")
      }
    }
  }

  function restoreToOpener(event) {
    const target = openerRef.current
    if (!target?.isConnected) return
    event.preventDefault()
    target.focus()
  }

  function restoreToRemoveOrOpener(event) {
    const target = removeButtonRef.current?.isConnected
      ? removeButtonRef.current
      : openerRef.current?.isConnected
        ? openerRef.current
        : null
    if (!target) return
    event.preventDefault()
    target.focus()
  }

  return (
    <div
      aria-busy={Boolean(busy)}
      className="flex flex-wrap items-center gap-4 border-b border-border pb-5"
    >
      <input
        ref={pickerRef}
        type="file"
        name="photo"
        accept={AVATAR_ACCEPT}
        hidden
        onChange={select}
      />

      <button
        ref={openerRef}
        type="button"
        aria-label={user?.avatar_url ? "프로필 사진 변경" : "프로필 사진 등록"}
        disabled={Boolean(busy)}
        onClick={() => pickerRef.current?.click()}
        className="group relative inline-grid h-[72px] w-[72px] shrink-0 place-items-center rounded-full bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2 disabled:opacity-60"
      >
        <ProfileAvatar
          name={name}
          src={user?.avatar_url}
          size="lg"
          className="h-[72px] w-[72px] border-border-strong text-[26px]"
        />
        <span
          aria-hidden="true"
          className="absolute -right-0.5 -bottom-0.5 inline-grid h-7 w-7 place-items-center rounded-full border-2 border-surface bg-accent text-white transition-[background-color] duration-[160ms] ease-[var(--ease-swiss)] group-hover:bg-accent-hover"
        >
          <Camera size={14} strokeWidth={2} />
        </span>
      </button>

      <div className="min-w-0 flex-1">
        <strong className="block text-sm font-semibold text-ink">프로필 사진</strong>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-secondary">
          사진과 표시 이름은 그룹의 멤버 목록과 공유 거래에 보여요.
        </p>

        {busy === "load" && (
          <p className="mt-1.5 text-[13px] text-ink-secondary" role="status">
            사진을 불러오는 중…
          </p>
        )}

        {user?.avatar_url && (
          <div className="mt-2">
            <Button
              ref={removeButtonRef}
              type="button"
              variant="ghost"
              size="sm"
              disabled={Boolean(busy)}
              onClick={() => {
                setIssue("")
                setSaved("")
                setRemoving(true)
              }}
              className="-ml-2 text-negative hover:bg-negative-soft hover:text-negative"
            >
              <Trash2 size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>사진 삭제</span>
            </Button>
          </div>
        )}

        {saved && (
          <p className="mt-1.5 text-[13px] font-medium text-positive" role="status">
            {saved}
          </p>
        )}
        {issue && !candidate && !removing && (
          <p className="mt-1.5 text-[13px] font-medium text-negative break-words" role="alert">
            {issue}
          </p>
        )}
      </div>

      <Modal
        open={Boolean(candidate)}
        busy={busy === "save"}
        onOpenChange={(open) => {
          if (!open && !busy) closeEditor()
        }}
        onCloseAutoFocus={restoreToOpener}
        title="프로필 사진 미리보기"
        description="그룹에 표시될 원형 사진을 확인하고 위치를 맞춰 주세요."
      >
        <div className="grid gap-4">
          <canvas
            ref={setCanvasElement}
            width={AVATAR_DIMENSIONS}
            height={AVATAR_DIMENSIONS}
            role="img"
            aria-label="선택한 프로필 사진의 원형 미리보기"
            className="mx-auto block aspect-square w-[min(180px,60vw)] rounded-full border border-border-strong bg-subtle"
          />

          <div className="grid gap-2.5">
            <label className="grid grid-cols-[68px_minmax(0,1fr)_auto] items-center gap-3 text-[13px] font-medium text-ink">
              <span>확대</span>
              <input
                type="range"
                min="1"
                max="3"
                step="0.05"
                value={zoom}
                disabled={Boolean(busy)}
                onChange={(event) => setZoom(Number(event.currentTarget.value))}
                className="w-full cursor-pointer accent-accent"
              />
              <span className="tabular-nums w-12 text-right text-[13px] text-ink-secondary">
                {Math.round(zoom * 100)}%
              </span>
            </label>

            <label className="grid grid-cols-[68px_minmax(0,1fr)_auto] items-center gap-3 text-[13px] font-medium text-ink">
              <span>가로 위치</span>
              <input
                type="range"
                min="0"
                max="100"
                value={horizontal}
                disabled={Boolean(busy)}
                onChange={(event) => setHorizontal(Number(event.currentTarget.value))}
                className="w-full cursor-pointer accent-accent"
              />
              <span className="tabular-nums w-12 text-right text-[13px] text-ink-secondary">
                {horizontal}%
              </span>
            </label>

            <label className="grid grid-cols-[68px_minmax(0,1fr)_auto] items-center gap-3 text-[13px] font-medium text-ink">
              <span>세로 위치</span>
              <input
                type="range"
                min="0"
                max="100"
                value={vertical}
                disabled={Boolean(busy)}
                onChange={(event) => setVertical(Number(event.currentTarget.value))}
                className="w-full cursor-pointer accent-accent"
              />
              <span className="tabular-nums w-12 text-right text-[13px] text-ink-secondary">
                {vertical}%
              </span>
            </label>
          </div>

          <p className="tabular-nums text-[13px] text-ink-secondary">
            JPG, PNG, WebP 또는 이 기기에서 열 수 있는 HEIC · 최대 5MB
          </p>

          {issue && (
            <p className="text-[13px] font-medium text-negative break-words" role="alert">
              {issue}
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={Boolean(busy)}
              onClick={closeEditor}
            >
              취소
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={Boolean(busy)}
              onClick={savePhoto}
            >
              {busy === "save" ? "저장 중…" : "사진 저장"}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={removing}
        busy={busy === "remove"}
        onOpenChange={(open) => {
          if (!open && !busy) closeEditor()
        }}
        onCloseAutoFocus={restoreToRemoveOrOpener}
        title="프로필 사진을 삭제할까요?"
        description="그룹과 내 계정에서 사진 대신 표시 이름의 첫 글자가 보여요."
      >
        {issue && (
          <p className="text-[13px] font-medium text-negative break-words" role="alert">
            {issue}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={Boolean(busy)}
            onClick={closeEditor}
          >
            취소
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={Boolean(busy)}
            onClick={deletePhoto}
          >
            {busy === "remove" ? "삭제 중…" : "사진 삭제"}
          </Button>
        </div>
      </Modal>
    </div>
  )
}
