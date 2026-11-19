<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { useEventListener, useLocalStorage } from '@vueuse/core'
import { computed, watch } from 'vue'

import Button from '@comfyorg/design-system/button/Button'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import type {
  Des1270Options,
  PinStatus
} from '@/workbench/extensions/agent/proto/des1270'
import {
  chatsIn,
  finish,
  forceFailed,
  forceWaiting,
  options,
  resetChats,
  scopeOf,
  seedChat,
  seedMockChats
} from '@/workbench/extensions/agent/proto/des1270'

import type { Milestone } from './des1270Milestones'
import { MILESTONES, currentMilestone } from './des1270Milestones'
import { inapplicable } from './tuneRules'

const open = useLocalStorage('proto.des1270.tuneOpen', true)
const QUESTION = 'Why do my faces come out blurry?'
const COPY = {
  title: 'DES-1270 tune',
  scenario: 'Scenario',
  reset: 'Reset',
  agent: 'Fake agent (latest chat)',
  milestone: 'Milestone',
  custom: 'Custom',
  explore: 'Explore',
  panel: 'Agent panel',
  theme: 'Theme',
  dark: 'Dark',
  light: 'Light',
  open: 'Open',
  closed: 'Closed'
}

const canvasStore = useCanvasStore()
const panel = useAgentPanelStore()
const settings = useSettingStore()
const workflowStore = useWorkflowStore()
const scope = computed(() => scopeOf(workflowStore.activeWorkflow))

function canvas() {
  return canvasStore.getCanvas()
}

function prompts(): LGraphNode[] {
  const nodes = canvas().graph?.nodes ?? []
  const clips = nodes.filter((n) => n.type === 'CLIPTextEncode')
  return clips.length ? clips.slice(0, 2) : nodes.slice(0, 2)
}

const ids = (nodes: LGraphNode[]) => nodes.map((n) => String(n.id))
const titles = (nodes: LGraphNode[]) =>
  nodes.map((n) => n.title || n.type || 'Node')

function show(nodes: LGraphNode[], scale = 1): void {
  const lg = canvas()
  lg.ds.scale = scale
  if (nodes[0]) lg.centerOnNode(nodes[0])
  lg.setDirty(true, true)
}

function seed(status: PinStatus): void {
  const nodes = prompts()
  if (!scope.value || !nodes.length) return
  resetChats(scope.value)
  seedChat(scope.value, ids(nodes), titles(nodes), QUESTION, status)
  canvas().deselectAll()
  show(nodes)
}

function zoomedOut(): void {
  const here = scope.value
  if (!here) return
  resetChats(here)
  const nodes = canvas().graph?.nodes ?? []
  const states: PinStatus[] = ['done', 'waiting', 'working', 'failed', 'seen']
  nodes
    .slice(0, states.length)
    .forEach((node, i) =>
      seedChat(here, [String(node.id)], titles([node]), QUESTION, states[i])
    )
  canvas().deselectAll()
  show(nodes, 0.3)
}

function workflowWithChats(): boolean {
  const here = scope.value
  const nodes = canvas().graph?.nodes ?? []
  if (!here || !nodes.length) return false
  const sampler = nodes.find((n) => n.type === 'KSampler')
  seedMockChats(here, {
    sampler: sampler && { id: String(sampler.id), title: titles([sampler])[0] },
    prompts: prompts().map((n) => ({ id: String(n.id), title: titles([n])[0] }))
  })
  return true
}

const mockSeeded = useLocalStorage('proto.des1270.mockSeeded.v1', false)
watch(
  scope,
  (here) => {
    if (mockSeeded.value || !here || chatsIn(here).length) return
    let tries = 0
    const attempt = () => {
      if (workflowWithChats()) mockSeeded.value = true
      else if (++tries < 40) setTimeout(attempt, 250)
    }
    attempt()
  },
  { immediate: true }
)

const SCENARIOS: { label: string; run: () => void }[] = [
  {
    label: 'Select two prompts',
    run: () => {
      resetChats(scope.value)
      const nodes = prompts()
      canvas().selectNodes(nodes)
      show(nodes)
    }
  },
  { label: 'Agent working', run: () => seed('working') },
  { label: 'Finished, not seen', run: () => seed('done') },
  { label: 'Needs an answer', run: () => seed('waiting') },
  { label: 'Failed', run: () => seed('failed') },
  { label: 'Zoomed out, 5 pins', run: zoomedOut },
  { label: 'Workflow with chats', run: () => void workflowWithChats() }
]

const AGENT: { label: string; run: () => void }[] = [
  { label: 'Finish now', run: () => finish(scope.value) },
  { label: 'Ask a question', run: () => forceWaiting(scope.value) },
  { label: 'Fail', run: () => forceFailed(scope.value) }
]
const hasChat = computed(() => chatsIn(scope.value).length > 0)

