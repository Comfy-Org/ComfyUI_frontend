import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { getActivePinia } from 'pinia'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'

const { useAudioRecorderMock, useAudioPlaybackMock, useAudioWaveformMock } =
  vi.hoisted(() => ({
    useAudioRecorderMock: vi.fn(),
    useAudioPlaybackMock: vi.fn(),
    useAudioWaveformMock: vi.fn(),
  }))
const isDOMWidgetMock = vi.hoisted(() => vi.fn(() => false))

vi.mock(
  import('@/renderer/extensions/vueNodes/widgets/composables/audio/useAudioRecorder'),
  () => ({
    useAudioRecorder: useAudioRecorderMock,
  }),
)

vi.mock(
  import('@/renderer/extensions/vueNodes/widgets/composables/audio/useAudioPlayback'),
  () => ({
    useAudioPlayback: useAudioPlaybackMock,
  }),
)

vi.mock(
  import('@/renderer/extensions/vueNodes/widgets/composables/audio/useAudioWaveform'),
  () => ({
    useAudioWaveform: useAudioWaveformMock,
  }),
)

vi.mock(import('@/scripts/app'))

vi.mock<unknown>(import('@/scripts/domWidget'), () => ({
  isDOMWidget: isDOMWidgetMock,
}))

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { useAudioPlayback } from '@/renderer/extensions/vueNodes/widgets/composables/audio/useAudioPlayback'
import { useAudioRecorder } from '@/renderer/extensions/vueNodes/widgets/composables/audio/useAudioRecorder'
import type { useAudioWaveform } from '@/renderer/extensions/vueNodes/widgets/composables/audio/useAudioWaveform'
import { app } from '@/scripts/app'
import { formatTime } from '@/utils/formatUtil'

import WidgetRecordAudio from './WidgetRecordAudio.vue'

type RecorderOptions = NonNullable<Parameters<typeof useAudioRecorder>[0]>

const recorder = {
  isRecording: ref(false),
  recordedURL: ref<string | null>(null),
  mediaRecorder: ref<MediaRecorder | null>(null),
  startRecording: vi.fn(async () => {}),
  stopRecording: vi.fn(),
  dispose: vi.fn(),
} satisfies ReturnType<typeof useAudioRecorder>

const playback = {
  isPlaying: ref(false),
  audioElementKey: ref(0),
  play: vi.fn(async () => true),
  stop: vi.fn(),
  onPlaybackEnded: vi.fn(),
  onMetadataLoaded: vi.fn(),
  resetAudioElement: vi.fn(async () => {}),
  getCurrentTime: vi.fn(() => 0),
  getDuration: vi.fn(() => 0),
  playbackTimerInterval: ref<ReturnType<typeof setInterval> | null>(null),
} satisfies ReturnType<typeof useAudioPlayback>

const waveform = {
  waveformBars: ref<{ height: number }[]>([]),
  initWaveform: vi.fn(),
  updateWaveform: vi.fn(),
  setupAudioContext: vi.fn(async () => {}),
  setupRecordingVisualization: vi.fn(async () => {}),
  setupPlaybackVisualization: vi.fn(async () => true),
  stopWaveform: vi.fn(),
  dispose: vi.fn(),
} satisfies ReturnType<typeof useAudioWaveform>

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: {
        startRecording: 'Start Recording',
        stopRecording: 'Stop Recording',
        playRecording: 'Play Recording',
        stopPlayback: 'Stop Playback',
        listening: 'Listening...',
        playing: 'Playing...',
        ready: 'Ready',
        micPermissionDenied: 'Microphone permission denied',
        recordingFailedToStart: 'Could not start recording',
      },
    },
  },
})

const ButtonStub = defineComponent({
  name: 'Button',
  inheritAttrs: false,
  props: { disabled: { type: Boolean, default: false } },
  template:
    '<button v-bind="$attrs" :disabled="disabled" type="button"><slot /></button>',
})

function renderWidget(props: { readonly?: boolean; nodeId?: NodeId } = {}) {
  return render(WidgetRecordAudio, {
    global: {
      plugins: [i18n, getActivePinia()!],
      stubs: { Button: ButtonStub },
    },
    props: {
      readonly: false,
      nodeId: toNodeId('n1'),
      ...props,
    },
  })
}

function getRecorderOptions(): RecorderOptions {
  const options = vi.mocked(useAudioRecorder).mock.calls.at(-1)?.[0]
  if (!options) throw new Error('useAudioRecorder has not been called yet')
  return options
}

