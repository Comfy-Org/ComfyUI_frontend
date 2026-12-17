import { useIntervalFn, useTimestamp } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'

import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'

import {
  DEFAULT_SETTINGS,
  FAIL_AT,
  PUBLISH_PROTOTYPE_KEY,
  buildView
} from '@/platform/workflow/publish/publishPrototype'
import type {
  BuildView,
  PublishPhase,
  PublishPrototypeSettings
} from '@/platform/workflow/publish/publishPrototype'

interface PendingInvite {
  email: string
  sentAt: number
}

interface PublishRun {
  phase: PublishPhase
  startedAt: number
  shareLocally: boolean
  invites: PendingInvite[]
}

const IDLE_RUN: PublishRun = {
  phase: 'idle',
  startedAt: 0,
  shareLocally: false,
  invites: []
}

export const usePublishPrototypeStore = defineStore('publishPrototype', () => {
  const settings = ref<PublishPrototypeSettings>({ ...DEFAULT_SETTINGS })
  const settingsRestored = ref(false)
  const run = useSafeLocalStorage<PublishRun>(
    `${PUBLISH_PROTOTYPE_KEY}.run`,
    { ...IDLE_RUN },
    { mergeDefaults: true }
  )
  const {
    timestamp: now,
    pause: pauseClock,
    resume: resumeClock
  } = useTimestamp({ interval: 250, controls: true })

  const invites = computed(() =>
    Array.isArray(run.value.invites) ? run.value.invites : []
  )

  const view = computed<BuildView>(() => {
    const failedAt = FAIL_AT * settings.value.buildSeconds * 1000
    const elapsedMs = now.value - run.value.startedAt
    return buildView({
      elapsedMs:
        run.value.phase === 'failed'
          ? Math.max(elapsedMs, failedAt)
          : elapsedMs,
      buildSeconds: settings.value.buildSeconds,
      fails: settings.value.failBuild || run.value.phase === 'failed'
    })
  })

  const phase = computed<PublishPhase>(() => {
    if (run.value.phase !== 'building') return run.value.phase
    if (!settingsRestored.value) return 'building'
    if (view.value.failed) return 'failed'
    return view.value.finished ? 'ready' : 'building'
  })

  const { pause, resume } = useIntervalFn(
    () => {
      if (
        settingsRestored.value &&
        run.value.phase === 'building' &&
        phase.value !== 'building'
      ) {
        run.value = { ...run.value, phase: phase.value }
      }
    },
    250,
    { immediate: false }
  )

  watch(
    () => run.value.phase,
    (current) => {
      if (current === 'building') {
        resume()
        resumeClock()
      } else {
        pause()
        pauseClock()
      }
    },
    { immediate: true }
  )

  function publish(shareLocally: boolean) {
    run.value = {
      ...run.value,
      phase: 'building',
      startedAt: Date.now(),
      shareLocally
    }
  }

  function jumpTo(target: PublishPhase, fraction = 0.35) {
    if (target === 'building') {
      run.value = {
        ...run.value,
        phase: 'building',
        startedAt: Date.now() - fraction * settings.value.buildSeconds * 1000
      }
      return
    }
    run.value = {
      ...run.value,
      phase: target,
      startedAt: Date.now() - settings.value.buildSeconds * 1000
    }
  }

  function reset() {
    run.value = { ...IDLE_RUN }
  }

  function sendInvites(emails: string[]) {
    const known = new Set(invites.value.map((invite) => invite.email))
    const fresh = [
      ...new Set(emails.map((email) => email.trim().toLowerCase()))
    ]
      .filter((email) => !known.has(email))
      .map((email) => ({ email, sentAt: Date.now() }))
    run.value = { ...run.value, invites: [...invites.value, ...fresh] }
  }

  function removeInvite(email: string) {
    run.value = {
      ...run.value,
      invites: invites.value.filter((invite) => invite.email !== email)
    }
  }

  return {
    settings,
    settingsRestored,
    run,
    invites,
    view,
    phase,
    publish,
    jumpTo,
    reset,
    sendInvites,
    removeInvite
  }
})
