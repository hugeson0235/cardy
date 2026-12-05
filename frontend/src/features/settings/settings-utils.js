import { useSyncExternalStore } from "react"
import { dateLabel } from "../../core/client.js"
import { TOKEN_PATTERN } from "../../core/navigation.js"

export const AVATAR_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024
export const AVATAR_DIMENSIONS = 320
export const ACCOUNT_DELETE_PHRASE = "계정 삭제"

const ALLOWED_AVATAR_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
])
const ALLOWED_AVATAR_EXT = /\.(?:jpe?g|png|webp|heic|heif)$/i

/**
 * Validate avatar upload candidate file size (<= 5MB) and supported image type before loading.
 */
export function validateAvatarFile(file) {
  if (!file) {
    return { ok: false, error: "사진 파일을 선택해 주세요." }
  }
  const mime = String(file.type || "").split(";", 1)[0].trim().toLowerCase()
  const name = String(file.name || "")
  const typeAllowed = mime ? ALLOWED_AVATAR_MIME.has(mime) : ALLOWED_AVATAR_EXT.test(name)
  if (!typeAllowed) {
    return {
      ok: false,
      error: "JPG, PNG, WebP 또는 이 기기에서 열 수 있는 HEIC 사진만 선택할 수 있어요.",
    }
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, error: "열 수 있는 사진 파일을 선택해 주세요." }
  }
  if (file.size > MAX_AVATAR_BYTES) {
    return {
      ok: false,
      error: "사진이 5MB를 넘어요. 파일 크기를 줄인 뒤 다시 선택해 주세요.",
    }
  }
  return { ok: true, error: "" }
}

/**
 * Return whether the confirmation input matches the exact literal phrase `"계정 삭제"`.
 */
export function isDeleteConfirmationValid(confirmation) {
  return confirmation === ACCOUNT_DELETE_PHRASE
}

/**
 * Validate password presence and exact deletion confirmation phrase before submitting DELETE /account.
 */
export function validateAccountDeleteInput({ password, confirmation }) {
  if (!String(password || "")) {
    return { ok: false, error: "현재 비밀번호를 입력해 주세요." }
  }
  if (!isDeleteConfirmationValid(confirmation)) {
    return { ok: false, error: "계정 삭제를 확인하는 문구를 정확히 입력해 주세요." }
  }
  return { ok: true, error: "" }
}

/**
 * Format an email-change expiration Unix timestamp (seconds) in KST.
 */
export function formatEmailDeadline(epochSeconds) {
  if (!Number.isFinite(epochSeconds) || epochSeconds <= 0) return ""
  return dateLabel(new Date(epochSeconds * 1000).toISOString(), {
    hour: "numeric",
    minute: "2-digit",
  })
}

/**
 * Gate the 2-second `/account/email` delivery poll on active sending state, visible document, and idle request.
 */
export function shouldPollEmailStatus(status, docVisible, inFlight = false) {
  return Boolean(status?.sending) && Boolean(docVisible) && !inFlight
}

const EXACT_JSON_MEDIA_TYPE =
  /^application\/json(?:\s*;\s*[!#$%&'*+.^_`|~0-9A-Za-z-]+\s*=\s*(?:[!#$%&'*+.^_`|~0-9A-Za-z-]+|"[^"\\]*(?:\\.[^"\\]*)*"))*\s*$/i

/**
 * Return whether a Content-Type header represents a single exact `application/json` media type.
 */
export function isExactJsonContentType(contentType) {
  const raw = String(contentType || "").trim()
  if (!raw || raw.includes(",")) return false
  return EXACT_JSON_MEDIA_TYPE.test(raw)
}

const UPLOADABLE_AVATAR_MIME = new Set(["image/webp", "image/png", "image/jpeg"])

/**
 * Extract the normalized lowercase MIME type from a Blob/File `type` string.
 */
export function avatarBlobMimeType(blob) {
  return String(blob?.type || "").split(";", 1)[0].trim().toLowerCase()
}

/**
 * Return whether an encoded canvas Blob is a non-empty `image/webp` payload.
 */
export function isWebpBlob(blob) {
  if (!blob || !Number.isFinite(blob.size) || blob.size <= 0) return false
  return avatarBlobMimeType(blob) === "image/webp"
}

/**
 * Return whether an encoded canvas Blob is a non-empty `image/webp`, `image/png`, or `image/jpeg` payload
 * supported by `PUT /api/auth/avatar` (including Safari/iOS PNG fallback).
 */
export function isSupportedAvatarUploadBlob(blob) {
  if (!blob || !Number.isFinite(blob.size) || blob.size <= 0) return false
  return UPLOADABLE_AVATAR_MIME.has(avatarBlobMimeType(blob))
}

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve) => {
    if (!canvas || typeof canvas.toBlob !== "function") {
      resolve(null)
      return
    }
    try {
      canvas.toBlob(resolve, mimeType, quality)
    } catch {
      resolve(null)
    }
  })
}

/**
 * Encode an avatar canvas as WebP (0.88), falling back cleanly when Safari returns PNG or null.
 */
export async function encodeAvatarUploadBlob(canvas) {
  const firstAttempt = await canvasToBlob(canvas, "image/webp", 0.88)
  if (isSupportedAvatarUploadBlob(firstAttempt)) {
    return firstAttempt
  }
  const pngFallback = await canvasToBlob(canvas, "image/png")
  if (isSupportedAvatarUploadBlob(pngFallback)) {
    return pngFallback
  }
  return null
}

/**
 * Validate `/settings/email/{token}` token structure before issuing `/account/email/preview`.
 */
export function resolveEmailTokenState(emailToken) {
  const hasToken = Boolean(emailToken)
  const isValid = !hasToken || TOKEN_PATTERN.test(emailToken)
  return {
    hasToken,
    isValid,
    error: isValid
      ? null
      : {
          status: 410,
          message: "확인 링크를 사용할 수 없어요. 내 계정에서 이메일 변경을 다시 요청해 주세요.",
        },
  }
}

/**
 * Derive mutually exclusive dialog flags so request and cancel modals never mount over an active token route.
 */
export function getEmailModalFlags({ emailToken, editor, canceling }) {
  const confirmation = Boolean(emailToken)
  return {
    confirmation,
    requestOpen: Boolean(editor && !confirmation),
    cancelOpen: Boolean(canceling && !confirmation),
  }
}

function subscribeVisibility(callback) {
  if (typeof document === "undefined") return () => {}
  document.addEventListener("visibilitychange", callback)
  return () => document.removeEventListener("visibilitychange", callback)
}

function getVisibilitySnapshot() {
  return typeof document === "undefined" ? true : !document.hidden
}

function getVisibilityServerSnapshot() {
  return true
}

/**
 * Subscribe to `document.hidden` via `useSyncExternalStore` with an SSR-safe snapshot.
 */
export function useDocumentVisible() {
  return useSyncExternalStore(subscribeVisibility, getVisibilitySnapshot, getVisibilityServerSnapshot)
}
