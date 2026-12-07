import { ref } from 'vue'

import {
  guestReturnPending,
  isSignedOutPreview
} from '@/platform/cloud/signedOutPreview/signedOutPreview'

const SPLASH_ID = 'splash-loader'
const APP_ID = 'vue-app'
const SPLASH_CAP_MS = 8_000
const REVEAL_FADE_MS = 200
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

let splash = document.getElementById(SPLASH_ID)
let held = false
let cap: ReturnType<typeof setTimeout> | undefined
let leaving: ReturnType<typeof setTimeout> | undefined
const sharedAppVisit = ref(false)

export function cameThroughSharedApp(): boolean {
  return sharedAppVisit.value
}

function showSplash() {
  clearTimeout(leaving)
  document.getElementById(APP_ID)?.classList.remove('app-reveal')
  const shown = document.getElementById(SPLASH_ID)
  if (shown) splash = shown
  else if (splash) document.body.prepend(splash)
  splash?.classList.remove('splash-leaving')
}

function fadeOutSplash(shown: HTMLElement) {
  if (window.matchMedia(REDUCED_MOTION).matches) {
    shown.remove()
    return
  }
  const app = document.getElementById(APP_ID)
  app?.classList.add('app-reveal')
  shown.classList.add('splash-leaving')
  leaving = setTimeout(() => {
    shown.remove()
    app?.classList.remove('app-reveal')
  }, REVEAL_FADE_MS)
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
  const shown = document.getElementById(SPLASH_ID)
  if (shown) fadeOutSplash(shown)
}
