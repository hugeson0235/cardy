import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { request } from "../../core/client.js"
import { Button } from "../../ui/Button.jsx"
import { cn } from "../../ui/cn.js"
import {
  AUTH_FIELD_CLASS,
  AUTH_LABEL_CLASS,
  AuthError,
  AuthHeading,
  AuthLink,
} from "./AuthShell.jsx"
import { focusHelpConfirmation } from "./auth-utils.js"

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect

/**
 * Privacy policy and terms of service articles preserving exact Korean legal text.
 */
export function ServicePolicy({ path, help, navigate }) {
  const privatePolicy = path === "/privacy"

  return (
    <>
      <AuthHeading>{privatePolicy ? "개인정보 처리방침" : "이용약관"}</AuthHeading>
      <div className="mt-5 grid gap-4 text-sm leading-[1.65] text-ink-secondary break-keep">
        {privatePolicy ? (
          <>
            <section className="grid gap-1.5">
              <h2 className="text-base font-semibold tracking-[-0.02em] text-ink">계정과 문의</h2>
              <p>
                로그인과 본인 확인에 이메일 주소와 비밀번호의 해시를 사용해요. 표시 이름과 프로필 사진은 참여 중인 그룹 구성원에게 보일 수 있어요. 문의할 때 제공한 회신 주소와 메시지는 문의 대응에 사용해요.
              </p>
            </section>
            <section className="grid gap-1.5">
              <h2 className="text-base font-semibold tracking-[-0.02em] text-ink">카드 연결과 거래</h2>
              <p>
                카드사 연결 시 금융 데이터 연동사 CODEF에 카드사 아이디와 암호화된 비밀번호를 보내요. Cardy는 연결 ID와 카드 조회 식별자를 암호화해 저장해요. 카드 등록이나 연결을 해제하면 새 수집이 중단되고 기존 거래는 계속 조회할 수 있어요.
              </p>
            </section>
            <section className="grid gap-1.5">
              <h2 className="text-base font-semibold tracking-[-0.02em] text-ink">자동 분류와 그룹 공유</h2>
              <p>
                자동 분류가 필요한 경우 Letsur에 정규화한 가맹점명과 거래 유형 정보를 보낼 수 있어요. 공유 범위 해석에는 입력한 문장과 등록 카드 이름, 내부 ID, 카드사 코드가 사용될 수 있어요. 확인한 공유 조건에 포함된 거래가 해당 그룹에 표시돼요.
              </p>
            </section>
          </>
        ) : (
          <>
            <section className="grid gap-1.5">
              <h2 className="text-base font-semibold tracking-[-0.02em] text-ink">Cardy 계정</h2>
              <p>
                Cardy는 개인의 카드 지출을 정리하고 사용자가 선택한 범위의 거래를 그룹과 공유하는 가계부예요. 본인이 사용할 수 있는 이메일과 카드사 계정을 연결해 주세요.
              </p>
            </section>
            <section className="grid gap-1.5">
              <h2 className="text-base font-semibold tracking-[-0.02em] text-ink">가계부 이용</h2>
              <p>
                조회 가능 기간과 거래 반영 시점은 카드사와 데이터 연동 상태에 따라 달라요. 승인과 취소를 확인할 때는 카드사의 실제 청구 내역을 함께 확인해 주세요.
              </p>
            </section>
            <section className="grid gap-1.5">
              <h2 className="text-base font-semibold tracking-[-0.02em] text-ink">그룹에 거래 공유</h2>
              <p>
                그룹에서 공유 범위를 확정하면 그 조건에 해당하는 거래를 그룹 구성원이 볼 수 있어요. 확정 전에는 공유될 거래와 필터 조건을 확인해 주세요.
              </p>
            </section>
          </>
        )}

        <p>
          계정과 서비스 이용에 관한 문의는{" "}
          <AuthLink
            to={help}
            navigate={navigate}
            data-inline-link=""
            className="font-semibold text-accent underline-offset-4 hover:underline"
          >
            도움말·문의
          </AuthLink>
          에서 접수할 수 있어요.
        </p>
      </div>
    </>
  )
}

/**
 * Public help and support request form backed by GET/POST /auth/help.
 */
export function PublicHelp({ email = "", cards = false }) {
  const [contact, setContact] = useState("")
  const [issue, setIssue] = useState("")
  const [reference, setReference] = useState("")
  const [busy, setBusy] = useState(false)
  const emailId = useId()
  const messageId = useId()
  const confirmationRef = useRef(null)

  useIsomorphicLayoutEffect(() => {
    focusHelpConfirmation({ reference, element: confirmationRef.current })
  }, [reference])

  useEffect(() => {
    const controller = new AbortController()
    request("/auth/help", { signal: controller.signal })
      .then((info) => {
        if (!controller.signal.aborted && info?.email) setContact(info.email)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  async function submit(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setBusy(true)
    setIssue("")
    try {
      const result = await request("/auth/help", {
        method: "POST",
        body: { email: fields.get("email"), message: fields.get("message") },
      })
      setReference(result.reference)
    } catch (error) {
      setIssue(error.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <AuthHeading>도움말·문의</AuthHeading>
      <p className="mt-2.5 text-sm leading-[1.6] text-ink-secondary break-keep">
        {cards
          ? "연결 화면에는 현재 지원되는 카드사만 표시돼요. 연결 오류가 계속되면 카드사 이름과 화면의 오류 메시지를 알려 주세요."
          : "가입, 계정 복구, 카드 연결이나 거래 공유에 관해 문의할 수 있어요."}
      </p>

      {contact && (
        <p className="mt-2 text-sm">
          <a
            href={`mailto:${contact}`}
            data-inline-link=""
            className="font-semibold text-accent underline-offset-4 hover:underline"
          >
            {contact}
          </a>
        </p>
      )}

      {reference ? (
        <div
          ref={confirmationRef}
          tabIndex={-1}
          role="status"
          className="mt-5 rounded-[var(--radius-control)] border border-positive/25 bg-positive-soft px-4 py-3.5 text-sm leading-[1.6] text-ink outline-none focus-visible:outline-2 focus-visible:outline-accent"
        >
          문의가 접수됐어요. 접수 번호는{" "}
          <strong className="font-semibold text-positive tabular-nums">{reference}</strong>예요.
        </div>
      ) : (
        <form onSubmit={submit} className="mt-6 grid gap-4">
          <div className={AUTH_LABEL_CLASS}>
            <label htmlFor={emailId}>답변 받을 이메일</label>
            <input
              id={emailId}
              className={AUTH_FIELD_CLASS}
              name="email"
              type="email"
              defaultValue={email}
              maxLength={320}
              autoComplete="email"
              required
            />
          </div>

          <div className={AUTH_LABEL_CLASS}>
            <label htmlFor={messageId}>문의 내용</label>
            <textarea
              id={messageId}
              className={cn(AUTH_FIELD_CLASS, "min-h-[108px] resize-y")}
              name="message"
              maxLength={2000}
              rows={4}
              placeholder="비밀번호나 전체 카드번호는 입력하지 마세요."
              required
            />
          </div>

          <AuthError message={issue} />

          <Button
            type="submit"
            variant="primary"
            disabled={busy}
            className="mt-1 min-h-[44px] w-full"
          >
            {busy ? "접수 중…" : "문의 보내기"}
          </Button>
        </form>
      )}
    </>
  )
}