function reset(): void {
  resetChats(scope.value)
  canvas().deselectAll()
  show([], 1)
}

type Group<K extends keyof Des1270Options> = {
  key: K
  label: string
  choices: { value: Des1270Options[K]; label: string }[]
}
const GROUPS = [
  {
    key: 'reveal',
    label: '✦ button shows',
    choices: [
      { value: 'toolbar', label: 'In node toolbar' },
      { value: 'hover', label: 'Hover' },
      { value: 'off', label: 'Off (main)' }
    ]
  },
  {
    key: 'toolbarFill',
    label: 'Toolbar ✦ fill',
    choices: [
      { value: 'white', label: 'White' },
      { value: 'plain', label: 'Plain' }
    ]
  },
  {
    key: 'composerOpens',
    label: 'Composer opens',
    choices: [
      { value: 'aboveToolbar', label: 'Above the toolbar' },
      { value: 'morph', label: 'Toolbar becomes composer' },
      { value: 'bottom', label: 'Bottom of screen' }
    ]
  },
  {
    key: 'composerNodes',
    label: 'Composer nodes',
    choices: [
      { value: 'none', label: 'None' },
      { value: 'count', label: 'Count chip' }
    ]
  },
  {
    key: 'examplePrompts',
    label: 'Example prompts',
    choices: [
      { value: 'off', label: 'Off' },
      { value: 'list', label: 'List below' }
    ]
  },
  {
    key: 'sendTo',
    label: 'Send goes to',
    choices: [
      { value: 'canvasChat', label: 'Canvas chat' },
      { value: 'panelChat', label: 'Current panel chat' }
    ]
  },
  {
    key: 'actionPrompts',
    label: 'Action prompts',
    choices: [
      { value: 'canvas', label: 'Answer on canvas' },
      { value: 'panel', label: 'Open in panel' }
    ]
  },
  {
    key: 'pinStyle',
    label: 'Pin',
    choices: [
      { value: 'bubble', label: 'Comment bubble + dot' },
      { value: 'buttonDot', label: '✦ button + dot' }
    ]
  },
  {
    key: 'chatLanding',
    label: 'Workflow with chats',
    choices: [
      { value: 'off', label: 'Off (main)' },
      { value: 'titleList', label: 'Title list (PR 23353)' },
      { value: 'hybrid', label: 'Hybrid tiles' }
    ]
  },
  {
    key: 'historyTiles',
    label: 'History tiles',
    choices: [
      { value: 'rows', label: 'Rows (today)' },
      { value: 'tiles', label: 'Tiles' }
    ]
  },
  {
    key: 'chatHistory',
    label: 'Chat history',
    choices: [
      { value: 'screen', label: 'Screen' },
      { value: 'menu', label: 'Menu' }
    ]
  },
  {
    key: 'pinsControl',
    label: 'Hide pins control',
    choices: [
      { value: 'toolbar', label: 'Canvas toolbar' },
      { value: 'history', label: 'Chat history' },
      { value: 'both', label: 'Both' }
    ]
  },
  {
    key: 'canvasPins',
    label: 'Canvas pins',
    choices: [
      { value: 'on', label: 'On' },
      { value: 'off', label: 'Off (main)' }
    ]
  },
  {
    key: 'nodeMenuAsk',
    label: 'Ask agent in node menu',
    choices: [
      { value: 'on', label: 'On' },
      { value: 'off', label: 'Off (main)' }
    ]
  },
  {
    key: 'topbarAgent',
    label: 'Top-bar Agent button',
    choices: [
      { value: 'show', label: 'Show' },
      { value: 'hide', label: 'Hide' }
    ]
  },
  {
    key: 'composerNodePick',
    label: 'Panel composer + Nodes',
    choices: [
      { value: 'show', label: 'Show' },
      { value: 'hide', label: 'Hide' }
    ]
  }
] as Group<keyof Des1270Options>[]

const shownGroups = computed(() => {
  const hidden = inapplicable(options.value)
  return GROUPS.filter((group) => !hidden.has(group.key))
})

function set<K extends keyof Des1270Options>(
  key: K,
  value: Des1270Options[K]
): void {
  options.value = { ...options.value, [key]: value }
}

const milestone = computed(() => currentMilestone(options.value))

function pick(next: Milestone): void {
  options.value = { ...next.preset }
}

useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const target = event.target as HTMLElement | null
  if (target?.closest('input, textarea, [contenteditable="true"]')) return
  const next = MILESTONES[Number(event.code.replace('Digit', '')) - 1]
  if (!/^Digit[1-9]$/.test(event.code) || !next) return
  event.preventDefault()
  pick(next)
})

function setPanel(openPanel: boolean): void {
  if (openPanel) panel.open('topbar_button')
  else panel.close('topbar_button')
}

