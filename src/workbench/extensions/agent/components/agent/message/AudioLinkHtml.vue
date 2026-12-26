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
  for (const stale of root.value?.querySelectorAll('[data-agent-audio-slot]') ??
    []) {
    stale.remove()
  }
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

onMounted(scan)
watch(
  () => html,
  () => {
    slots.value = []
  },
  { flush: 'pre' },
)
watch(
  () => html,
  () => void nextTick(scan),
  { flush: 'post' },
)
</script>

<template>
  <div ref="root" class="contents">
    <SanitizedHtml class="contents" :html="html" />
    <Teleport
      v-for="(slot, index) in slots"
      :key="`${index}:${slot.asset.url}`"
      :to="slot.host"
    >
      <ReplyAudioInlineButton :asset="slot.asset" :name="slot.name" />
    </Teleport>
  </div>
</template>
