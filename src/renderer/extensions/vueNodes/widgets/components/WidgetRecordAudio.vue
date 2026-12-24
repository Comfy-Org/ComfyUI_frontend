<template>
  <div class="relative" @pointerdown.stop>
    <Button
      class="mb-4 flex w-full border-0"
      :disabled="isRecording || readonly"
      @click="handleStartRecording"
    >
      {{ t('g.startRecording', 'Start Recording') }}
      <i-lucide:mic class="ml-1" />
    </Button>
    <div
      v-if="isRecording || isPlaying || recordedURL"
      class="flex h-14 w-full min-w-0 items-center gap-2 rounded-lg bg-node px-3 text-muted-foreground"
    >
      <!-- Recording Status -->
      <div class="flex shrink-0 items-center gap-1">
        <span>
          {{
            isRecording
              ? t('g.listening', 'Listening...')
              : isPlaying
                ? t('g.playing', 'Playing...')
                : recordedURL
                  ? t('g.ready', 'Ready')
                  : ''
          }}
        </span>
        <span class="text-sm">{{ formatTime(timer) }}</span>
      </div>

      <!-- Waveform Visualization -->
      <div class="flex h-8 min-w-0 flex-1 items-center gap-2 overflow-hidden">
        <div
          v-for="(bar, index) in waveformBars"
          :key="index"
          class="max-h-8 min-h-1 w-0.75 rounded-[1.5px] bg-muted-foreground transition-all duration-100"
          :style="{ height: bar.height + 'px' }"
          :title="`Bar ${index + 1}: ${bar.height}px`"
        />
      </div>

      <!-- Control Button -->
      <button
        v-if="isRecording"
        :title="t('g.stopRecording', 'Stop Recording')"
        class="flex size-8 shrink-0 animate-pulse items-center justify-center rounded-full border-0 bg-smoke-500/33 transition-colors"
        @click="handleStopRecording"
      >
        <div class="size-2.5 rounded-sm bg-destructive" />
      </button>

      <button
        v-else-if="!isRecording && recordedURL && !isPlaying"
        :title="t('g.playRecording') || 'Play Recording'"
        class="flex size-8 shrink-0 items-center justify-center rounded-full border-0 bg-smoke-500/33 transition-colors"
        @click="handlePlayRecording"
      >
        <i class="icon-[lucide--play]" />
      </button>

      <button
        v-else-if="isPlaying"
        :title="t('g.stopPlayback') || 'Stop Playback'"
        class="flex size-8 shrink-0 items-center justify-center rounded-full border-0 bg-smoke-500/33 transition-colors"
        @click="handleStopPlayback"
      >
        <i class="icon-[lucide--square]" />
      </button>
    </div>
    <audio
      v-if="recordedURL"
      ref="audioRef"
      :key="audioElementKey"
      :src="recordedURL"
      class="hidden"
      @ended="playback.onPlaybackEnded"
      @loadedmetadata="playback.onMetadataLoaded"
    />
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useIntervalFn } from '@vueuse/core'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useAudioPlayback } from '@/renderer/extensions/vueNodes/widgets/composables/audio/useAudioPlayback'
import { useAudioRecorder } from '@/renderer/extensions/vueNodes/widgets/composables/audio/useAudioRecorder'
import { useAudioWaveform } from '@/renderer/extensions/vueNodes/widgets/composables/audio/useAudioWaveform'
import { useWidgetHostNode } from '@/renderer/extensions/vueNodes/widgets/composables/useWidgetHostNode'
import { isDOMWidget } from '@/scripts/domWidget'
import { formatTime } from '@/utils/formatUtil'

const { t } = useI18n()

const props = defineProps<{
  readonly?: boolean
  nodeId: NodeId
}>()

// Audio element ref
const audioRef = ref<HTMLAudioElement>()

// Composables
const recorder = useAudioRecorder({
  onRecordingComplete: async (blob) => handleRecordingComplete(blob),
  onStop: () => {
    pauseTimer()
    waveform.stopWaveform()
    waveform.dispose()
  },
  onError: (error) => {
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      useToast().warning(t('g.micPermissionDenied'))
      return
    }
    reportRecordingStartFailure(error)
  },
})

const RECORDING_FAILURE_TAGS = {
  failure_kind: 'caught_unexpected',
  feature_area: 'assets',
  operation: 'execute',
  outcome: 'recovered',
  renderer: 'vue',
} as const

