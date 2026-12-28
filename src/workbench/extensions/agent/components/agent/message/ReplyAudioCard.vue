<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Slider from '@comfyorg/design-system/slider/Slider'
import { onBeforeUnmount, toRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useWaveAudioPlayer } from '@/composables/useWaveAudioPlayer'
import { useAssetDownload } from '@/platform/assets/composables/useAssetDownload'
import {
  playReplyAudioExclusively,
  releaseReplyAudio,
} from '@/workbench/extensions/agent/utils/exclusiveReplyAudio'
import type { ReplyAsset } from '@/workbench/extensions/agent/utils/replyAssets'
import { reportReplyMediaLoadFailure } from '@/workbench/extensions/agent/utils/reportReplyMediaLoadFailure'
import { resolveReplyAssetDownload } from '@/workbench/extensions/agent/utils/resolveReplyAssetDownload'

const { asset, title } = defineProps<{ asset: ReplyAsset; title: string }>()

const { t } = useI18n()
const { downloadFiles } = useAssetDownload()

const {
  audioRef,
  isPlaying,
  progressRatio,
  formattedCurrentTime,
  formattedDuration,
  togglePlayPause,
  muted,
  volumeIcon,
  toggleMute,
  seekToRatio,
} = useWaveAudioPlayer({
  src: toRef(() => asset.url),
  surface: 'agent',
  waveform: false,
})

function reportLoadError(event: Event): void {
  if (event.currentTarget instanceof HTMLAudioElement) {
    reportReplyMediaLoadFailure(
      'audio',
      event.currentTarget.currentSrc || asset.url,
    )
  }
}

onBeforeUnmount(() => releaseReplyAudio(audioRef.value))

function onPlay(event: Event): void {
  if (event.currentTarget instanceof HTMLAudioElement) {
    playReplyAudioExclusively(event.currentTarget)
  }
}

function onScrub(value: number[] | undefined): void {
  if (value?.length) seekToRatio(value[0] / 100)
}

async function download(): Promise<void> {
  await downloadFiles([await resolveReplyAssetDownload(asset)])
}
</script>

<template>
  <div
    class="group/audio flex w-full items-center gap-2.5 rounded-lg border px-3 py-2.5"
  >
    <audio
      :ref="(el) => (audioRef = el as HTMLAudioElement)"
      data-testid="reply-audio-element"
      class="hidden"
      :src="asset.url"
      preload="metadata"
      @play="onPlay"
      @error="reportLoadError"
    />
    <Button
      type="button"
      variant="secondary"
      size="icon-lg"
      :aria-label="isPlaying ? t('g.pause') : t('g.play')"
      class="shrink-0"
      @click="togglePlayPause"
    >
      <i
        aria-hidden="true"
        :class="isPlaying ? 'icon-[lucide--pause]' : 'icon-[lucide--play]'"
      />
    </Button>
    <div class="flex min-w-0 flex-1 flex-col">
      <span class="truncate text-sm/4">{{ title }}</span>
      <div class="flex h-6 items-center gap-4">
        <span
          class="text-xs whitespace-nowrap text-muted-foreground tabular-nums"
        >
          {{ formattedCurrentTime }} / {{ formattedDuration }}
        </span>
        <Slider
          class="min-w-0 flex-1"
          thumb-class="opacity-0 transition-opacity group-hover/audio:opacity-100 focus-visible:opacity-100"
          :model-value="[progressRatio]"
          :max="100"
          :step="0.1"
          @update:model-value="onScrub"
        />
        <div class="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="muted-textonly"
            size="icon-sm"
            :aria-label="muted ? t('g.unmute') : t('g.mute')"
            class="size-6 rounded-lg"
            @click="toggleMute"
          >
            <i aria-hidden="true" :class="volumeIcon" />
          </Button>
          <Button
            type="button"
            variant="muted-textonly"
            size="icon-sm"
            :aria-label="t('g.download')"
            class="size-6 rounded-lg"
            @click="download"
          >
            <i aria-hidden="true" class="icon-[lucide--download]" />
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>
