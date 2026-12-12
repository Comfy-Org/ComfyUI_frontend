import { api } from '@/scripts/api'

export const USER_STYLESHEET_ID = 'comfy-user-stylesheet'

/**
 * Loads the active user's `user.css` from their userdata directory.
 *
 * A static `<link>` cannot send the `Comfy-User` header, so a multi-user
 * server resolved it against a `default` user that may not exist (HTTP 500).
 * Fetching through the API sends the selected identity; single-user servers
 * answer the same request as before.
 */
export async function loadUserStylesheet(): Promise<void> {
  let css: string
  try {
    const res = await api.getUserData('user.css')
    if (res.status !== 200) return
    css = await res.text()
  } catch {
    return
  }

  document.getElementById(USER_STYLESHEET_ID)?.remove()
  const style = document.createElement('style')
  style.id = USER_STYLESHEET_ID
  style.textContent = css
  document.head.prepend(style)
}