function reportRecordingStartFailure(error: unknown) {
  reportError(error, {
    surface: 'assets',
    errorType: 'failure_starting_audio_recorder',
    tags: RECORDING_FAILURE_TAGS,
    level: 'error',
  })
  useToast().warning(t('g.recordingFailedToStart'))
}

const waveform = useAudioWaveform({
  barCount: 18,
  minHeight: 4,
  maxHeight: 32,
})

const playback = useAudioPlayback(audioRef, {
  onPlaybackEnded: handlePlaybackEnded,
  onMetadataLoaded: (duration) => {
    if (!isPlaying.value && !isRecording.value) {
      timer.value = Math.floor(duration)
    }
  },
})

// Timer for recording
const timer = ref(0)
const { pause: pauseTimer, resume: resumeTimer } = useIntervalFn(
  () => {
    timer.value += 1
  },
  1000,
  { immediate: false },
)

// Destructure for template access
const { isRecording, recordedURL } = recorder
const { waveformBars } = waveform
const { isPlaying, audioElementKey } = playback

const isWaveformActive = computed(() => isRecording.value || isPlaying.value)

const litegraphNode = useWidgetHostNode(() => props.nodeId)

function handleRecordingComplete(blob: Blob) {
  // Create a widget-owned blob URL (independent of useAudioRecorder's
  // recordedURL which gets revoked on re-record or unmount) and set it
  // on the litegraph audioUI DOM widget's element. The original
  // serializeValue (in uploadAudio.ts) reads element.src, fetches the
  // blob, and uploads at serialization time.
  const node = litegraphNode.value
  if (!node?.widgets) return
  for (const w of node.widgets) {
    if (
      !(
        isDOMWidget<HTMLAudioElement, string>(w) &&
        w.element instanceof HTMLAudioElement
      )
    )
      continue

    if (w.element.src.startsWith('blob:')) {
      URL.revokeObjectURL(w.element.src)
    }
    w.element.src = URL.createObjectURL(blob)
    break
  }
}

async function handleStartRecording() {
  if (props.readonly) return

  try {
    await waveform.setupAudioContext()
  } catch (err) {
    reportRecordingStartFailure(err)
    return
  }

  try {
    await recorder.startRecording()
  } catch {
    // onError already reported the failure and told the user.
    return
  }

  timer.value = 0
  resumeTimer()

  // The recording keeps going without the waveform, so a visualization
  // failure is reported but not shown as a failed start.
  try {
    const stream = recorder.mediaRecorder.value?.stream
    if (stream) {
      await waveform.setupRecordingVisualization(stream)
    }
    waveform.initWaveform()
    waveform.updateWaveform(isWaveformActive)
  } catch (err) {
    reportError(err, {
      surface: 'assets',
      errorType: 'failure_starting_audio_waveform',
      tags: RECORDING_FAILURE_TAGS,
      level: 'warning',
      sentryMode: 'once_per_page',
    })
  }
}

function handleStopRecording() {
  recorder.stopRecording()
}

async function handlePlayRecording() {
  if (!recordedURL.value) return

  // Reset timer
  timer.value = 0

  // Reset and setup audio element
  await playback.resetAudioElement()

  // Wait for audio element to be ready
  await new Promise((resolve) => setTimeout(resolve, 50))

  if (!audioRef.value) return

  // Setup waveform visualization for playback
  const setupSuccess = await waveform.setupPlaybackVisualization(audioRef.value)
  if (!setupSuccess) return

  // Start playback
  await playback.play()

  // Update waveform
  waveform.initWaveform()
  waveform.updateWaveform(isWaveformActive)

  // Update timer from audio current time
  const timerInterval = setInterval(() => {
    timer.value = Math.floor(playback.getCurrentTime())
  }, 100)

  // Store interval for cleanup
  playback.playbackTimerInterval.value = timerInterval
}

function handleStopPlayback() {
  playback.stop()
  handlePlaybackEnded()
}

function handlePlaybackEnded() {
  waveform.stopWaveform()

  // Clear playback timer interval
  if (playback.playbackTimerInterval.value !== null) {
    clearInterval(playback.playbackTimerInterval.value)
    playback.playbackTimerInterval.value = null
  }

  const duration = playback.getDuration()
  if (duration) {
    timer.value = Math.floor(duration)
  } else {
    timer.value = 0
  }
}

onMounted(() => {
  waveform.initWaveform()
})

onUnmounted(() => {
  if (playback.playbackTimerInterval.value !== null) {
    clearInterval(playback.playbackTimerInterval.value)
    playback.playbackTimerInterval.value = null
  }
})
</script>
