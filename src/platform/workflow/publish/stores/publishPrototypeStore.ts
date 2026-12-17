import { useIntervalFn, useTimestamp } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, watch } from 'vue'

import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'

import {
  DEFAULT_SETTINGS,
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
  const settings = useSafeLocalStorage<PublishPrototypeSettings>(
    `${PUBLISH_PROTOTYPE_KEY}.settings`,
    { ...DEFAULT_SETTINGS },
    { mergeDefaults: true }
  )
  const run = useSafeLocalStorage<PublishRun>(
    `${PUBLISH_PROTOTYPE_KEY}.run`,
    { ...IDLE_RUN },
    { mergeDefaults: true }
  )
  const overlayOpen = useSafeLocalStorage(
    `${PUBLISH_PROTOTYPE_KEY}.overlay`,
    true
  )
  const now = useTimestamp({ interval: 250 })

  const view = computed<BuildView>(() =>
    buildView({
      elapsedMs: now.value - run.value.startedAt,
      buildSeconds: settings.value.buildSeconds,
      fails: settings.value.failBuild || run.value.phase === 'failed'
    })
  )

  const phase = computed<PublishPhase>(() => {
    if (run.value.phase !== 'building') return run.value.phase
    if (view.value.failed) return 'failed'
    return view.value.finished ? 'ready' : 'building'
  })

  const { pause, resume } = useIntervalFn(
    () => {
      if (run.value.phase === 'building' && phase.value !== 'building') {
        run.value = { ...run.value, phase: phase.value }
      }
    },
    250,
    { immediate: false }
  )

  watch(
    () => run.value.phase,
    (current) => (current === 'building' ? resume() : pause()),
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

  function resetSettings() {
    settings.value = { ...DEFAULT_SETTINGS }
  }

  function sendInvites(emails: string[]) {
    const known = new Set(run.value.invites.map((invite) => invite.email))
    const fresh = emails
      .filter((email) => !known.has(email))
      .map((email) => ({ email, sentAt: Date.now() }))
    run.value = { ...run.value, invites: [...run.value.invites, ...fresh] }
  }

  function removeInvite(email: string) {
    run.value = {
      ...run.value,
      invites: run.value.invites.filter((invite) => invite.email !== email)
    }
  }

  return {
    settings,
    run,
    overlayOpen,
    view,
    phase,
    publish,
    jumpTo,
    reset,
    resetSettings,
    sendInvites,
    removeInvite
  }
})
