<template>
  <DialRoot position="bottom-left" production-enabled />
</template>

<script setup lang="ts">
import { DialRoot, useDialKitController } from 'dialkit/vue'
import 'dialkit/styles.css'
import { watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  BUTTON_ICONS,
  BUTTON_VARIANTS,
  DEFAULT_SETTINGS,
  HANDOFFS,
  POPOVER_STYLES,
  PROGRESS_STYLES,
  oneOf
} from '@/platform/workflow/publish/publishPrototype'
import type { PublishPhase } from '@/platform/workflow/publish/publishPrototype'
import { usePublishPrototypeStore } from '@/platform/workflow/publish/stores/publishPrototypeStore'

const store = usePublishPrototypeStore()
const { t } = useI18n()

function options(values: readonly string[], group: string) {
  return values.map((value) => ({
    value,
    label: t(`publishPrototype.overlay.${group}.${value}`)
  }))
}

function stateAction(phase: PublishPhase) {
  return {
    type: 'action' as const,
    label: t(`publishPrototype.overlay.states.${phase}`)
  }
}

const config = {
  button: {
    type: 'select' as const,
    options: options(BUTTON_VARIANTS, 'variants'),
    default: DEFAULT_SETTINGS.variant
  },
  progress: {
    type: 'select' as const,
    options: options(PROGRESS_STYLES, 'progressStyles'),
    default: DEFAULT_SETTINGS.progress
  },
  popover: {
    type: 'select' as const,
    options: options(POPOVER_STYLES, 'popoverStyles'),
    default: DEFAULT_SETTINGS.popover
  },
  icon: {
    type: 'select' as const,
    options: options(BUTTON_ICONS, 'icons'),
    default: DEFAULT_SETTINGS.icon
  },
  clickOpens: {
    type: 'select' as const,
    options: options(HANDOFFS, 'handoffs'),
    default: DEFAULT_SETTINGS.handoff
  },
  state: {
    idle: stateAction('idle'),
    building: stateAction('building'),
    ready: stateAction('ready'),
    failed: stateAction('failed')
  },
  buildSeconds: [DEFAULT_SETTINGS.buildSeconds, 5, 180, 5] as [
    number,
    number,
    number,
    number
  ],
  workspace: { type: 'text' as const, default: DEFAULT_SETTINGS.workspaceName },
  freeWorkspace: DEFAULT_SETTINGS.freeWorkspace,
  failBuild: DEFAULT_SETTINGS.failBuild,
  labels: {
    _collapsed: true,
    publish: {
      type: 'text' as const,
      default: '',
      placeholder: t('publishPrototype.publish')
    },
    gettingReady: {
      type: 'text' as const,
      default: '',
      placeholder: t('publishPrototype.gettingReady')
    },
    invite: {
      type: 'text' as const,
      default: '',
      placeholder: t('publishPrototype.inviteTeammates')
    }
  }
}

const STATE_ACTIONS: Record<string, PublishPhase> = {
  'state.idle': 'idle',
  'state.building': 'building',
  'state.ready': 'ready',
  'state.failed': 'failed'
}

const dial = useDialKitController(t('publishPrototype.overlay.title'), config, {
  id: 'comfy-publish-prototype',
  persist: true,
  onAction(path) {
    const phase = STATE_ACTIONS[path]
    if (!phase) return
    if (phase === 'idle') store.reset()
    else store.jumpTo(phase)
  }
})

watch(
  dial.values,
  (values) => {
    store.settings = {
      variant: oneOf(BUTTON_VARIANTS, values.button, DEFAULT_SETTINGS.variant),
      progress: oneOf(
        PROGRESS_STYLES,
        values.progress,
        DEFAULT_SETTINGS.progress
      ),
      popover: oneOf(POPOVER_STYLES, values.popover, DEFAULT_SETTINGS.popover),
      icon: oneOf(BUTTON_ICONS, values.icon, DEFAULT_SETTINGS.icon),
      handoff: oneOf(HANDOFFS, values.clickOpens, DEFAULT_SETTINGS.handoff),
      buildSeconds: values.buildSeconds,
      workspaceName: values.workspace,
      freeWorkspace: values.freeWorkspace,
      failBuild: values.failBuild,
      idleLabel: values.labels.publish,
      busyLabel: values.labels.gettingReady,
      readyLabel: values.labels.invite
    }
    store.settingsRestored = true
  },
  { immediate: true }
)
</script>
