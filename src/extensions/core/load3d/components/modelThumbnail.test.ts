import { reportError } from '@comfyorg/telemetry/reportError'
import type { createLoad3d as createLoad3dContract } from '@comfyorg/viewport3d/load3d/createLoad3d'
import type Load3d from '@comfyorg/viewport3d/load3d/Load3d'
import { fromPartial } from '@total-typescript/shoehorn'
import type * as THREE from 'three'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { generateModelThumbnail } from './modelThumbnail'

type ThumbnailLoad3d = Pick<Load3d, 'loadModel' | 'captureThumbnail' | 'remove'>

const isAssetPreviewSupported = vi.hoisted(() => vi.fn(() => false))
const persistThumbnail = vi.hoisted(() =>
  vi.fn(async (_assetName: string, _blob: Blob) => {}),
)
vi.mock(import('@/platform/assets/utils/assetPreviewUtil'), () => ({
  isAssetPreviewSupported,
  persistThumbnail,
}))

const createLoad3d = vi.hoisted(() => vi.fn<typeof createLoad3dContract>())
vi.mock(import('@comfyorg/viewport3d/load3d/createLoad3d'), () => ({
  createLoad3d,
}))

const reportErrorMock = vi.mocked(reportError)

const releaseSharedRenderer = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/viewport3d/three/sharedWebGLRenderer'), { spy: true })

import { acquireSharedRenderer } from '@comfyorg/viewport3d/three/sharedWebGLRenderer'

function mockInstance(overrides: Partial<ThumbnailLoad3d> = {}): Load3d {
  return fromPartial<Load3d>({
    loadModel: vi.fn().mockResolvedValue('loaded'),
    captureThumbnail: vi.fn().mockResolvedValue('data:image/png;base64,thumb'),
    remove: vi.fn(),
    ...overrides,
  })
}

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
} {
  let resolve: ((value: T) => void) | undefined
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  if (!resolve) throw new Error('Promise executor did not run synchronously')
  return { promise, resolve }
}

