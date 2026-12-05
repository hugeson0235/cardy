import assert from "node:assert/strict"
import test from "node:test"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import {
  ACCOUNT_DELETE_PHRASE,
  MAX_AVATAR_BYTES,
  avatarBlobMimeType,
  encodeAvatarUploadBlob,
  formatEmailDeadline,
  getEmailModalFlags,
  isDeleteConfirmationValid,
  isExactJsonContentType,
  isSupportedAvatarUploadBlob,
  isWebpBlob,
  resolveEmailTokenState,
  shouldPollEmailStatus,
  useDocumentVisible,
  validateAccountDeleteInput,
  validateAvatarFile,
} from "./settings-utils.js"

test("validateAvatarFile enforces 5MB size limit and supported image types", () => {
  assert.equal(validateAvatarFile(null).ok, false)
  assert.equal(validateAvatarFile({ size: 0, type: "image/png", name: "empty.png" }).ok, false)
  assert.equal(
    validateAvatarFile({ size: MAX_AVATAR_BYTES + 1, type: "image/jpeg", name: "big.jpg" }).ok,
    false,
  )
  assert.equal(
    validateAvatarFile({ size: MAX_AVATAR_BYTES, type: "image/jpeg", name: "ok.jpg" }).ok,
    true,
  )
  assert.equal(
    validateAvatarFile({ size: 1024, type: "image/png", name: "ok.png" }).ok,
    true,
  )
  assert.equal(
    validateAvatarFile({ size: 1024, type: "image/webp", name: "ok.webp" }).ok,
    true,
  )
  assert.equal(
    validateAvatarFile({ size: 1024, type: "image/heic", name: "photo.heic" }).ok,
    true,
  )
  assert.equal(
    validateAvatarFile({ size: 1024, type: "", name: "photo.HEIF" }).ok,
    true,
  )

  // Reject non-raster / unsafe / unsupported mime or extension
  assert.equal(
    validateAvatarFile({ size: 1024, type: "image/svg+xml", name: "bad.svg" }).ok,
    false,
  )
  assert.equal(
    validateAvatarFile({ size: 1024, type: "application/pdf", name: "doc.pdf" }).ok,
    false,
  )
  assert.equal(
    validateAvatarFile({ size: 1024, type: "image/gif", name: "anim.gif" }).ok,
    false,
  )
  assert.equal(
    validateAvatarFile({ size: 1024, type: "", name: "notes.txt" }).ok,
    false,
  )
})

test("account deletion guards require password and exact literal confirmation phrase", () => {
  assert.equal(ACCOUNT_DELETE_PHRASE, "계정 삭제")
  assert.equal(isDeleteConfirmationValid("계정 삭제"), true)
  assert.equal(isDeleteConfirmationValid("계정삭제"), false)
  assert.equal(isDeleteConfirmationValid(" 계정 삭제 "), false)
  assert.equal(isDeleteConfirmationValid(""), false)

  assert.equal(validateAccountDeleteInput({ password: "", confirmation: "계정 삭제" }).ok, false)
  assert.equal(validateAccountDeleteInput({ password: "secret", confirmation: "계정삭제" }).ok, false)
  assert.equal(validateAccountDeleteInput({ password: "secret", confirmation: "계정 삭제" }).ok, true)
})

test("formatEmailDeadline formats valid epoch timestamps in KST and rejects invalid values", () => {
  const formatted = formatEmailDeadline(1796515200)
  assert.equal(typeof formatted, "string")
  assert.ok(formatted.length > 0)
  assert.equal(formatEmailDeadline(null), "")
  assert.equal(formatEmailDeadline(Number.NaN), "")
})

test("shouldPollEmailStatus gates 2s polling strictly on status.sending, visible document, and idle request", () => {
  assert.equal(shouldPollEmailStatus({ sending: true }, true), true)
  assert.equal(shouldPollEmailStatus({ sending: true }, true, false), true)
  assert.equal(shouldPollEmailStatus({ sending: true }, true, true), false)
  assert.equal(shouldPollEmailStatus({ sending: true }, false), false)
  assert.equal(shouldPollEmailStatus({ sending: false }, true), false)
  assert.equal(shouldPollEmailStatus(null, true), false)
})

test("isExactJsonContentType matches only single exact application/json media type and rejects combined headers", () => {
  assert.equal(isExactJsonContentType("application/json"), true)
  assert.equal(isExactJsonContentType("application/json; charset=utf-8"), true)
  assert.equal(isExactJsonContentType('APPLICATION/JSON ; charset="UTF-8"'), true)
  assert.equal(isExactJsonContentType("application/json; charset=utf-8, text/html"), false)
  assert.equal(isExactJsonContentType("text/html, application/json"), false)
  assert.equal(isExactJsonContentType("application/json, application/json"), false)
  assert.equal(isExactJsonContentType("application/json;"), false)
  assert.equal(isExactJsonContentType("text/html; x=application/json"), false)
  assert.equal(isExactJsonContentType("application/json+ld"), false)
  assert.equal(isExactJsonContentType("application/ld+json"), false)
  assert.equal(isExactJsonContentType(""), false)
  assert.equal(isExactJsonContentType(null), false)
})

