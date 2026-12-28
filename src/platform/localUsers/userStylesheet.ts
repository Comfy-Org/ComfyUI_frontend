import { reportError } from '@comfyorg/telemetry/reportError'

import { api } from '@/scripts/api'

export const USER_STYLESHEET_ID = 'comfy-user-stylesheet'

type UserStylesheetLoadFailure = {
  cause: unknown
  status?: number
}

let latestLoad = 0

function reportLoadFailure({ cause, status }: UserStylesheetLoadFailure): void {
  reportError(cause, {
    errorType: 'failure_loading_user_stylesheet',
    surface: 'platform',
    level: 'warning',
    tags: { status },
  })
}

async function fetchUserStylesheet(): Promise<string | undefined> {
  try {
    const res = await api.getUserData('user.css')
    if (res.status === 404) return undefined
    if (res.status !== 200) {
      reportLoadFailure({
        cause: `Unexpected user.css response: ${res.status}`,
        status: res.status,
      })
      return undefined
    }
    return await res.text()
  } catch (error) {
    reportLoadFailure({ cause: error })
    return undefined
  }
}

function installStylesheet(element: HTMLElement | undefined): void {
  document.getElementById(USER_STYLESHEET_ID)?.remove()
  if (!element) return

  element.id = USER_STYLESHEET_ID
  const legacyLink = document.head.querySelector('link[href="user.css"]')
  if (legacyLink) legacyLink.after(element)
  else document.head.prepend(element)
}

function stylesheetLink(): HTMLLinkElement {
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = api.apiURL('/userdata/user.css')
  return link
}

function inlineStylesheet(css: string): HTMLStyleElement {
  const style = document.createElement('style')
  style.textContent = css
  return style
}

/** Loads the selected user's `user.css` from their userdata directory. */
export async function loadUserStylesheet({
  multiUser,
}: {
  multiUser: boolean
}): Promise<void> {
  const load = ++latestLoad
  if (!multiUser) {
    installStylesheet(stylesheetLink())
    return
  }

  installStylesheet(undefined)
  const css = await fetchUserStylesheet()
  if (load !== latestLoad) return
  installStylesheet(css === undefined ? undefined : inlineStylesheet(css))
}
