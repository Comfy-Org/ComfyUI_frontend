import { vi } from 'vitest'

class FakeTrack {
  live = true
  stop(): void {
    this.live = false
  }
}

/** Installs a fake microphone. Call inside a test or `beforeEach`. */
export function installFakeMicrophone() {
  const tracks: FakeTrack[] = []
  const recorders: FakeRecorder[] = []
  let answerPrompt: () => Promise<void> = () => Promise.resolve()

  class FakeRecorder {
    static isTypeSupported = (type: string): boolean =>
      type.startsWith('audio/webm')

    state: 'inactive' | 'recording' = 'inactive'
    ondataavailable?: (event: { data: Blob }) => void
    onstop?: () => void
    onerror?: () => void

    constructor(
      _stream: unknown,
      readonly options: { mimeType: string; audioBitsPerSecond: number },
    ) {
      recorders.push(this)
    }

    start(): void {
      this.state = 'recording'
    }

    stop(): void {
      this.state = 'inactive'
      queueMicrotask(() => this.onstop?.())
    }

    emit(data: Blob): void {
      this.ondataavailable?.({ data })
    }
  }

  const getUserMedia = vi.fn(async () => {
    await answerPrompt()
    const track = new FakeTrack()
    tracks.push(track)
    return { getTracks: () => [track] }
  })
  vi.stubGlobal('MediaRecorder', FakeRecorder)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  })

  return {
    getUserMedia,
    recorder: () => recorders[recorders.length - 1],
    recorderCount: () => recorders.length,
    isLive: () => tracks.some(({ live }) => live),
    /** Keeps the permission prompt open until the returned function runs. */
    holdPrompt(): () => void {
      let answer = () => {}
      const held = new Promise<void>((resolve) => {
        answer = resolve
      })
      answerPrompt = () => held
      return answer
    },
    uninstall: () => Reflect.deleteProperty(navigator, 'mediaDevices'),
  }
}

/** Lets every already-settled promise chain finish. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}
