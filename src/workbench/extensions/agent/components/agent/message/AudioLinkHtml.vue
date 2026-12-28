<script setup lang="ts">
import SanitizedHtml from '@comfyorg/design-system/common/SanitizedHtml'
import { nextTick, onMounted, shallowRef, useTemplateRef, watch } from 'vue'

import type { ReplyAudioAsset } from '@/workbench/extensions/agent/utils/replyAssets'
import {
  classifyAssetUrl,
  isReplyAudioAsset,
} from '@/workbench/extensions/agent/utils/replyAssets'

import ReplyAudioInlineButton from './ReplyAudioInlineButton.vue'

const { html } = defineProps<{ html: string }>()

interface AudioSlot {
  host: HTMLElement
  asset: ReplyAudioAsset
  name: string
}

const root = useTemplateRef('root')
const slots = shallowRef<AudioSlot[]>([])

function scan(): void {
  for (const { host } of slots.value) host.remove()
  const found: AudioSlot[] = []
  for (const link of root.value?.querySelectorAll<HTMLAnchorElement>(
    'a[href]',
  ) ?? []) {
    const asset = classifyAssetUrl(link.getAttribute('href') ?? '')
    if (!asset || !isReplyAudioAsset(asset)) continue
    const host = document.createElement('span')
    host.dataset.agentAudioSlot = ''
    host.className = 'inline-flex align-middle'
    link.before(host)
    found.push({ host, asset, name: asset.filename })
  }
  slots.value = found
}

function slotKey(slot: AudioSlot, index: number): string {
  return `${index}:${slot.asset.url}`
}

// Replacing the table HTML detaches the Teleport targets and can drop focus.
// Restore focus only if the same keyed player survives the scan.
let focusedKey: string | null = null
let scanToken = 0

// Focus is parked rather than moved when it fell to the page body, sits on a
// removed node, or was pulled to an ancestor by a focus trap such as the
// expanded table dialog.
function isFocusParked(active: Element | null): boolean {
  if (!active || active === document.body || !active.isConnected) return true
  return !!root.value && active.contains(root.value)
}

function rememberFocus(): void {
  const active = document.activeElement
  const host =
    active instanceof HTMLElement
      ? active.closest<HTMLElement>('[data-agent-audio-slot]')
      : null
  const index = host ? slots.value.findIndex((slot) => slot.host === host) : -1
  if (index !== -1) {
    focusedKey = slotKey(slots.value[index], index)
    return
  }
  // Parked focus is a restore still pending from an earlier update.
  if (isFocusParked(active)) return
  focusedKey = null
}

async function restoreFocus(): Promise<void> {
  const key = focusedKey
  const token = scanToken
  if (!key) return
  await nextTick()
  if (token !== scanToken) return
  focusedKey = null
  if (!isFocusParked(document.activeElement)) return
  const index = slots.value.findIndex((slot, i) => slotKey(slot, i) === key)
  slots.value[index]?.host
    .querySelector<HTMLElement>('button')
    ?.focus({ preventScroll: true })
}

onMounted(scan)
// Keep keyed players mounted while sanitized HTML replaces their targets.
// Teleport moves unchanged players and unmounts removed or changed sources.
watch(
  () => html,
  () => {
    scanToken++
    rememberFocus()
    // Keep keyed players mounted until scan moves them or drops changed sources.
  },
  { flush: 'pre' },
)
watch(
  () => html,
  () =>
    void nextTick(() => {
      scan()
      return restoreFocus()
    }),
  { flush: 'post' },
)
</script>

<template>
  <div ref="root" class="contents">
    <SanitizedHtml class="contents" :html="html" />
    <Teleport
      v-for="(slot, index) in slots"
      :key="slotKey(slot, index)"
      :to="slot.host"
    >
      <ReplyAudioInlineButton :asset="slot.asset" :name="slot.name" />
    </Teleport>
  </div>
</template>