describe('WidgetRecordAudio', () => {
  beforeEach(() => {
    useAudioRecorderMock.mockImplementation(() => recorder)
    useAudioPlaybackMock.mockImplementation(() => playback)
    useAudioWaveformMock.mockImplementation(() => waveform)
    recorder.isRecording.value = false
    recorder.recordedURL.value = null
    recorder.mediaRecorder.value = null

    playback.isPlaying.value = false
    playback.audioElementKey.value = 0
    playback.playbackTimerInterval.value = null

    waveform.waveformBars.value = []

    useCanvasStore().currentGraph = app.rootGraph
    isDOMWidgetMock.mockReset().mockReturnValue(false)
  })

  describe('Idle state', () => {
    it('renders the Start Recording button', () => {
      renderWidget()
      expect(
        screen.getByRole('button', { name: /Start Recording/i }),
      ).toBeInTheDocument()
    })

    it('does not render status area when idle', () => {
      renderWidget()
      expect(screen.queryByText('Listening...')).toBeNull()
      expect(screen.queryByText('Ready')).toBeNull()
    })

    it('disables the Start Recording button when readonly is true', () => {
      renderWidget({ readonly: true })
      expect(
        screen.getByRole('button', { name: /Start Recording/i }),
      ).toBeDisabled()
    })

    it('calls startRecording when Start button is clicked', async () => {
      renderWidget()
      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: /Start Recording/i }))
      expect(recorder.startRecording).toHaveBeenCalledTimes(1)
    })

    it('does not start recording when readonly', async () => {
      renderWidget({ readonly: true })
      const user = userEvent.setup()
      const btn = screen.getByRole('button', { name: /Start Recording/i })
      await user.click(btn)
      expect(recorder.startRecording).not.toHaveBeenCalled()
    })
  })

  describe('Recording start failures', () => {
    it('warns about microphone permission without reporting it', () => {
      const warning = vi.spyOn(useToast(), 'warning')
      renderWidget()

      getRecorderOptions().onError?.(
        new DOMException('Permission denied', 'NotAllowedError'),
      )

      expect(warning).toHaveBeenCalledWith('Microphone permission denied')
      expect(reportError).not.toHaveBeenCalled()
    })

    it('reports other start failures and says recording could not start', () => {
      const warning = vi.spyOn(useToast(), 'warning')
      const failure = new DOMException('Not allowed by CSP', 'SecurityError')
      renderWidget()

      getRecorderOptions().onError?.(failure)

      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        failure,
        expect.objectContaining({
          surface: 'assets',
          errorType: 'failure_starting_audio_recorder',
          tags: expect.objectContaining({ renderer: 'vue' }),
        }),
      )
      expect(warning).toHaveBeenCalledWith('Could not start recording')
      expect(warning).not.toHaveBeenCalledWith('Microphone permission denied')
    })

    it('reports an audio context failure and does not start recording', async () => {
      const warning = vi.spyOn(useToast(), 'warning')
      const failure = new Error('AudioContext unavailable')
      waveform.setupAudioContext.mockRejectedValueOnce(failure)
      renderWidget()
      const user = userEvent.setup()

      await user.click(screen.getByRole('button', { name: /Start Recording/i }))

      expect(recorder.startRecording).not.toHaveBeenCalled()
      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        failure,
        expect.objectContaining({
          errorType: 'failure_starting_audio_recorder',
        }),
      )
      expect(warning).toHaveBeenCalledWith('Could not start recording')
    })

    it('does not report a recorder failure twice', async () => {
      recorder.startRecording.mockRejectedValueOnce(new Error('boom'))
      renderWidget()
      const user = userEvent.setup()
      const waveformInits = waveform.initWaveform.mock.calls.length

      await user.click(screen.getByRole('button', { name: /Start Recording/i }))

      expect(reportError).not.toHaveBeenCalled()
      expect(waveform.initWaveform).toHaveBeenCalledTimes(waveformInits)
    })

    it('reports a waveform failure without a failed-start message', async () => {
      const warning = vi.spyOn(useToast(), 'warning')
      const failure = new Error('analyser failed')
      recorder.mediaRecorder.value = fromPartial<MediaRecorder>({
        stream: fromPartial<MediaStream>({}),
      })
      waveform.setupRecordingVisualization.mockRejectedValueOnce(failure)
      recorder.startRecording.mockImplementationOnce(async () => {
        recorder.isRecording.value = true
      })
      renderWidget()
      const user = userEvent.setup()

      await user.click(screen.getByRole('button', { name: /Start Recording/i }))

      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        failure,
        expect.objectContaining({
          errorType: 'failure_starting_audio_waveform',
          level: 'warning',
        }),
      )
      expect(warning).not.toHaveBeenCalledWith('Could not start recording')

      await vi.advanceTimersByTimeAsync(3000)
      expect(screen.getByText(formatTime(3))).toBeInTheDocument()
    })
  })

  describe('Recording state', () => {
    beforeEach(() => {
      recorder.isRecording.value = true
    })

    it('shows "Listening..." text while recording', () => {
      renderWidget()
      expect(screen.getByText('Listening...')).toBeInTheDocument()
    })

    it('renders a stop button while recording', () => {
      renderWidget()
      expect(
        screen.getByRole('button', { name: /Stop Recording/i }),
      ).toBeInTheDocument()
    })

    it('calls stopRecording when the stop button is clicked', async () => {
      renderWidget()
      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: /Stop Recording/i }))
      expect(recorder.stopRecording).toHaveBeenCalledTimes(1)
    })

    it('disables the Start Recording button while recording', () => {
      renderWidget()
      expect(
        screen.getByRole('button', { name: /Start Recording/i }),
      ).toBeDisabled()
    })
  })

  describe('Ready state (has recording, not playing)', () => {
    beforeEach(() => {
      recorder.recordedURL.value = 'blob:fake-url'
    })

    it('shows "Ready" text', () => {
      renderWidget()
      expect(screen.getByText('Ready')).toBeInTheDocument()
    })

    it('renders the play button', () => {
      renderWidget()
      expect(
        screen.getByRole('button', { name: /Play Recording/i }),
      ).toBeInTheDocument()
    })
  })

  describe('Playing state', () => {
    beforeEach(() => {
      recorder.recordedURL.value = 'blob:fake-url'
      playback.isPlaying.value = true
    })

    it('shows "Playing..." text', () => {
      renderWidget()
      expect(screen.getByText('Playing...')).toBeInTheDocument()
    })

    it('renders the stop playback button', () => {
      renderWidget()
      expect(
        screen.getByRole('button', { name: /Stop Playback/i }),
      ).toBeInTheDocument()
    })

    it('calls playback.stop when the stop playback button is clicked', async () => {
      renderWidget()
      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: /Stop Playback/i }))
      expect(playback.stop).toHaveBeenCalledTimes(1)
    })
  })

  describe('Recording persistence via onRecordingComplete', () => {
    function createAudioWidget(initialSrc = '') {
      const element = document.createElement('audio')
      element.src = initialSrc
      return Object.assign(
        fromPartial<IBaseWidget>({ name: 'audioUI', type: 'audio' }),
        { element },
      )
    }

    function primeAudioWidgetInNode(
      widget: ReturnType<typeof createAudioWidget>,
      id?: NodeId,
    ): NodeId {
      const node = new LGraphNode('RecordAudio')
      if (id !== undefined) node.id = id
      node.addCustomWidget(widget)
      app.rootGraph.add(node)
      isDOMWidgetMock.mockReturnValue(true)
      return node.id
    }

    beforeEach(() => {
      vi.spyOn(URL, 'createObjectURL').mockImplementation(
        (blob: Blob | MediaSource) =>
          blob instanceof Blob ? `blob:fake/${blob.size}` : 'blob:fake/media',
      )
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    })

    it('replaces the audio widget element src with a new blob URL when a recording completes', async () => {
      const audioWidget = createAudioWidget()
      renderWidget({ nodeId: primeAudioWidgetInNode(audioWidget) })

      const blob = new Blob(['audio-bytes'], { type: 'audio/webm' })
      await getRecorderOptions().onRecordingComplete?.(blob)

      expect(audioWidget.element.src).toContain('blob:fake/')
    })

    it('attaches the recording to the node a reloaded graph holds', async () => {
      vi.mocked(URL.createObjectURL)
        .mockReturnValueOnce('blob:fake/first')
        .mockReturnValueOnce('blob:fake/second')
      const staleWidget = createAudioWidget()
      const nodeId = primeAudioWidgetInNode(staleWidget)
      renderWidget({ nodeId })
      await getRecorderOptions().onRecordingComplete?.(new Blob(['x']))
      const staleNode = app.rootGraph.getNodeById(nodeId)
      assert.exists(staleNode, 'Expected the stale node in the graph')
      app.rootGraph.remove(staleNode)
      const reloadedWidget = createAudioWidget()
      primeAudioWidgetInNode(reloadedWidget, nodeId)

      app.rootGraph.events.dispatch('configured')
      await getRecorderOptions().onRecordingComplete?.(new Blob(['y']))

      expect(reloadedWidget.element.src).toBe('blob:fake/second')
      expect(staleWidget.element.src).toBe('blob:fake/first')
    })

    it('revokes the previous blob URL before replacing it', async () => {
      vi.mocked(URL.createObjectURL).mockReturnValue('blob:fake/new')

      const audioWidget = createAudioWidget('blob:stale-existing')
      renderWidget({ nodeId: primeAudioWidgetInNode(audioWidget) })

      await getRecorderOptions().onRecordingComplete?.(new Blob(['x']))

      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:stale-existing')
      expect(audioWidget.element.src).toBe('blob:fake/new')
    })

    it('does not write to non-DOM widgets on the host node', async () => {
      vi.mocked(URL.createObjectURL).mockReturnValue('blob:fake/new')

      const audioWidget = createAudioWidget('originally-empty')
      const nodeId = primeAudioWidgetInNode(audioWidget)
      isDOMWidgetMock.mockReturnValue(false)
      renderWidget({ nodeId })

      await getRecorderOptions().onRecordingComplete?.(new Blob(['x']))

      expect(audioWidget.element.src).not.toBe('blob:fake/new')
    })
  })
})
