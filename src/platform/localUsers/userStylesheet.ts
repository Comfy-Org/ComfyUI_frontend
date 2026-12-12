import { reportError } from '@comfyorg/telemetry/reportError'

import { api } from '@/scripts/api'

export const USER_STYLESHEET_ID = 'comfy-user-stylesheet'

function reportLoadFailure(cause: unknown, status?: number): void {
  reportError(cause, {
    errorType: 'user_stylesheet_load_failed',
    surface: 'platform',
    level: 'warning',
    tags: { status }
  })
}

async function fetchUserStylesheet(): Promise<string | undefined> {
  try {
    const res = await api.getUserData('user.css')
    if (res.status === 404) return undefined
    if (res.status !== 200) {
      reportLoadFailure(
        `Unexpected user.css response: ${res.status}`,
        res.status
      )
      return undefined
    }
    return await res.text()
  } catch (error) {
    reportLoadFailure(error)
    return undefined
  }
}

/** Loads the selected user's `user.css` from their userdata directory. */
export async function loadUserStylesheet(): Promise<void> {
  const css = await fetchUserStylesheet()
  if (css === undefined) return

  document.getElementById(USER_STYLESHEET_ID)?.remove()
  const style = document.createElement('style')
  style.id = USER_STYLESHEET_ID
  style.textContent = css
  // Keep the old cascade: after the legacy /user.css link, before app styles.
  const legacyLink = document.head.querySelector('link[href="user.css"]')
  if (legacyLink) legacyLink.after(style)
  else document.head.prepend(style)
}