test("isWebpBlob accepts non-empty image/webp blobs and rejects PNG, empty, or missing blobs", () => {
  assert.equal(isWebpBlob({ type: "image/webp", size: 100 }), true)
  assert.equal(isWebpBlob({ type: "IMAGE/WEBP; charset=binary", size: 256 }), true)
  assert.equal(isWebpBlob({ type: "image/png", size: 100 }), false)
  assert.equal(isWebpBlob({ type: "image/webp", size: 0 }), false)
  assert.equal(isWebpBlob({ type: "", size: 100 }), false)
  assert.equal(isWebpBlob(null), false)
})

test("useDocumentVisible renders SSR-safe true snapshot without document", () => {
  function Probe() {
    const visible = useDocumentVisible()
    return React.createElement("span", null, String(visible))
  }
  const html = renderToStaticMarkup(React.createElement(Probe))
  assert.equal(html, "<span>true</span>")
})

test("isSupportedAvatarUploadBlob accepts WebP, PNG, and JPEG and rejects empty or unsupported blobs", () => {
  assert.equal(isSupportedAvatarUploadBlob({ type: "image/webp", size: 100 }), true)
  assert.equal(isSupportedAvatarUploadBlob({ type: "image/png", size: 100 }), true)
  assert.equal(isSupportedAvatarUploadBlob({ type: "IMAGE/JPEG; charset=binary", size: 256 }), true)
  assert.equal(avatarBlobMimeType({ type: "IMAGE/PNG; charset=binary" }), "image/png")

  assert.equal(isSupportedAvatarUploadBlob({ type: "image/gif", size: 100 }), false)
  assert.equal(isSupportedAvatarUploadBlob({ type: "image/svg+xml", size: 100 }), false)
  assert.equal(isSupportedAvatarUploadBlob({ type: "image/png", size: 0 }), false)
  assert.equal(isSupportedAvatarUploadBlob(null), false)
})

test("encodeAvatarUploadBlob uses WebP first, accepts Safari PNG fallback, and falls back to explicit PNG when WebP returns null", async () => {
  // 1. Standard WebP browser
  const webpCalls = []
  const webpBlob = { type: "image/webp", size: 120 }
  const outWebp = await encodeAvatarUploadBlob({
    toBlob(cb, mime, quality) {
      webpCalls.push([mime, quality])
      cb(webpBlob)
    },
  })
  assert.equal(outWebp, webpBlob)
  assert.deepEqual(webpCalls, [["image/webp", 0.88]])

  // 2. Safari returning image/png directly from toBlob(..., "image/webp")
  const safariCalls = []
  const safariPng = { type: "image/png", size: 180 }
  const outSafari = await encodeAvatarUploadBlob({
    toBlob(cb, mime, quality) {
      safariCalls.push([mime, quality])
      cb(safariPng)
    },
  })
  assert.equal(outSafari, safariPng)
  assert.deepEqual(safariCalls, [["image/webp", 0.88]])

  // 3. Browser returning null for WebP -> falls back to image/png
  const nullWebpCalls = []
  const explicitPng = { type: "image/png", size: 210 }
  const outFallback = await encodeAvatarUploadBlob({
    toBlob(cb, mime, quality) {
      nullWebpCalls.push([mime, quality])
      cb(mime === "image/webp" ? null : explicitPng)
    },
  })
  assert.equal(outFallback, explicitPng)
  assert.deepEqual(nullWebpCalls, [
    ["image/webp", 0.88],
    ["image/png", undefined],
  ])

  // 4. Both null -> returns null cleanly
  const failed = await encodeAvatarUploadBlob({ toBlob: (cb) => cb(null) })
  assert.equal(failed, null)
})

test("resolveEmailTokenState and getEmailModalFlags reject malformed tokens and keep modals mutually exclusive", () => {
  const validToken = "A".repeat(43)
  assert.deepEqual(resolveEmailTokenState(undefined), { hasToken: false, isValid: true, error: null })
  assert.deepEqual(resolveEmailTokenState(validToken), { hasToken: true, isValid: true, error: null })
  const malformed = resolveEmailTokenState("bad")
  assert.equal(malformed.hasToken, true)
  assert.equal(malformed.isValid, false)
  assert.ok(malformed.error?.message)

  assert.deepEqual(getEmailModalFlags({ emailToken: "", editor: true, canceling: { email: "a@b.c" } }), {
    confirmation: false,
    requestOpen: true,
    cancelOpen: true,
  })
  assert.deepEqual(getEmailModalFlags({ emailToken: validToken, editor: true, canceling: { email: "a@b.c" } }), {
    confirmation: true,
    requestOpen: false,
    cancelOpen: false,
  })
})
