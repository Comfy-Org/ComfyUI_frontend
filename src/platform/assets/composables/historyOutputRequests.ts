import type { TaskOutput } from '@comfyorg/api-client/executionTypes'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { parseTaskOutput } from '@comfyorg/api-client/results/resultItemParsing'
import { reportError } from '@comfyorg/telemetry/reportError'
import { isPlainObject, withTimeout } from 'es-toolkit'
import { shallowRef, toRaw } from 'vue'

import type { OutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { api } from '@/scripts/api'

const MAX_CONCURRENT_REQUESTS = 2
const OUTPUT_REQUEST_TIMEOUT_MS = 30_000
const INITIAL_RETRY_DELAY_MS = 1_000
const MAX_RETRY_DELAY_MS = 30_000

type HistoryOutputs = AugmentedResultItem[] | undefined

function includesOutput(
  outputs: readonly AugmentedResultItem[],
  expected: AugmentedResultItem,
) {
  return outputs.some(
    (output) =>
      String(output.nodeId) === String(expected.nodeId) &&
      (expected.filename
        ? output.filename === expected.filename &&
          output.subfolder === expected.subfolder &&
          output.type === expected.type
        : output.mediaType === 'text' &&
          typeof expected.content === 'string' &&
          ('truncated' in expected && expected.truncated === true
            ? output.content?.startsWith(expected.content)
            : output.content === expected.content)),
  )
}

function isPreviewableDescriptor(mediaType: string, item: unknown) {
  if (!isPlainObject(item)) return false
  return (
    ['images', 'video', 'audio', '3d', 'text'].includes(mediaType) ||
    (typeof item.format === 'string' && /^(video|audio)\//.test(item.format)) ||
    (typeof item.filename === 'string' &&
      /\.(obj|fbx|gltf|glb|usdz|txt|md|json)$/i.test(item.filename))
  )
}

function countNodeDescriptors(node: Record<string, unknown>) {
  let count = 0
  for (const [mediaType, items] of Object.entries(node)) {
    if (mediaType === 'animated' || !Array.isArray(items)) continue
    for (const item of items) {
      if (isPreviewableDescriptor(mediaType, item)) count++
    }
  }
  return count
}

// Match the local jobs API's previewable_outputs_count, not the number of
// visible asset rows. Inline text strings are not counted, and a 3D descriptor
// can count even when its extension has no frontend renderer.
function countPreviewableDescriptors(outputs: TaskOutput): number {
  let count = 0
  for (const node of Object.values(outputs)) {
    if (!isPlainObject(node)) continue
    count += countNodeDescriptors(node)
  }
  return count
}

export function createHistoryOutputRequests() {
  const background = new Map<AbortController, () => Promise<void>>()
  const interactive = new Map<AbortController, () => Promise<void>>()
  let running = 0

  function drain() {
    while (running < MAX_CONCURRENT_REQUESTS) {
      const queue = interactive.size ? interactive : background
      const next = queue.entries().next().value
      if (!next) return
      const [controller, run] = next
      queue.delete(controller)
      running++
      void run().finally(() => {
        running--
        drain()
      })
    }
  }

  return function createSource(
    jobId: string,
    preview: readonly AugmentedResultItem[],
    needsDetail: boolean,
    revision?: string,
    expectedPreviewableCount?: number,
  ) {
    const outputs = shallowRef<HistoryOutputs>(
      needsDetail ? undefined : [...preview],
    )
    let disposed = false
    let observed = false
    let prefetchRequested = false
    let retryAt = 0
    let retryDelay = INITIAL_RETRY_DELAY_MS
    let failureReported = false
    let pending:
      | {
          controller: AbortController
          promise: Promise<HistoryOutputs>
          resolve: (outputs: HistoryOutputs) => void
          interactive: boolean
        }
      | undefined

    function scheduleRetry(failed: boolean, signal: AbortSignal) {
      if (!failed && signal.aborted) return
      retryAt = Date.now() + retryDelay
      retryDelay = Math.min(retryDelay * 2, MAX_RETRY_DELAY_MS)
    }

    function isComplete(raw: TaskOutput, parsed: AugmentedResultItem[]) {
      return (
        preview.every((item) => includesOutput(parsed, item)) &&
        (expectedPreviewableCount === undefined ||
          countPreviewableDescriptors(raw) >= expectedPreviewableCount)
      )
    }

    function cancelPending() {
      if (!pending) return
      const { controller, resolve } = pending
      pending = undefined
      background.delete(controller)
      interactive.delete(controller)
      controller.abort()
      resolve(undefined)
    }

    function prioritizePending(request: NonNullable<typeof pending>) {
      request.interactive = true
      const queued = background.get(request.controller)
      if (!queued) return
      background.delete(request.controller)
      interactive.set(request.controller, queued)
    }

    function load(prefetch = false): Promise<HistoryOutputs> {
      if (disposed) return Promise.resolve(undefined)
      if (prefetch) prefetchRequested = true
      if (outputs.value) return Promise.resolve(outputs.value)
      if (pending) {
        if (!prefetch) prioritizePending(pending)
        return pending.promise
      }

      if (prefetch && Date.now() < retryAt) return Promise.resolve(undefined)
      const controller = new AbortController()
      let resolve!: (outputs: HistoryOutputs) => void
      const promise = new Promise<HistoryOutputs>((done) => {
        resolve = done
      })
      pending = { controller, promise, resolve, interactive: !prefetch }
      const queue = prefetch ? background : interactive
      queue.set(controller, async () => {
        let result: HistoryOutputs
        let failed = false
        function fail(error: unknown) {
          if (controller.signal.aborted) return false
          controller.abort()
          if (!failureReported) {
            failureReported = true
            reportError(error, {
              errorType: 'failure_loading_job_history',
              surface: 'assets',
            })
          }
          return true
        }
        try {
          const raw = await withTimeout(
            () =>
              api.getJobOutputDescriptors(jobId, controller.signal, revision),
            OUTPUT_REQUEST_TIMEOUT_MS,
          )
          if (raw && !controller.signal.aborted) {
            const parsed = parseTaskOutput(raw)
            if (isComplete(raw, parsed)) {
              result = parsed
              outputs.value = result
            } else {
              failed = fail(
                new Error(
                  'Job outputs do not include their listed preview or expected descriptors',
                ),
              )
            }
          }
        } catch (error) {
          failed = fail(error)
        } finally {
          if (pending?.controller === controller) pending = undefined
          if (!result) scheduleRetry(failed, controller.signal)
          resolve(result)
        }
      })
      drain()
      return promise
    }

    return {
      outputs,
      load,
      observe() {
        if (!observed) {
          observed = true
          void load()
        }
        return outputs.value
      },
      retryRequested() {
        if (
          (observed || prefetchRequested) &&
          !outputs.value &&
          Date.now() >= retryAt
        )
          void load(!observed)
      },
      cancelPrefetch() {
        prefetchRequested = false
        if (pending && !pending.interactive) cancelPending()
      },
      dispose() {
        disposed = true
        cancelPending()
      },
    }
  }
}

export type HistoryOutputSource = ReturnType<
  ReturnType<typeof createHistoryOutputRequests>
>

const historySources = new WeakMap<OutputAssetMetadata, HistoryOutputSource>()

export function associateHistoryOutputs(
  metadata: OutputAssetMetadata,
  source: HistoryOutputSource,
) {
  historySources.set(metadata, source)
}

export function getHistoryOutputSource(metadata: OutputAssetMetadata) {
  return historySources.get(toRaw(metadata))
}