describe('generateModelThumbnail', () => {
  beforeEach(() => {
    vi.mocked(acquireSharedRenderer).mockReturnValue({
      renderer: fromPartial<THREE.WebGLRenderer>({}),
      release: releaseSharedRenderer,
    })
    isAssetPreviewSupported.mockReturnValue(false)
  })

  it('renders offscreen, returns the data url, and disposes the instance', async () => {
    const instance = mockInstance()
    createLoad3d.mockReturnValue(instance)

    const result = await generateModelThumbnail(
      '/api/view?filename=a.glb',
      'a.glb',
    )

    expect(result).toEqual({
      status: 'rendered',
      dataUrl: 'data:image/png;base64,thumb',
    })
    expect(instance.loadModel).toHaveBeenCalledWith(
      '/api/view?filename=a.glb',
      undefined,
      { signal: expect.any(AbortSignal), silent: true },
    )
    expect(instance.remove).toHaveBeenCalledTimes(1)
    expect(persistThumbnail).not.toHaveBeenCalled()
  })

  it('observes an abort that lands immediately before timeout wiring', async () => {
    const controller = new AbortController()
    vi.mocked(acquireSharedRenderer).mockImplementationOnce(() => {
      controller.abort()
      return {
        renderer: fromPartial<THREE.WebGLRenderer>({}),
        release: releaseSharedRenderer,
      }
    })

    await expect(
      generateModelThumbnail('/cancel.glb', 'cancel.glb', controller.signal),
    ).resolves.toEqual({ status: 'cancelled' })
    expect(createLoad3d).not.toHaveBeenCalled()
  })

  it('advances the queue and bounds underlying work slot retention', async () => {
    const pendingLoad = deferred<'cancelled'>()
    const stalled = mockInstance({
      loadModel: vi.fn<Load3d['loadModel']>(() => pendingLoad.promise),
    })
    const next = mockInstance()
    createLoad3d.mockReturnValueOnce(stalled).mockReturnValueOnce(next)
    const controller = new AbortController()

    const abortedRun = generateModelThumbnail(
      '/slow.glb',
      'slow.glb',
      controller.signal,
    )
    const nextRun = generateModelThumbnail('/next.glb', 'next.glb')
    await vi.advanceTimersByTimeAsync(0)
    expect(createLoad3d).toHaveBeenCalledTimes(1)

    controller.abort()
    await vi.advanceTimersByTimeAsync(0)

    await expect(abortedRun).resolves.toEqual({ status: 'cancelled' })
    await expect(nextRun).resolves.toEqual({
      status: 'rendered',
      dataUrl: 'data:image/png;base64,thumb',
    })
    expect(stalled.remove).toHaveBeenCalledOnce()
    expect(reportErrorMock).not.toHaveBeenCalled()
    expect(releaseSharedRenderer).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(15_000)
    expect(releaseSharedRenderer).toHaveBeenCalledOnce()

    pendingLoad.resolve('cancelled')
    await vi.advanceTimersByTimeAsync(0)
    expect(releaseSharedRenderer).toHaveBeenCalledOnce()
  })

  it('skips a queued render whose caller aborted before its turn', async () => {
    const pendingLoad = deferred<'cancelled'>()
    const blocked = mockInstance({
      loadModel: vi.fn<Load3d['loadModel']>(() => pendingLoad.promise),
    })
    const skipped = mockInstance()
    createLoad3d.mockReturnValueOnce(blocked).mockReturnValueOnce(skipped)
    const controller = new AbortController()

    const blockedRun = generateModelThumbnail('/stuck.glb', 'stuck.glb')
    const skippedRun = generateModelThumbnail(
      '/next.glb',
      'next.glb',
      controller.signal,
    )
    controller.abort()
    await vi.advanceTimersByTimeAsync(15_000)

    await expect(blockedRun).resolves.toEqual({ status: 'timedOut' })
    await expect(skippedRun).resolves.toEqual({ status: 'cancelled' })
    expect(createLoad3d).toHaveBeenCalledTimes(1)
    pendingLoad.resolve('cancelled')
    await vi.advanceTimersByTimeAsync(0)
  })

  it('reports a failed render and still disposes the instance', async () => {
    const instance = mockInstance({
      loadModel: vi.fn().mockRejectedValue(new Error('bad model')),
    })
    createLoad3d.mockReturnValue(instance)

    const result = await generateModelThumbnail('/broken.glb', 'broken.glb')

    expect(result).toEqual({ status: 'failed' })
    expect(instance.remove).toHaveBeenCalledTimes(1)
  })

  it('returns missing without reporting when the model file is gone (404)', async () => {
    const instance = mockInstance({
      loadModel: vi
        .fn()
        .mockRejectedValue(new Error('Failed to fetch model: 404')),
    })
    createLoad3d.mockReturnValue(instance)

    await expect(
      generateModelThumbnail('/api/view?filename=gone.glb', 'gone.glb'),
    ).resolves.toEqual({ status: 'missing' })
    expect(reportErrorMock).not.toHaveBeenCalled()
    expect(instance.remove).toHaveBeenCalledTimes(1)
  })

  it('reports non-Error loader rejections as sanitized errors', async () => {
    const instance = mockInstance({
      loadModel: vi
        .fn()
        .mockRejectedValue(
          'failed https://user:secret@example.com/model.glb?token=private',
        ),
    })
    createLoad3d.mockReturnValue(instance)

    await expect(
      generateModelThumbnail('/broken.glb', 'broken.glb'),
    ).resolves.toEqual({ status: 'failed' })
    expect(reportErrorMock).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'failed https://example.com/model.glb',
      }),
      {
        errorType: 'agent_model_thumbnail_generation_failure',
        surface: 'agent',
      },
    )
  })

  it('reports non-stringifiable loader rejections as sanitized errors', async () => {
    const instance = mockInstance({
      loadModel: vi.fn().mockRejectedValue(Object.create(null)),
    })
    createLoad3d.mockReturnValue(instance)

    await expect(
      generateModelThumbnail('/broken.glb', 'broken.glb'),
    ).resolves.toEqual({ status: 'failed' })
    expect(reportErrorMock).toHaveBeenCalledWith(
      expect.objectContaining({ message: '[Redacted]' }),
      {
        errorType: 'agent_model_thumbnail_generation_failure',
        surface: 'agent',
      },
    )
  })

  it('reports a non-loaded model outcome as a failure', async () => {
    const instance = mockInstance({
      loadModel: vi.fn().mockResolvedValue('empty'),
    })
    createLoad3d.mockReturnValue(instance)

    await expect(
      generateModelThumbnail('/unknown.bin', 'unknown.bin'),
    ).resolves.toEqual({ status: 'failed' })
    expect(reportErrorMock).toHaveBeenCalledOnce()
  })

  it('reports renderer acquisition failures as a failed result', async () => {
    vi.mocked(acquireSharedRenderer).mockImplementationOnce(() => {
      throw new Error('WebGL context unavailable')
    })

    await expect(
      generateModelThumbnail('/model.glb', 'model.glb'),
    ).resolves.toEqual({ status: 'failed' })
    expect(reportErrorMock).toHaveBeenCalledOnce()
    expect(createLoad3d).not.toHaveBeenCalled()
  })

  it('reports a renderer outage once until a render succeeds again', async () => {
    createLoad3d.mockImplementation(() => mockInstance())
    await generateModelThumbnail('/view?filename=ok.glb', 'ok.glb')
    vi.mocked(acquireSharedRenderer).mockImplementation(() => {
      throw new Error('Error creating WebGL context.')
    })
    const outage = await Promise.all([
      generateModelThumbnail('/view?filename=a.glb', 'a.glb'),
      generateModelThumbnail('/view?filename=b.glb', 'b.glb'),
      generateModelThumbnail('/view?filename=a.glb', 'a.glb'),
    ])

    expect(outage).toEqual(Array(3).fill({ status: 'failed' }))
    expect(reportErrorMock).toHaveBeenCalledOnce()
    expect(reportErrorMock).toHaveBeenCalledWith(expect.any(Error), {
      errorType: 'agent_model_thumbnail_generation_failure',
      surface: 'agent',
      tags: { reason: 'webgl_context_unavailable' },
    })

    vi.mocked(acquireSharedRenderer).mockReturnValue({
      renderer: fromPartial<THREE.WebGLRenderer>({}),
      release: releaseSharedRenderer,
    })
    await expect(
      generateModelThumbnail('/view?filename=c.glb', 'c.glb'),
    ).resolves.toMatchObject({ status: 'rendered' })
    vi.mocked(acquireSharedRenderer).mockImplementation(() => {
      throw new Error('Error creating WebGL context.')
    })
    await generateModelThumbnail('/view?filename=d.glb', 'd.glb')
    expect(reportErrorMock).toHaveBeenCalledTimes(2)
  })

  it('redacts credentials from protocol-relative URLs before reporting', async () => {
    const failure = new Error(
      'Could not load //user:secret@example.com/model.glb?token=private',
    )
    failure.name =
      'AssetLoadError https://user:secret@example.com/name?token=private'
    const instance = mockInstance({
      loadModel: vi.fn().mockRejectedValue(failure),
    })
    createLoad3d.mockReturnValue(instance)

    await generateModelThumbnail(
      '//user:secret@example.com/model.glb?token=private',
      'model.glb',
    )

    const [reportedError] = reportErrorMock.mock.calls[0]
    assert.instanceOf(reportedError, Error, 'Expected an Error')
    expect(reportedError).toMatchObject({
      message: 'Could not load //example.com/model.glb',
      name: 'AssetLoadError https://example.com/name',
    })
    expect(reportedError.stack).not.toContain('secret')
    expect(reportedError.stack).not.toContain('private')
  })

  it('runs generations one at a time', async () => {
    let releaseFirst!: () => void
    const first = mockInstance({
      loadModel: vi.fn(
        () =>
          new Promise<'loaded'>((resolve) => {
            releaseFirst = () => resolve('loaded')
          }),
      ),
    })
    const second = mockInstance()
    createLoad3d.mockReturnValueOnce(first).mockReturnValueOnce(second)

    const firstRun = generateModelThumbnail('/one.glb', 'one.glb')
    const secondRun = generateModelThumbnail('/two.glb', 'two.glb')
    await vi.waitFor(() => expect(createLoad3d).toHaveBeenCalledTimes(1))

    releaseFirst()
    await firstRun
    expect(releaseSharedRenderer).not.toHaveBeenCalled()
    await secondRun

    expect(createLoad3d).toHaveBeenCalledTimes(2)
    expect(releaseSharedRenderer).toHaveBeenCalledOnce()
  })

  it('keeps a cancelled underlying load charged against queue capacity', async () => {
    const firstController = new AbortController()
    const queuedController = new AbortController()
    const controllers = [
      firstController,
      ...Array.from({ length: 31 }, () => queuedController),
    ]
    let settleLoad!: (outcome: 'cancelled') => void
    const stalled = mockInstance({
      loadModel: vi.fn<Load3d['loadModel']>(
        () =>
          new Promise((resolve) => {
            settleLoad = resolve
          }),
      ),
    })
    createLoad3d.mockReturnValueOnce(stalled).mockReturnValue(mockInstance())

    const accepted = controllers.map((controller, index) =>
      generateModelThumbnail(
        `/queued-${index}.glb`,
        `queued-${index}.glb`,
        controller.signal,
      ),
    )
    await vi.waitFor(() => expect(stalled.loadModel).toHaveBeenCalledOnce())

    await expect(
      generateModelThumbnail('/busy.glb', 'busy.glb'),
    ).resolves.toEqual({ status: 'busy' })

    controllers[0].abort()
    await expect(accepted[0]).resolves.toEqual({ status: 'cancelled' })

    await expect(
      generateModelThumbnail('/still-busy.glb', 'still-busy.glb'),
    ).resolves.toEqual({ status: 'busy' })
    queuedController.abort()

    await expect(Promise.all(accepted.slice(1))).resolves.toEqual(
      Array.from({ length: 31 }, () => ({ status: 'cancelled' })),
    )
    expect(createLoad3d).toHaveBeenCalledOnce()
    expect(releaseSharedRenderer).not.toHaveBeenCalled()

    settleLoad('cancelled')
    await vi.waitFor(() => expect(releaseSharedRenderer).toHaveBeenCalledOnce())

    await expect(
      generateModelThumbnail('/restored.glb', 'restored.glb'),
    ).resolves.toEqual({
      status: 'rendered',
      dataUrl: 'data:image/png;base64,thumb',
    })
    expect(releaseSharedRenderer).toHaveBeenCalledTimes(2)
  })

  it('keeps unsettled background work charged after its grace period', async () => {
    const pendingLoad = deferred<'cancelled'>()
    const stalled = mockInstance({
      loadModel: vi.fn<Load3d['loadModel']>(() => pendingLoad.promise),
    })
    createLoad3d.mockReturnValueOnce(stalled).mockReturnValue(mockInstance())

    const timedOut = generateModelThumbnail('/stuck.glb', 'stuck.glb')
    await vi.advanceTimersByTimeAsync(30_000)
    await expect(timedOut).resolves.toEqual({ status: 'timedOut' })

    const accepted = Array.from({ length: 31 }, (_, index) =>
      generateModelThumbnail(`/next-${index}.glb`, `next-${index}.glb`),
    )
    await expect(
      generateModelThumbnail('/busy.glb', 'busy.glb'),
    ).resolves.toEqual({ status: 'busy' })

    pendingLoad.resolve('cancelled')
    await Promise.all(accepted)
  })

  it('times out a stuck load, disposes it, and advances the queue', async () => {
    const pendingLoad = deferred<'cancelled'>()
    const stuck = mockInstance({
      loadModel: vi.fn<Load3d['loadModel']>(() => pendingLoad.promise),
    })
    const next = mockInstance()
    createLoad3d.mockReturnValueOnce(stuck).mockReturnValueOnce(next)

    const stuckRun = generateModelThumbnail('/stuck.glb', 'stuck.glb')
    const nextRun = generateModelThumbnail('/next.glb', 'next.glb')
    await vi.waitFor(() => expect(createLoad3d).toHaveBeenCalledTimes(1))

    await vi.advanceTimersByTimeAsync(15_000)

    await expect(stuckRun).resolves.toEqual({ status: 'timedOut' })
    await expect(nextRun).resolves.toEqual({
      status: 'rendered',
      dataUrl: 'data:image/png;base64,thumb',
    })
    expect(stuck.remove).toHaveBeenCalledTimes(1)
    expect(reportErrorMock).not.toHaveBeenCalled()
    expect(vi.mocked(stuck.loadModel).mock.calls[0][2]?.signal?.aborted).toBe(
      true,
    )
    pendingLoad.resolve('cancelled')
    await vi.advanceTimersByTimeAsync(0)
  })

  it('times out a stuck capture and advances the queue', async () => {
    const pendingCapture = deferred<string>()
    const stuck = mockInstance({
      captureThumbnail: vi.fn(() => pendingCapture.promise),
    })
    const next = mockInstance()
    createLoad3d.mockReturnValueOnce(stuck).mockReturnValueOnce(next)

    const stuckRun = generateModelThumbnail('/stuck.glb', 'stuck.glb')
    const nextRun = generateModelThumbnail('/next.glb', 'next.glb')
    await vi.waitFor(() => expect(stuck.captureThumbnail).toHaveBeenCalled())

    await vi.advanceTimersByTimeAsync(15_000)

    await expect(stuckRun).resolves.toEqual({ status: 'timedOut' })
    await expect(nextRun).resolves.toEqual({
      status: 'rendered',
      dataUrl: 'data:image/png;base64,thumb',
    })
    expect(stuck.remove).toHaveBeenCalledOnce()
    expect(reportErrorMock).not.toHaveBeenCalled()
    expect(next.captureThumbnail).toHaveBeenCalledOnce()
    pendingCapture.resolve('data:image/png;base64,late')
    await vi.advanceTimersByTimeAsync(0)
  })

  it('persists a supported asset thumbnail after rendering', async () => {
    const instance = mockInstance()
    createLoad3d.mockReturnValue(instance)
    isAssetPreviewSupported.mockReturnValue(true)
    const blob = new Blob(['thumbnail'], { type: 'image/png' })
    vi.mocked(fetch).mockResolvedValue(new Response(blob))

    await generateModelThumbnail('/model.glb', 'model.glb')
    await vi.waitFor(() => expect(persistThumbnail).toHaveBeenCalledOnce())

    const [assetName, persistedBlob] = persistThumbnail.mock.calls[0]
    expect(assetName).toBe('model.glb')
    expect(persistedBlob).toBeInstanceOf(Blob)
    expect(persistedBlob.type).toBe('image/png')
    await expect(persistedBlob.text()).resolves.toBe('thumbnail')
  })
})
