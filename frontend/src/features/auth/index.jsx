import { useState } from "react"
import { buttonVariants } from "../../ui/Button.jsx"
import { cn } from "../../ui/cn.js"
import { AuthLink, AuthShell } from "./AuthShell.jsx"
import { CredentialsForm } from "./CredentialsForm.jsx"
import { PublicHelp, ServicePolicy } from "./LegalAndHelp.jsx"
import { RecoveryForm } from "./RecoveryForm.jsx"
import { Verification } from "./VerificationView.jsx"
import { authTarget, buildAuthContext, resolveAuthFallback } from "./auth-utils.js"

export { PublicHelp, Verification }

/**
 * Auth, password recovery, legal, and help surface router preserving exact query/token context.
 */
export default function Account({
  path = "/login",
  search,
  user,
  navigate,
  onAuth,
  invitation,
  verificationToken,
  onReset,
}) {
  const [email, setEmail] = useState("")
  const resetToken = path.match(/^\/reset\/([^/]+)$/)?.[1]
  const { create, next, context, topic } = buildAuthContext({
    path,
    search,
    invitation,
    verificationToken,
  })
  const target = (to) => authTarget(to, { invitation, verificationToken, next: context.next })

  const content =
    path === "/privacy" || path === "/terms" ? (
      <ServicePolicy path={path} help={authTarget("/help", context)} navigate={navigate} />
    ) : path === "/help" ? (
      <PublicHelp email={email || user?.email} cards={topic === "cards"} />
    ) : path === "/forgot" || path === "/reset" || resetToken ? (
      <RecoveryForm
        key={resetToken || path}
        resetToken={resetToken || (path === "/reset" ? "invalid" : undefined)}
        email={email}
        setEmail={setEmail}
        login={target("/login")}
        forgot={target("/forgot")}
        navigate={navigate}
        onReset={onReset}
      />
    ) : (
      <CredentialsForm
        key={create ? "register" : "login"}
        create={create}
        email={email}
        setEmail={setEmail}
        onAuth={onAuth}
        invitation={invitation}
        verificationToken={verificationToken}
        navigate={navigate}
        forgot={target("/forgot")}
        alternate={target(create ? "/login" : "/register")}
      />
    )

  const article = ["/privacy", "/terms", "/help"].includes(path)
  const fallback = resolveAuthFallback({
    user,
    next,
    topic,
    account: context.account,
    target,
  })

  return (
    <AuthShell navigate={navigate} context={context}>
      {content}
      {article && (
        <div className="mt-6">
          <AuthLink
            to={fallback}
            navigate={navigate}
            className={cn(buttonVariants({ variant: "secondary" }), "min-h-[44px] w-full")}
          >
            돌아가기
          </AuthLink>
        </div>
      )}
    </AuthShell>
  )
}