function theme(id: 'dark' | 'light'): void {
  void settings.set('Comfy.ColorPalette', id)
}
</script>

<template>
  <div
    class="fixed bottom-14 left-14 z-panel w-72 rounded-lg border border-border bg-background text-xs text-foreground shadow-lg"
    data-testid="des1270-tune"
  >
    <button
      type="button"
      class="flex w-full items-center justify-between px-3 py-2 font-medium"
      :aria-expanded="open"
      @click="open = !open"
    >
      {{ COPY.title }}
      <i
        :class="
          cn(
            'icon-[lucide--chevron-down] text-muted-foreground transition-transform',
            !open && 'rotate-180'
          )
        "
      />
    </button>
    <div
      v-if="open"
      class="flex max-h-[70vh] flex-col gap-3 overflow-y-auto px-3 pb-3"
    >
      <section class="flex flex-col gap-1" data-testid="des1270-milestones">
        <div class="flex items-center justify-between">
          <span class="font-medium tracking-wide uppercase">{{
            COPY.milestone
          }}</span>
          <span v-if="!milestone" class="text-muted-foreground">{{
            COPY.custom
          }}</span>
        </div>
        <div
          role="radiogroup"
          :aria-label="COPY.milestone"
          class="flex flex-col"
        >
          <Button
            v-for="(m, index) in MILESTONES"
            :key="m.id"
            role="radio"
            size="sm"
            variant="muted-textonly"
            :aria-checked="milestone?.id === m.id"
            :data-milestone="m.id"
            :class="
              cn(
                'justify-between',
                milestone?.id === m.id && 'bg-secondary text-foreground'
              )
            "
            @click="pick(m)"
          >
            <span>{{ m.label }}</span>
            <span class="flex items-center gap-2">
              <i
                v-if="milestone?.id === m.id"
                aria-hidden="true"
                class="icon-[lucide--check]"
              />
              <kbd class="font-sans text-muted-foreground"
                >⌥{{ index + 1 }}</kbd
              >
            </span>
          </Button>
        </div>
      </section>
      <section class="flex flex-col gap-1">
        <div class="flex items-center justify-between">
          <span class="font-medium">{{ COPY.scenario }}</span>
          <Button size="sm" variant="muted-textonly" @click="reset">
            <i class="icon-[lucide--rotate-ccw] size-3" />{{ COPY.reset }}
          </Button>
        </div>
        <div class="flex flex-wrap gap-1">
          <Button
            v-for="s in SCENARIOS"
            :key="s.label"
            size="sm"
            variant="secondary"
            :data-scenario="s.label"
            @click="s.run"
            >{{ s.label }}</Button
          >
        </div>
      </section>
      <section class="flex flex-col gap-1">
        <span class="text-muted-foreground">{{ COPY.agent }}</span>
        <div class="flex flex-wrap gap-1">
          <Button
            v-for="a in AGENT"
            :key="a.label"
            size="sm"
            variant="secondary"
            :disabled="!hasChat"
            :data-agent="a.label"
            @click="a.run"
            >{{ a.label }}</Button
          >
        </div>
      </section>
      <span class="font-medium">{{ COPY.explore }}</span>
      <section
        v-for="g in shownGroups"
        :key="g.key"
        class="flex flex-col gap-1"
      >
        <span class="text-muted-foreground">{{ g.label }}</span>
        <div class="flex flex-wrap gap-1">
          <Button
            v-for="c in g.choices"
            :key="String(c.value)"
            size="sm"
            :variant="options[g.key] === c.value ? 'inverted' : 'secondary'"
            :aria-pressed="options[g.key] === c.value"
            :data-option="`${g.key}:${c.value}`"
            @click="set(g.key, c.value)"
            >{{ c.label }}</Button
          >
        </div>
      </section>
      <section class="flex flex-col gap-1">
        <span class="text-muted-foreground">{{ COPY.panel }}</span>
        <div class="flex gap-1">
          <Button
            v-for="state in [true, false]"
            :key="String(state)"
            size="sm"
            :variant="panel.isOpen === state ? 'inverted' : 'secondary'"
            :aria-pressed="panel.isOpen === state"
            :data-option="`panel:${state ? 'open' : 'closed'}`"
            @click="setPanel(state)"
            >{{ state ? COPY.open : COPY.closed }}</Button
          >
        </div>
      </section>
      <section class="flex flex-col gap-1">
        <span class="text-muted-foreground">{{ COPY.theme }}</span>
        <div class="flex gap-1">
          <Button size="sm" variant="secondary" @click="theme('dark')">{{
            COPY.dark
          }}</Button>
          <Button size="sm" variant="secondary" @click="theme('light')">{{
            COPY.light
          }}</Button>
        </div>
      </section>
    </div>
  </div>
</template>
