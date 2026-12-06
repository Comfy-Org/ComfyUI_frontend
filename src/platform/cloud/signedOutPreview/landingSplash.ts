import { ref } from 'vue'

import {
  guestReturnPending,
  isSignedOutPreview
} from '@/platform/cloud/signedOutPreview/signedOutPreview'

const SPLASH_ID = 'splash-loader'
const SPLASH_CAP_MS = 8_000

let splash = document.getElementById(SPLASH_ID)
let held = false
let cap: ReturnType<typeof setTimeout> | undefined
const sharedAppVisit = ref(false)

export function cameThroughSharedApp(): boolean {
  return sharedAppVisit.value
}

function showSplash() {
  const shown = document.getElementById(SPLASH_ID)
  if (shown) splash = shown
  else if (splash) document.body.prepend(splash)
}

export function holdSplashForLanding(): boolean {
  if (held) return true
  if (!isSignedOutPreview() && !guestReturnPending()) return false
  held = true
  sharedAppVisit.value = true
  showSplash()
  cap = setTimeout(releaseSplash, SPLASH_CAP_MS)
  return true
}

export function splashHeldForLanding(): boolean {
  return held
}

export function releaseSplash() {
  if (!held) return
  held = false
  clearTimeout(cap)
  document.getElementById(SPLASH_ID)?.remove()
}
