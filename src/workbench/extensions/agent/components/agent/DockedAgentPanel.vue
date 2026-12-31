<template>
  <Teleport to="body" :disabled="!isOverlay">
    <div
      v-if="docked"
      data-testid="docked-agent-panel"
      :data-dock-side="dockSide"
      role="complementary"
      :aria-label="t('agent.title')"
      :class="
        cn(
          'docked-agent-panel pointer-events-auto max-w-full shrink-0 overflow-hidden',
          dockLayout.anchor,
          isOverlay
            ? 'fixed inset-y-0 z-panel bg-background shadow-lg'
            : 'relative h-full',
          isOverlay && dockLayout.overlayEdge,
        )
      "
      :style="{ width: `${panelWidth}px` }"
    >
      <div
        v-if="!isOverlay"
        data-testid="agent-panel-resize-handle"
        :data-handle-side="dockLayout.handleSide"
        :class="
          cn(
            'absolute top-0 z-10 h-full w-[5px] cursor-col-resize transition-colors delay-300 duration-200 hover:bg-primary data-[resizing=true]:bg-primary',
            dockLayout.handleEdge,
          )
        "
        :data-resizing="isResizing"
        @pointerdown="onResizeStart"
        @lostpointercapture="isResizing = false"
      />
      <div
        data-testid="docked-agent-panel-shell"
        :class="
          cn(
            'size-full p-2',
            hasOpaqueNeighbor && 'border-border bg-background',
            hasOpaqueNeighbor && dockLayout.neighborBorder,
          )
        "
      >
        <div class="size-full overflow-hidden rounded-lg border">
          <AgentPanelLoadError v-if="mountFailed" :on-retry="retryMount" />
          <AgentPanelRoot
            v-else
            :key="mountAttempt"
            :proactive-assignment="proactiveAssignment"
          />
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useEventListener, useWindowSize } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import type { PropType } from 'vue'
import {
  computed,
  defineAsyncComponent,
  defineComponent,
  h,
  onBeforeUnmount,
  onErrorCaptured,
  ref,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'

import { useWorkspaceInsetRight } from '@/composables/useWorkspaceInset'
import { useProactiveGreetingAssignment } from '@/workbench/extensions/agent/composables/agent/useProactiveGreetingAssignment'
import { useAgentPanelRenderStore } from '@/workbench/extensions/agent/stores/agent/agentPanelRenderStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentRunModeStore } from '@/workbench/extensions/agent/stores/agent/agentRunModeStore'
import { settledAgentStorageScope } from '@/workbench/extensions/agent/utils/agentStorageScope'

import AgentPanelLoading from './AgentPanelLoading.vue'

const proactiveAssignment = useProactiveGreetingAssignment()
const { t } = useI18n()

const AgentPanelLoadError = defineComponent({
  name: 'AgentPanelLoadError',
  props: {
    onRetry: { type: Function as PropType<() => void>, default: undefined },
  },
  setup(props) {
    const { t } = useI18n()
    return () =>
      h('div', { class: 'size-full bg-background p-3' }, [
        h(
          'h2',
          { id: 'agent-panel-title', class: 'sr-only' },
          t('agent.title'),
        ),
        h('p', { class: 'text-sm text-foreground' }, t('agent.loadFailed')),
        props.onRetry &&
          h(
            Button,
            {
              class: 'mt-3',
              variant: 'secondary',
              size: 'sm',
              onClick: props.onRetry,
            },
            () => t('g.retry'),
          ),
      ])
  },
})

const agentPanelRenderStore = useAgentPanelRenderStore()
agentPanelRenderStore.reach('root_unresolved')

const AgentPanelRoot = defineAsyncComponent({
  loader: async () => {
    const panelRoot =
      await import('@/workbench/extensions/agent/AgentPanelRoot.vue')
    agentPanelRenderStore.reach('root_resolved_not_mounted')
    return panelRoot
  },
  loadingComponent: AgentPanelLoading,
  delay: 200,
  errorComponent: AgentPanelLoadError,
  onError: (error, _retry, fail) => {
    reportError(error, {
      surface: 'agent',
      errorType: 'agent_panel_load_failure',
    })
    fail()
  },
})

const mountAttempt = ref(0)
const mountFailed = ref(false)

onErrorCaptured((error) => {
  if (agentPanelRenderStore.progress !== 'root_resolved_not_mounted') return
  reportError(error, {
    surface: 'agent',
    errorType: 'failure_mounting_agent_panel',
  })
  mountFailed.value = true
  return false
})

function retryMount(): void {
  mountFailed.value = false
  mountAttempt.value++
}

const DOCK_SIDE_LAYOUT = {
  left: {
    anchor: '',
    overlayEdge: 'left-0',
    handleEdge: 'right-0',
    handleSide: 'right',
    neighborBorder: 'border-r',
  },
  right: {
    anchor: '[anchor-name:--docked-agent-panel]',
    overlayEdge: 'right-0',
    handleEdge: 'left-0',
    handleSide: 'left',
    neighborBorder: 'border-l',
  },
} as const

const { hasOpaqueNeighbor = false, dockSide = 'right' } = defineProps<{
  hasOpaqueNeighbor?: boolean
  dockSide?: 'left' | 'right'
}>()

const dockLayout = computed(() => DOCK_SIDE_LAYOUT[dockSide])

const agentPanelStore = useAgentPanelStore()
const {
  isVisible: docked,
  width,
  requestedWidth,
  isOverlay,
} = storeToRefs(agentPanelStore)
const { width: viewportWidth } = useWindowSize()
const panelWidth = computed(() =>
  Math.min(
    isOverlay.value ? requestedWidth.value : width.value,
    viewportWidth.value,
  ),
)
useWorkspaceInsetRight(() =>
  docked.value && !isOverlay.value && dockSide === 'right' ? width.value : 0,
)
const agentRunModeStore = useAgentRunModeStore()

watch(
  settledAgentStorageScope,
  (scope) => {
    if (scope === null) return
    void agentRunModeStore.load().catch((error: unknown) => {
      reportError(error, {
        surface: 'agent',
        errorType: 'agent_run_mode_load_failure',
      })
    })
  },
  { immediate: true, flush: 'sync' },
)

const isResizing = ref(false)
let resizeStartX = 0
let resizeStartWidth = 0

function onResizeStart(e: PointerEvent): void {
  isResizing.value = true
  resizeStartX = e.clientX
  resizeStartWidth = agentPanelStore.width
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  e.preventDefault()
}

useEventListener(document, 'pointermove', (e: PointerEvent) => {
  if (!isResizing.value) return
  const delta =
    dockSide === 'left' ? e.clientX - resizeStartX : resizeStartX - e.clientX
  const nextWidth = Math.min(
    resizeStartWidth + delta,
    agentPanelStore.maxDockedWidth,
  )
  if (nextWidth !== agentPanelStore.width) {
    agentPanelStore.setWidth(nextWidth)
  }
})

function stopResizing(): void {
  isResizing.value = false
}

useEventListener(document, 'pointerup', stopResizing)
useEventListener(document, 'pointercancel', stopResizing)
onBeforeUnmount(stopResizing)
</script>
