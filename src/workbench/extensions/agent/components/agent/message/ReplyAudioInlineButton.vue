<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { onBeforeUnmount, toRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useWaveAudioPlayer } from '@/composables/useWaveAudioPlayer'
import {
  playReplyAudioExclusively,
  releaseReplyAudio,
} from '@/workbench/extensions/agent/utils/exclusiveReplyAudio'
import type { ReplyAudioAsset } from '@/workbench/extensions/agent/utils/replyAssets'
import { reportReplyMediaLoadFailure } from '@/workbench/extensions/agent/utils/reportReplyMediaLoadFailure'

const { asset, name } = defineProps<{ asset: ReplyAudioAsset; name: string }>()

const { t } = useI18n()

const { audioRef, isPlaying, togglePlayPause } = useWaveAudioPlayer({
  src: toRef(() => asset.url),
  surface: 'agent',
  waveform: false,
})

onBeforeUnmount(() => releaseReplyAudio(audioRef.value))

function onPlay(event: Event): void {
  if (event.currentTarget instanceof HTMLAudioElement) {
    playReplyAudioExclusively(event.currentTarget)
  }
}

function reportLoadError(event: Event): void {
  if (event.currentTarget instanceof HTMLAudioElement) {
    reportReplyMediaLoadFailure(
      'audio',
      event.currentTarget.currentSrc || asset.url,
    )
  }
}
</script>

<template>
  <audio
    :ref="(el) => (audioRef = el as HTMLAudioElement)"
    data-testid="reply-inline-audio-element"
    class="hidden"
    :src="asset.url"
    preload="none"
    referrerpolicy="no-referrer"
    @play="onPlay"
    @error="reportLoadError"
  />
  <Button
    type="button"
    variant="secondary"
    size="icon-sm"
    class="me-1.5 size-6 shrink-0 rounded-full align-middle"
    :aria-label="
      t(
        isPlaying ? 'agent.pauseAudio' : 'agent.playAudio',
        { name },
        { escapeParameter: false },
      )
    "
    @click="togglePlayPause"
  >
    <i
      aria-hidden="true"
      :class="
        isPlaying ? 'icon-[lucide--pause] size-3' : 'icon-[lucide--play] size-3'
      "
    />
  </Button>
</template>
