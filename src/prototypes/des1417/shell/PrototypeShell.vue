<template>
  <!-- eslint-disable-next-line vue/no-restricted-syntax -->
  <TooltipProvider>
    <main class="h-dvh bg-secondary p-2">
      <SplitterGroup
        direction="horizontal"
        auto-save-id="des1417.split"
        class="size-full"
      >
        <SplitterPanel
          :default-size="30"
          :min-size="22"
          :max-size="45"
          class="flex flex-col gap-1"
        >
          <AssistantChat
            :story
            :connected="isReady"
            class="flex-1 overflow-hidden rounded-xl shadow-md"
            @open-node="openNode"
          />
          <PersonTask
            v-if="story.personTask.value"
            :hint="story.personTask.value.hint"
            @act="story.doPersonTask()"
          />
          <DemoControls
            v-if="showsControls"
            v-model:theme="theme"
            v-model:waiting-dot="waitingDot"
            v-model:cursor-motion="cursorMotion"
            :loading="!isReady"
            :story
            @restart="restart"
            @hide="showsControls = false"
          />
          <p
            v-if="IS_PUBLIC_PROTOTYPE"
            class="m-0 shrink-0 px-3 pb-1 text-xs text-muted-foreground"
          >
            {{ copy.notReal }}
          </p>
        </SplitterPanel>
        <SplitterResizeHandle class="w-2 bg-transparent hover:bg-transparent" />
        <SplitterPanel
          :default-size="70"
          class="relative overflow-hidden rounded-xl bg-background shadow-md"
        >
          <iframe
            :id="COMFY_FRAME_ID"
            ref="frame"
            :key="frameKey"
            title="ComfyUI"
            src="/"
            allow="clipboard-read; clipboard-write"
            class="size-full border-0"
          />
          <LoadingLayer
            :label="copy.loading(story.scenario.value.title)"
            :loading="!isReady"
            :slow="isSlow"
            @reload="reloadPage"
          />
        </SplitterPanel>
      </SplitterGroup>
    </main>
  </TooltipProvider>
</template>

<script setup lang="ts">
import SplitterGroup from '@comfyorg/design-system/splitter/SplitterGroup'
import SplitterPanel from '@comfyorg/design-system/splitter/SplitterPanel'
import SplitterResizeHandle from '@comfyorg/design-system/splitter/SplitterResizeHandle'
import TooltipProvider from '@comfyorg/design-system/tooltip/TooltipProvider'
import { useEventListener, useTimeoutFn } from '@vueuse/core'
import {
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  useTemplateRef,
  watch,
} from 'vue'

import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import type { ComfyBridge } from '@/prototypes/des1417/bridge'
import {
  COMFY_FRAME_ID,
  IS_PUBLIC_PROTOTYPE,
} from '@/prototypes/des1417/protoMode'
import type { NodeRef } from '@/prototypes/des1417/story/types'
import { useStoryRunner } from '@/prototypes/des1417/story/useStoryRunner'
import type { CursorMotionName } from '@/renderer/extensions/agentEdits/agentCursorMotion'

import AssistantChat from './AssistantChat.vue'
import { copy } from './copy'
import DemoControls from './DemoControls.vue'
import LoadingLayer from './LoadingLayer.vue'
import PersonTask from './PersonTask.vue'

const BRIDGE_POLL_MS = 100
const SLOW_MS = 20_000
const DRAW_WAIT_MS = 400

const story = useStoryRunner()
const theme = useSafeLocalStorage<'dark' | 'light'>('des1417.theme', 'dark')
const waitingDot = useSafeLocalStorage('des1417.waitingDot', false)
const cursorMotion = useSafeLocalStorage<CursorMotionName>(
  'des1417.cursorMotion',
  'natural',
)
const showsControls = ref(true)
const frame = useTemplateRef<HTMLIFrameElement>('frame')
const frameKey = ref(0)
const isReady = ref(false)
const isSlow = ref(false)
const slowTimer = useTimeoutFn(() => (isSlow.value = !isReady.value), SLOW_MS, {
  immediate: false,
})

let comfy: ComfyBridge | null = null
let loadId = 0

function copyTheme() {
  const source = frame.value?.contentDocument?.documentElement
  if (!source) return
  const { documentElement } = document
  documentElement.style.cssText = source.style.cssText
  documentElement.className = source.className
  if (source.dataset.theme) documentElement.dataset.theme = source.dataset.theme
}

function reloadPage() {
  window.location.reload()
}

function nextDraw(): Promise<void> {
  const view = frame.value?.contentWindow
  return new Promise((resolve) => {
    setTimeout(resolve, DRAW_WAIT_MS)
    view?.requestAnimationFrame(() =>
      view.requestAnimationFrame(() => resolve()),
    )
  })
}

function beginLoading(): number {
  isReady.value = false
  isSlow.value = false
  comfy = null
  slowTimer.start()
  return ++loadId
}

async function start(load = beginLoading()) {
  for (;;) {
    if (load !== loadId) return
    const bridge = frame.value?.contentWindow?.des1417Bridge
    if (bridge) {
      comfy = bridge
      break
    }
    await new Promise((resolve) => setTimeout(resolve, BRIDGE_POLL_MS))
  }
  await comfy.prepare(story.scenario.value.setup)
  if (load !== loadId) return
  comfy.setShowWaitingDot(waitingDot.value)
  comfy.setCursorMotion(cursorMotion.value)
  copyTheme()
  await nextDraw()
  if (load !== loadId) return
  slowTimer.stop()
  isReady.value = true
  await story.play(comfy)
}

async function restart() {
  story.stop()
  const load = beginLoading()
  frameKey.value++
  await nextTick()
  await start(load)
}

function openNode({ nodeId, workflow, label }: NodeRef) {
  const name = workflow ?? story.scenario.value.workflow
  if (nodeId === undefined) void comfy?.openWorkflow(name)
  else void comfy?.showNode(name, nodeId, label)
}

watch(theme, async (value) => {
  await comfy?.setTheme(value)
  copyTheme()
})
watch(waitingDot, (shown) => comfy?.setShowWaitingDot(shown))
watch(cursorMotion, (motion) => comfy?.setCursorMotion(motion))

useEventListener('keydown', (event: KeyboardEvent) => {
  if (event.key === '.' && event.ctrlKey)
    showsControls.value = !showsControls.value
})

onMounted(() => start())
onUnmounted(() => loadId++)
</script>
