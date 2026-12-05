import { AccountRemoval } from "./AccountRemoval.jsx"
import { AvatarCropper } from "./AvatarCropper.jsx"
import { EmailChangeSection } from "./EmailChangeSection.jsx"
import { SettingsPage } from "./SettingsPage.jsx"

export { AccountRemoval, AvatarCropper, EmailChangeSection, SettingsPage }

/**
 * Account-scoped Settings entry point keyed by `user?.id` so account switches reset drafts and modals synchronously.
 */
export function Settings(props) {
  return <SettingsPage key={props.user?.id ?? ""} {...props} />
}

export default Settings
