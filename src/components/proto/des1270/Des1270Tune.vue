<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { useEventListener, useLocalStorage } from '@vueuse/core'
import { computed, watch } from 'vue'

import Button from '@comfyorg/design-system/button/Button'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type {
  Des1270Options,
  PinStatus
} from '@/workbench/extensions/agent/proto/des1270'
import {
  chatsIn,
  finish,
  forceFailed,
  forceWaiting,
  markSeen,
  openSurface,
  options,
  reply,
  resetChats,
  scopeOf,
  seedChat,
  seedMockChats
} from '@/workbench/extensions/agent/proto/des1270'
import {
  askActor,
  failActor,
  finishActor,
  holdLead,
  orchestrate,
  subtasksOf
} from '@/workbench/extensions/agent/proto/des1270Orchestra'

import { ACTOR_TONE, toPlanNodes } from './canvasAgentActors'
import { animateToNodes } from './canvasAgentFocus'
import type { Milestone } from './des1270Milestones'
import { MILESTONES, currentMilestone } from './des1270Milestones'
import { inapplicable } from './tuneRules'

const open = useLocalStorage('proto.des1270.tuneOpen', true)
const QUESTION = 'Why do my faces come out blurry?'
const COPY = {
  title: 'DES-1270 tune',
  scenario: 'Scenario',
  taskStates: 'Task states (pills)',
  orchestrated: 'Orchestrated',
  actors: 'Fake agent (per actor)',
  reset: 'Reset',
  agent: 'Fake agent (latest chat)',
  milestone: 'Milestone',
  custom: 'Custom',
  explore: 'Explore'
}

const canvasStore = useCanvasStore()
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

function taskNodes(): LGraphNode[] {
  const sampler = canvas().graph?.nodes.find((n) => n.type === 'KSampler')
  return sampler ? [sampler] : prompts().slice(0, 1)
}

const TASK_ASK = 'Make it sharper'
const TASK_FOLLOW_UP = 'Actually go to 40 steps'

function seedTask(
  size: 'pill' | 'strip' | 'card' | null,
  status: PinStatus = 'done',
  followUp = false
): void {
  const nodes = taskNodes()
  if (!scope.value || !nodes.length) return
  resetChats(scope.value)
  const chat = seedChat(
    scope.value,
    ids(nodes),
    titles(nodes),
    TASK_ASK,
    status
  )
  if (followUp) {
    reply(chat.id, TASK_FOLLOW_UP)
    finish(chat.id)
  }
  canvas().deselectAll()
  show(nodes)
  if (!size) return
  openSurface(chat.id, size)
  if (size !== 'pill') markSeen(chat.id)
}

const TASK_SCENARIOS: { label: string; run: () => void }[] = [
  { label: 'Working pill', run: () => seedTask('pill', 'working') },
  { label: 'Result pill', run: () => seedTask('pill') },
  { label: '✓ badge', run: () => seedTask(null) },
  { label: 'Follow-up strip', run: () => seedTask('strip', 'done', true) },
  { label: 'Expanded thread', run: () => seedTask('card', 'done', true) },
  { label: 'Needs answer pill', run: () => seedTask('pill', 'waiting') },
  { label: 'Failed pill', run: () => seedTask('pill', 'failed') }
]

const ORCHESTRA_ASK = 'Make this sharper and cleaner'
type OrchestraState = 'running' | 'needsYou' | 'done'

function seedOrchestra(state: OrchestraState): void {
  const here = scope.value
  const nodes = canvas().graph?.nodes ?? []
  if (!here || !nodes.length) return
  resetChats(here)
  const lead = orchestrate(here, ORCHESTRA_ASK, toPlanNodes(nodes))
  if (!lead) return
  holdLead(lead.id)
  const subs = subtasksOf(lead.id)
  if (state === 'needsYou') {
    const asker = subs.find((s) => s.actor?.kind === 'upscaler') ?? subs[0]
    askActor(asker.id)
  }
  if (state === 'done') for (const sub of subs) finishActor(sub.id)
  canvas().deselectAll()
  const worked = new Set(subs.flatMap((sub) => sub.nodeIds))
  animateToNodes(
    canvas(),
    nodes.filter((node) => worked.has(String(node.id)))
  )
}

const ORCHESTRA_SCENARIOS: { label: string; run: () => void }[] = [
  { label: '3 tasks running', run: () => seedOrchestra('running') },
  { label: '…one needs you', run: () => seedOrchestra('needsYou') },
  { label: '…all done', run: () => seedOrchestra('done') }
]

const orchestrated = computed(() => options.value.orchestration === 'actors')
const liveActors = computed(() =>
  chatsIn(scope.value).flatMap((chat) =>
    chat.actor && ['working', 'waiting'].includes(chat.status)
      ? [{ id: chat.id, actor: chat.actor }]
      : []
  )
)

const ACTOR_AGENT: { label: string; run: (id: string) => void }[] = [
  { label: 'Finish', run: finishActor },
  { label: 'Ask', run: askActor },
  { label: 'Fail', run: failActor }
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
    key: 'orchestration',
    label: 'Agent work',
    choices: [
      { value: 'off', label: 'One chat per task' },
      { value: 'actors', label: 'Lead + subagents' }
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
    key: 'threadSurface',
    label: 'Chat on canvas',
    choices: [
      { value: 'card', label: 'Card' },
      { value: 'pills', label: 'Pill → strip → card' }
    ]
  },
  {
    key: 'cardComposer',
    label: 'Chat card composer',
    choices: [
      { value: 'plain', label: 'Text box' },
      { value: 'mini', label: 'Mini panel composer' }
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
      <section
        v-if="options.threadSurface === 'pills'"
        class="flex flex-col gap-1"
      >
        <span class="text-muted-foreground">{{ COPY.taskStates }}</span>
        <div class="flex flex-wrap gap-1">
          <Button
            v-for="s in TASK_SCENARIOS"
            :key="s.label"
            size="sm"
            variant="secondary"
            :data-scenario="s.label"
            @click="s.run"
            >{{ s.label }}</Button
          >
        </div>
      </section>
      <section v-if="orchestrated" class="flex flex-col gap-1">
        <span class="text-muted-foreground">{{ COPY.orchestrated }}</span>
        <div class="flex flex-wrap gap-1">
          <Button
            v-for="s in ORCHESTRA_SCENARIOS"
            :key="s.label"
            size="sm"
            variant="secondary"
            :data-scenario="`Orchestrated: ${s.label}`"
            @click="s.run"
            >{{ s.label }}</Button
          >
        </div>
      </section>
      <section v-if="orchestrated" class="flex flex-col gap-1">
        <span class="text-muted-foreground">{{ COPY.actors }}</span>
        <div
          v-for="{ id, actor } in liveActors"
          :key="id"
          class="flex items-center gap-1"
        >
          <span
            aria-hidden="true"
            :class="
              cn('size-2 shrink-0 rounded-full', ACTOR_TONE[actor.tone].tag)
            "
          />
          <span class="min-w-0 flex-1 truncate">{{ actor.name }}</span>
          <Button
            v-for="a in ACTOR_AGENT"
            :key="a.label"
            size="sm"
            variant="secondary"
            :data-actor-agent="`${actor.name}:${a.label}`"
            @click="a.run(id)"
            >{{ a.label }}</Button
          >
        </div>
      </section>
      <section v-else class="flex flex-col gap-1">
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
    </div>
  </div>
</template>
