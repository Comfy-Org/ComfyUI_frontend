import { throwIfAborted } from '@comfyorg/api-client/abortSignal'
import { redactTelemetryError } from '@comfyorg/telemetry/redactTelemetryUrls'
import { reportError } from '@comfyorg/telemetry/reportError'
import { isNotFoundError } from '@comfyorg/viewport3d/load3d/ModelAdapter'
import type { SharedRendererHandle } from '@comfyorg/viewport3d/three/sharedWebGLRenderer'
import { TimeoutError } from 'es-toolkit'

import { load3dHost } from '@/extensions/core/load3d/load3dHost'
import {
  isAssetPreviewSupported,
  persistThumbnail,
} from '@/platform/assets/utils/assetPreviewUtil'

let queue: Promise<unknown> = Promise.resolve()
const MODEL_LOAD_TIMEOUT_MS = 15_000
const BACKGROUND_SETTLE_GRACE_MS = 15_000
const MAX_QUEUED_RENDERS = 32
const RENDER_CANCELED = new Error('Model thumbnail render cancelled')
const RENDER_FAILED = new Error('Model thumbnail load did not complete')
let queuedRenderCount = 0
let abandonedOperationCount = 0
let rendererKeepAlive: SharedRendererHandle | null = null

export type ModelThumbnailResult =
  | { status: 'rendered'; dataUrl: string }
  | { status: 'cancelled' }
  | { status: 'missing' }
  | { status: 'busy' }
  | { status: 'timedOut' }
  | { status: 'failed' }

export function generateModelThumbnail(
  modelUrl: string,
  assetName: string,
  callerSignal?: AbortSignal,
): Promise<ModelThumbnailResult> {
  if (callerSignal?.aborted) {
    return Promise.resolve({ status: 'cancelled' })
  }
  if (queuedRenderCount + abandonedOperationCount >= MAX_QUEUED_RENDERS) {
    return Promise.resolve({ status: 'busy' })
  }

  queuedRenderCount++
  const started = queue.then((): ThumbnailTask | ModelThumbnailResult => {
    if (callerSignal?.aborted) return { status: 'cancelled' }
    return renderThumbnailWithTimeout(modelUrl, assetName, callerSignal)
  })
  const run = started.then((task) =>
    'result' in task ? task.result : Promise.resolve(task),
  )
  queue = run.catch(() => null)
  void started.then(async (task) => {
    if ('completed' in task) {
      const completion = await task.completed
      if (completion === 'graceExpired') {
        abandonedOperationCount++
        function releaseAdmission(): void {
          abandonedOperationCount--
        }
        void task.operation.then(releaseAdmission, releaseAdmission)
      }
    }
    queuedRenderCount--
    if (queuedRenderCount === 0) {
      rendererKeepAlive?.release()
      rendererKeepAlive = null
    }
  })
  return run
}

type ThumbnailTask = {
  result: Promise<ModelThumbnailResult>
  operation: Promise<string>
  completed: Promise<BackgroundCompletion>
}

type BackgroundCompletion = 'settled' | 'graceExpired'

function renderThumbnailWithTimeout(
  modelUrl: string,
  assetName: string,
  callerSignal?: AbortSignal,
): ThumbnailTask {
  const task = renderThumbnailJob(modelUrl, assetName, callerSignal)
  return {
    completed: task.completed,
    operation: task.operation,
    result: task.result.then(
      (dataUrl): ModelThumbnailResult => ({ status: 'rendered', dataUrl }),
      (error: unknown): ModelThumbnailResult => {
        if (error === RENDER_CANCELED) return { status: 'cancelled' }
        if (error instanceof TimeoutError) return { status: 'timedOut' }
        if (isNotFoundError(error)) return { status: 'missing' }
        reportError(redactTelemetryError(error), {
          errorType: 'agent_model_thumbnail_generation_failure',
          surface: 'agent',
        })
        return { status: 'failed' }
      },
    ),
  }
}

function renderThumbnailJob(
  modelUrl: string,
  assetName: string,
  callerSignal?: AbortSignal,
): {
  result: Promise<string>
  operation: Promise<string>
  completed: Promise<BackgroundCompletion>
} {
  const deadline = new AbortController()
  const operation = (async () => {
    const { acquireSharedRenderer } =
      await import('@comfyorg/viewport3d/three/sharedWebGLRenderer')
    throwIfAborted(deadline.signal)
    rendererKeepAlive ??= acquireSharedRenderer()
    return renderThumbnailInner(modelUrl, assetName, deadline.signal)
  })()
  const result = new Promise<string>((resolve, reject) => {
    let settled = false
    function finish(): boolean {
      if (settled) return false
      settled = true
      clearTimeout(timer)
      callerSignal?.removeEventListener('abort', onCallerAbort)
      deadline.abort()
      return true
    }
    function settleResolved(dataUrl: string): void {
      if (finish()) resolve(dataUrl)
    }
    function settleRejected(error: unknown): void {
      if (finish()) reject(error)
    }
    function onCallerAbort(): void {
      settleRejected(RENDER_CANCELED)
    }
    function onTimeout(): void {
      settleRejected(new TimeoutError())
    }
    const timer = setTimeout(onTimeout, MODEL_LOAD_TIMEOUT_MS)
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true })

    void operation.then(settleResolved, settleRejected)
  })
  return {
    result,
    operation,
    completed: boundedCompletion(operation, result),
  }
}

function boundedCompletion(
  operation: Promise<string>,
  result: Promise<string>,
): Promise<BackgroundCompletion> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let completed = false
    function finish(completion: BackgroundCompletion): void {
      if (completed) return
      completed = true
      if (timer) clearTimeout(timer)
      resolve(completion)
    }
    function startGracePeriod(): void {
      if (completed || timer) return
      timer = setTimeout(
        () => finish('graceExpired'),
        BACKGROUND_SETTLE_GRACE_MS,
      )
    }
    void operation.then(
      () => finish('settled'),
      () => finish('settled'),
    )
    void result.then(startGracePeriod, startGracePeriod)
  })
}

async function renderThumbnailInner(
  modelUrl: string,
  assetName: string,
  signal: AbortSignal,
): Promise<string> {
  const { createLoad3d } =
    await import('@comfyorg/viewport3d/load3d/createLoad3d')
  throwIfAborted(signal)

  const load3d = createLoad3d(document.createElement('div'), load3dHost, {
    width: 256,
    height: 256,
    isViewerMode: true,
  })
  let removed = false
  const remove = () => {
    if (!removed) {
      removed = true
      load3d.remove()
    }
  }
  signal.addEventListener('abort', remove, { once: true })

  try {
    const outcome = await load3d.loadModel(modelUrl, undefined, {
      silent: true,
      signal,
    })
    if (outcome === 'cancelled') throw RENDER_CANCELED
    if (outcome !== 'loaded') throw RENDER_FAILED
    throwIfAborted(signal)
    const dataUrl = await load3d.captureThumbnail(256, 256)
    throwIfAborted(signal)
    if (isAssetPreviewSupported()) {
      void fetch(dataUrl)
        .then((response) => response.blob())
        .then((blob) => persistThumbnail(assetName, blob))
        .catch(() => {})
    }
    return dataUrl
  } finally {
    signal.removeEventListener('abort', remove)
    remove()
  }
}
