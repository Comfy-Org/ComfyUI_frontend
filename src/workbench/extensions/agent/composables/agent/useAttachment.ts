import type { MediaKind } from '@comfyorg/assets-core/media'
import { isHdrImageFilename } from '@comfyorg/shared-frontend-utils/formatUtil'
import { reportError } from '@comfyorg/telemetry/reportError'
import { TimeoutError } from 'es-toolkit/error'
import { delay, withTimeout } from 'es-toolkit/promise'
import { computed, ref, shallowRef } from 'vue'

import { i18n } from '@/i18n'
import type { OversizedDrop } from '@/utils/eventUtils'
import { hasAudioType, hasImageType, hasVideoType } from '@/utils/eventUtils'
import { formatSize, getMediaTypeFromFilename } from '@/utils/formatUtil'
import {
  AgentApiError,
  AgentResponseUnreadableError,
} from '@/workbench/extensions/agent/services/agent/agentRestClient'
import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'
import { isAgentAttachable } from '@/workbench/extensions/agent/utils/attachableFiles'
import {
  DERIVED_WORKFLOW_SOURCE_PREFIX,
  canCarryEmbeddedWorkflow,
  deriveWorkflowFile,
} from '@/workbench/extensions/agent/utils/derivedWorkflowAttachment'

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024

export const MAX_TURN_ATTACHMENTS = 25

const MAX_IMPORTED_WORKFLOW_BYTES = 10 * 1024 * 1024
const UPLOAD_HANDSHAKE_TIMEOUT_MS = 30 * 1000
const UPLOAD_FLOOR_BYTES_PER_SECOND = 64 * 1024
const DEFERRED_FETCH_TIMEOUT_MS = 60 * 1000
/**
 * How long telling two same-metadata files apart may wait on reading one.
 * A read that has not finished by then counts as unreadable, so a stalled
 * cloud-placeholder or network-share file cannot hold the draft's send.
 */
export const CONTENT_READ_TIMEOUT_MS = 10 * 1000
const MAX_CONCURRENT_UPLOADS = 3
const UPLOAD_RETRY_DELAY_MS = 1000
const RETRYABLE_UPLOAD_STATUSES = new Set([502, 503, 504, 520, 522, 524])
const TRUNCATED_MULTIPART_PATTERN =
  /\bmultipart: NextPart: (?:unexpected )?EOF\b/
const MAX_TELEMETRY_FILE_TYPE_LENGTH = 128
const MIME_TYPE_PATTERN =
  /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+\/[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const UPLOAD_ERROR_CODE_PATTERN = /^[a-z0-9_.-]{1,64}$/i
const MAX_UPLOAD_ERROR_DETAIL_LENGTH = 120
const UPLOAD_ERROR_NAMES = new Set([
  'Error',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'EncodingError',
  'InvalidStateError',
  'NetworkError',
  'NotAllowedError',
  'NotSupportedError',
  'OperationError',
  'QuotaExceededError',
  'SecurityError',
  'TimeoutError',
  'UnknownError',
])
const REDACTED_UPLOAD_ERROR_WORD = '<redacted>'

interface UploadResult {
  ref: string
  url?: string
}

type UploadFileResult = 'uploaded' | 'cancelled' | 'failed'

type UploadQueue = { active: number; waiting: Array<() => void> }

type Admission = 'admitted' | 'duplicate' | 'too_many'

type FileStaging =
  | { file: File; outcome: 'upload' | 'staged'; id: string }
  | {
      file: File
      outcome: 'skipped' | Exclude<Admission, 'admitted'>
    }

type DeferredFileResolver = (
  signal: AbortSignal,
) => Promise<File | OversizedDrop | undefined>

type DeferredFileResult =
  | UploadFileResult
  | Exclude<Admission, 'admitted'>
  | 'unsupported'
  | 'fetch_failed'

type UnsupportedAssetResult = Exclude<
  DeferredFileResult,
  UploadFileResult | 'fetch_failed'
>

export interface UseAttachmentOptions {
  upload: (file: File, signal: AbortSignal) => Promise<UploadResult>
  resolveStoredPreview?: (
    file: File,
    ref: string,
  ) => Promise<string | undefined>
  validate?: (file: File) => boolean | Promise<boolean>
  uploadTimeoutMs?: number
  maxBytes?: (file: File) => number
  onError?: (message: string) => void
  onUploaded?: () => void
  onDuplicate?: (names: string[]) => void
  draftScope?: () => string
  staged: () => readonly ComposerAttachment[]
  stage: (attachment: ComposerAttachment) => boolean
  stagedForSource?: (
    sourceId: string,
  ) => readonly ComposerAttachment[] | undefined
  stageForSource?: (sourceId: string, attachment: ComposerAttachment) => boolean
  removedSourceKeys?: () => readonly string[]
  removedSourceFiles?: () => readonly FileEvidence[]
  recordFile?: (id: string, file: File) => void
  stagedFile?: (id: string) => File | undefined
  update: (id: string, patch: Partial<ComposerAttachment>) => void
  remove: (id: string) => void
  /**
   * Removes a chip the user did not remove (a failed or canceled upload, a
   * rolled-back admission) without remembering its place. Defaults to
   * `remove`.
   */
  discard?: (id: string) => void
}

// A fetch upload reports no transfer progress, so the deadline is sized from a
// floor throughput instead of being keyed off a stall.
function uploadDeadlineMs(file: File): number {
  return (
    UPLOAD_HANDSHAKE_TIMEOUT_MS +
    (file.size / UPLOAD_FLOOR_BYTES_PER_SECOND) * 1000
  )
}

function telemetryFileType(type: string | undefined): string {
  if (!type || type.length > MAX_TELEMETRY_FILE_TYPE_LENGTH) return 'unknown'
  return MIME_TYPE_PATTERN.test(type) ? type : 'unknown'
}

function backendErrorBody(cause: unknown): Record<string, unknown> | undefined {
  if (!(cause instanceof AgentApiError)) return undefined
  const { body } = cause
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : undefined
}

function uploadErrorCode(cause: unknown): string | undefined {
  const code = backendErrorBody(cause)?.code
  return typeof code === 'string' && UPLOAD_ERROR_CODE_PATTERN.test(code)
    ? code
    : undefined
}

function backendErrorText(body: Record<string, unknown>): string | undefined {
  const { error } = body
  if (typeof error === 'string') return error
  if (typeof error === 'object' && error !== null) {
    const { message } = error as { message?: unknown }
    if (typeof message === 'string') return message
  }
  return typeof body.message === 'string' ? body.message : undefined
}

function isTransientUploadFailure(cause: unknown): boolean {
  if (cause instanceof AgentApiError) {
    if (RETRYABLE_UPLOAD_STATUSES.has(cause.status)) return true
    if (cause.status !== 400) return false
    const body = backendErrorBody(cause)
    const text = body ? backendErrorText(body) : undefined
    return text !== undefined && TRUNCATED_MULTIPART_PATTERN.test(text)
  }
  return cause instanceof TypeError
}

function isIdentifyingWord(word: string): boolean {
  return /[\\/.@:]/.test(word.replace(/[.,;:!?)\]'"]+$/, ''))
}

function uploadErrorDetail(
  cause: unknown,
  fileName: string,
): string | undefined {
  const body = backendErrorBody(cause)
  const text = body ? backendErrorText(body) : undefined
  if (!text?.trim()) return undefined
  const named = (
    fileName ? text.replaceAll(fileName, '<file>') : text
  ).trimStart()
  const limit = MAX_UPLOAD_ERROR_DETAIL_LENGTH * 4
  const cut =
    named.length > limit ? named.slice(0, limit + 1).search(/\s\S*$/) : -1
  const bounded =
    named.length > limit ? named.slice(0, Math.max(cut, 0)) : named
  const words = bounded
    .split(/\s+/)
    .filter(Boolean)
    .map((word) =>
      isIdentifyingWord(word) ? REDACTED_UPLOAD_ERROR_WORD : word,
    )
  return words.join(' ').slice(0, MAX_UPLOAD_ERROR_DETAIL_LENGTH) || undefined
}

function uploadErrorName(cause: unknown): string {
  if (!(cause instanceof Error) && !(cause instanceof DOMException))
    return cause === null ? 'null' : typeof cause
  const { name } = cause
  return UPLOAD_ERROR_NAMES.has(name) ? name : 'unnamed'
}

function definedTags(
  tags: Record<string, string | undefined>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(tags).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  )
}

let stagedCount = 0

function fileUploadKey(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`
}

function fileSourceKey(file: File): string {
  return `file:${JSON.stringify([file.name, file.size, file.lastModified, file.type])}`
}

export interface FileEvidence {
  key: string
  file: File
}

function sharesFileMetadata(key: string, other: string | undefined): boolean {
  return other === key || other?.startsWith(`${key}#`) === true
}

function readWithinDeadline<T>(read: () => Promise<T>): Promise<T> {
  const deadline = new AbortController()
  return withTimeout(read, CONTENT_READ_TIMEOUT_MS, {
    signal: deadline.signal,
  }).finally(() => deadline.abort())
}

async function fileContentHash(file: File): Promise<string> {
  const bytes = await readWithinDeadline(() => file.arrayBuffer())
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

function attachmentMediaKind(file: File): MediaKind {
  if (hasImageType(file) || isHdrImageFilename(file.name)) return 'image'
  if (hasVideoType(file)) return 'video'
  if (hasAudioType(file)) return 'audio'
  return getMediaTypeFromFilename(file.name)
}

function localPreview(
  file: File,
  kind: MediaKind,
): Pick<ComposerAttachment, 'previewUrl' | 'mediaUrl'> {
  if (isHdrImageFilename(file.name)) return {}
  const playable = kind === 'video' || kind === 'audio'
  const url =
    kind === 'image' || playable ? URL.createObjectURL(file) : undefined
  return {
    previewUrl: kind === 'image' ? url : undefined,
    mediaUrl: playable ? url : undefined,
  }
}

function uploadedPreview(
  kind: MediaKind,
  url?: string,
): Partial<ComposerAttachment> {
  if (!url) return {}
  if (kind === 'audio' || kind === 'video') return { mediaUrl: url }
  if (kind === 'image') return { previewUrl: url }
  return {}
}

export function useAttachment(options: UseAttachmentOptions) {
  const pending = new Set<string>()
  const deriving = ref(new Set<string>())
  const inFlight = new Map<string, AbortController>()
  const canceled = new Set<string>()
  const uploadQueues = new Map<string, UploadQueue>()
  const uploaded = new Map<string, Map<string, UploadResult>>()
  const contentHashes = new WeakMap<File, Promise<string>>()
  const localFiles = new Map<string, File>()
  const recordFile =
    options.recordFile ?? ((id: string, file: File) => localFiles.set(id, file))
  const stagedFile = options.stagedFile ?? ((id: string) => localFiles.get(id))
  const discard = options.discard ?? options.remove
  const admissionTurns = shallowRef<{ scope: string }[]>([])
  const admissions = new Map<string, Promise<void>>()
  let admissionEpoch = 0
  let admissionsCanceled = new AbortController()
  let unreadableCount = 0
  let uploadGeneration = 0
  let extractionFinished = Promise.resolve()

  function currentDraftScope(): string {
    return options.draftScope?.() ?? 'default'
  }

  function queueFor(scope: string) {
    let queue = uploadQueues.get(scope)
    if (!queue) {
      queue = { active: 0, waiting: [] }
      uploadQueues.set(scope, queue)
    }
    return queue
  }

  function contentHashFor(file: File): Promise<string> {
    const cached = contentHashes.get(file)
    if (cached) return cached
    const hash = fileContentHash(file)
    contentHashes.set(file, hash)
    return hash
  }

  function stage(name: string, sourceKey?: string): string | undefined {
    const id = `upload-${++stagedCount}:${name}`
    if (!options.stage({ id, name, ref: '', uploading: true, sourceKey }))
      return undefined
    pending.add(id)
    return id
  }

  function stageUnsupported(
    name: string,
    sourceKey: string,
  ): string | undefined {
    const id = `upload-${++stagedCount}:${name}`
    const staged = options.stage({
      id,
      name,
      ref: '',
      sourceKey,
      validationError: 'unsupported-type',
    })
    return staged ? id : undefined
  }

  function admit(sourceKey: string | undefined): Admission {
    const staged = options.staged()
    if (staged.length < MAX_TURN_ATTACHMENTS) return 'admitted'
    return sourceKey && staged.some((item) => item.sourceKey === sourceKey)
      ? 'duplicate'
      : 'too_many'
  }

  function reportAdmission(name: string, admission: Admission): void {
    if (admission === 'duplicate') options.onDuplicate?.([name])
    if (admission === 'too_many') reportTurnLimit()
  }

  function settle(id: string): void {
    pending.delete(id)
    inFlight.delete(id)
    canceled.delete(id)
  }

  function exceedsAttachmentLimit(file: File): boolean {
    return file.size > (options.maxBytes?.(file) ?? MAX_ATTACHMENT_BYTES)
  }

  function exceedsImportLimit(file: File): boolean {
    return file.size > MAX_IMPORTED_WORKFLOW_BYTES
  }

  function hasUnacceptableSize(file: File): boolean {
    if (file.size === 0) {
      options.onError?.(
        i18n.global.t('agent.attachmentEmpty', { name: file.name }),
      )
      return true
    }
    const maxBytes = options.maxBytes?.(file) ?? MAX_ATTACHMENT_BYTES
    if (file.size <= maxBytes) return false

    reportOversizedFile(file.name, maxBytes)
    return true
  }

  function reportOversizedFile(name: string, maxBytes: number): void {
    options.onError?.(
      i18n.global.t('agent.attachmentTooLarge', {
        name,
        limit: formatSize(maxBytes),
      }),
    )
  }

  function uploadFailureCause(cause: unknown): string {
    if (cause instanceof AgentApiError) return `http_${cause.status}`
    if (cause instanceof AgentResponseUnreadableError)
      return 'unreadable_response'
    if (cause instanceof TimeoutError) return 'timeout'
    if (cause instanceof DOMException && cause.name === 'AbortError')
      return 'aborted'
    if (
      cause instanceof DOMException &&
      (cause.name === 'NotReadableError' || cause.name === 'NotFoundError')
    )
      return 'file_unreadable'
    if (cause instanceof TypeError) return 'network'
    return 'unknown'
  }

  function reportTurnLimit(): void {
    options.onError?.(
      i18n.global.t('agent.attachmentCountExceeded', {
        count: MAX_TURN_ATTACHMENTS,
      }),
    )
  }

  function failAttachment(
    id: string,
    file: { name: string; size?: number; type?: string },
    errorType: string,
    cause: unknown,
    notify = true,
  ) {
    return (): undefined => {
      const failureCause = uploadFailureCause(cause)
      const unreadable = failureCause === 'file_unreadable'
      reportError(new Error('Agent attachment upload failed'), {
        surface: 'agent',
        errorType,
        ...(unreadable && { level: 'warning' as const }),
        fingerprint: [errorType, failureCause],
        tags: {
          failure_kind: 'caught_unexpected',
          feature_area: 'agent',
          operation: 'save',
          outcome: 'failed',
          integration_target: 'assets',
          feature_flag: 'agent_panel',
          feature_flag_state: 'enabled',
          project_context: 'agent_composer',
          upload_failure_cause: failureCause,
          ...(failureCause === 'unknown' && {
            upload_error_name: uploadErrorName(cause),
          }),
          file_type: telemetryFileType(file.type),
          file_size_bytes: file.size ?? -1,
          ...definedTags({
            upload_error_code: uploadErrorCode(cause),
            upload_error_detail: uploadErrorDetail(cause, file.name),
          }),
        },
      })
      if (notify)
        options.onError?.(
          i18n.global.t(
            unreadable
              ? 'agent.attachmentUnreadable'
              : 'agent.attachmentUploadFailed',
            { name: file.name },
          ),
        )
      discard(id)
      return undefined
    }
  }

  function uploadAttempt(id: string, file: File): Promise<UploadResult> {
    const controller = new AbortController()
    const deadline = new AbortController()
    inFlight.set(id, controller)
    return withTimeout(
      () => options.upload(file, controller.signal),
      options.uploadTimeoutMs ?? uploadDeadlineMs(file),
      { signal: deadline.signal },
    )
      .catch((error: unknown) => {
        if (error instanceof TimeoutError) controller.abort()
        throw error
      })
      .finally(() => deadline.abort())
  }

  async function resolveUpload(id: string, file: File): Promise<UploadResult> {
    const key = fileUploadKey(file)
    const contentHash = contentHashFor(file).catch(() => undefined)
    if (uploaded.has(key)) {
      const hash = await contentHash
      const cachedResult =
        hash === undefined ? undefined : uploaded.get(key)?.get(hash)
      if (canceled.has(id)) throw new DOMException('Aborted', 'AbortError')
      if (cachedResult) return cachedResult
    }

    const generation = uploadGeneration
    const result = await uploadAttempt(id, file).catch(
      async (cause: unknown) => {
        if (canceled.has(id) || !isTransientUploadFailure(cause))
          return Promise.reject(cause)
        await delay(UPLOAD_RETRY_DELAY_MS)
        return canceled.has(id)
          ? Promise.reject(cause)
          : uploadAttempt(id, file)
      },
    )
    const hash = await contentHash
    if (canceled.has(id)) throw new DOMException('Aborted', 'AbortError')
    if (hash !== undefined && generation === uploadGeneration) {
      const cachedResults = uploaded.get(key) ?? new Map<string, UploadResult>()
      cachedResults.set(hash, result)
      uploaded.set(key, cachedResults)
    }
    return result
  }

  function forgetUploads(): void {
    uploaded.clear()
    uploadGeneration += 1
  }

  function waitForUploadSlot(queue: UploadQueue): Promise<void> {
    return new Promise((resolve) => queue.waiting.push(resolve))
  }

  function releaseUploadSlot(scope: string, queue: UploadQueue): void {
    const next = queue.waiting.shift()
    if (next) {
      next()
      return
    }
    queue.active -= 1
    if (
      queue.active === 0 &&
      queue.waiting.length === 0 &&
      uploadQueues.get(scope) === queue
    )
      uploadQueues.delete(scope)
  }

  async function validateStagedFile(
    id: string,
    file: File,
    validate: NonNullable<UseAttachmentOptions['validate']>,
  ): Promise<'ok' | 'cancelled' | 'failed'> {
    const valid = await validate(file)
    if (canceled.has(id)) return 'cancelled'
    if (valid) return 'ok'
    options.update(id, {
      name: file.name,
      uploading: false,
      validationError: 'invalid-video',
    })
    return 'failed'
  }

  async function uploadStagedFile(
    id: string,
    file: File,
    scope: string,
    notify = true,
  ): Promise<UploadFileResult> {
    const queue = queueFor(scope)
    if (queue.active === MAX_CONCURRENT_UPLOADS) await waitForUploadSlot(queue)
    else queue.active += 1
    try {
      if (canceled.has(id)) return 'cancelled'
      if (options.validate) {
        const status = await validateStagedFile(id, file, options.validate)
        if (status !== 'ok') return status
      }
      const mediaKind = attachmentMediaKind(file)
      options.update(id, {
        name: file.name,
        mediaKind,
        ...localPreview(file, mediaKind),
      })
      const result = await resolveUpload(id, file)
      options.update(id, {
        ref: result.ref,
        ...uploadedPreview(mediaKind, result.url),
        uploading: false,
      })
      void showStoredPreview(id, file, result.ref)
      return 'uploaded'
    } catch (cause) {
      if (canceled.has(id)) return 'cancelled'
      failAttachment(
        id,
        file,
        'agent_attachment_upload_failed',
        cause,
        notify,
      )()
      return 'failed'
    } finally {
      settle(id)
      releaseUploadSlot(scope, queue)
    }
  }

  async function showStoredPreview(
    id: string,
    file: File,
    ref: string,
  ): Promise<void> {
    if (!options.resolveStoredPreview) return
    const previewUrl = await options
      .resolveStoredPreview(file, ref)
      .catch(() => undefined)
    if (previewUrl) options.update(id, { previewUrl })
  }

  function discardDerivedOf(sourceId: string): void {
    const sourceKey = `${DERIVED_WORKFLOW_SOURCE_PREFIX}${sourceId}`
    const derived = options
      .staged()
      .filter((item) => item.sourceKey === sourceKey)
      .map((item) => item.id)
    for (const derivedId of derived) {
      if (pending.has(derivedId)) {
        canceled.add(derivedId)
        inFlight.get(derivedId)?.abort()
      }
      options.remove(derivedId)
    }
  }

  function hasCurrentSource(id: string): boolean {
    return options.staged().some((item) => item.id === id)
  }

  function cancelUpload(id: string): void {
    deriving.value.delete(id)
    discardDerivedOf(id)
    if (!pending.has(id)) return
    canceled.add(id)
    discard(id)
    inFlight.get(id)?.abort()
  }

  function cancelAllUploads(): void {
    admissionEpoch += 1
    admissionsCanceled.abort()
    admissionsCanceled = new AbortController()
    admissions.clear()
    admissionTurns.value = []
    for (const id of Array.from(deriving.value)) {
      discardDerivedOf(id)
      discard(id)
      if (pending.has(id)) {
        canceled.add(id)
        inFlight.get(id)?.abort()
      }
    }
    deriving.value.clear()
    for (const id of Array.from(pending)) cancelUpload(id)
  }

  async function uploadSourceFile(
    id: string,
    file: File,
    scope: string,
  ): Promise<UploadFileResult> {
    if (canCarryEmbeddedWorkflow(file)) deriving.value.add(id)
    const result = await uploadStagedFile(id, file, scope)
    if (result !== 'uploaded') deriving.value.delete(id)
    return result
  }

  async function uploadDeferredFile(
    id: string,
    name: string,
    resolve: DeferredFileResolver,
    scope: string,
  ): Promise<DeferredFileResult> {
    const controller = new AbortController()
    const deadline = new AbortController()
    inFlight.set(id, controller)
    try {
      const file = await withTimeout(
        () => resolve(controller.signal),
        DEFERRED_FETCH_TIMEOUT_MS,
        { signal: deadline.signal },
      )
        .catch((error: unknown) => {
          if (error instanceof TimeoutError) controller.abort()
          throw error
        })
        .finally(() => deadline.abort())
      if (canceled.has(id)) return 'cancelled'
      if (!file) {
        discard(id)
        return 'fetch_failed'
      }
      if ('exceedsLimit' in file) {
        discard(id)
        reportOversizedFile(name, file.exceedsLimit)
        return 'failed'
      }
      if (!isAgentAttachable(file)) {
        options.update(id, {
          name: file.name,
          uploading: false,
          validationError: 'unsupported-type',
        })
        return 'unsupported'
      }
      if (hasUnacceptableSize(file)) {
        discard(id)
        return 'failed'
      }
      const result = await uploadSourceFile(id, file, scope)
      if (result === 'uploaded') {
        void attachDerivedWorkflows([{ id, file }], scope)
        options.onUploaded?.()
      }
      return result
    } catch (cause) {
      if (canceled.has(id)) return 'cancelled'
      failAttachment(
        id,
        { name },
        'agent_attachment_fetch_failed',
        cause,
        false,
      )()
      return 'fetch_failed'
    } finally {
      settle(id)
    }
  }

  function addDeferredFile(
    name: string,
    resolve: DeferredFileResolver,
    sourceKey?: string,
  ): Promise<DeferredFileResult> {
    const scope = currentDraftScope()
    const admitted = inAdmissionOrder(() => {
      const admission = admit(sourceKey)
      if (admission !== 'admitted') {
        reportAdmission(name, admission)
        return admission
      }
      const id = stage(name, sourceKey)
      if (id) return { id }
      options.onDuplicate?.([name])
      return 'duplicate' as const
    }, [name])
    const proceed = (
      staged: Awaited<typeof admitted> | undefined,
    ): DeferredFileResult | Promise<DeferredFileResult> => {
      if (staged === undefined) return 'cancelled'
      if (typeof staged === 'string') return staged
      return uploadDeferredFile(staged.id, name, resolve, scope)
    }
    return admitted instanceof Promise
      ? admitted.then(proceed)
      : Promise.resolve(proceed(admitted))
  }

  function addUnsupportedAsset(
    name: string,
    sourceKey: string,
  ): UnsupportedAssetResult | Promise<UnsupportedAssetResult | 'cancelled'> {
    const staged = inAdmissionOrder((): UnsupportedAssetResult => {
      const admission = admit(sourceKey)
      if (admission !== 'admitted') {
        reportAdmission(name, admission)
        return admission
      }
      if (stageUnsupported(name, sourceKey)) return 'unsupported'
      options.onDuplicate?.([name])
      return 'duplicate'
    }, [name])
    return staged instanceof Promise
      ? staged.then((result) => result ?? 'cancelled')
      : staged
  }

  function stageFile(file: File, sourceKey: string): FileStaging {
    const supported = isAgentAttachable(file)
    if (supported && hasUnacceptableSize(file))
      return { file, outcome: 'skipped' }
    const admission = admit(sourceKey)
    if (admission !== 'admitted') return { file, outcome: admission }
    if (!supported) {
      const id = stageUnsupported(file.name, sourceKey)
      if (id) recordFile(id, file)
      return id
        ? { file, outcome: 'staged', id }
        : { file, outcome: 'duplicate' }
    }
    const id = stage(file.name, sourceKey)
    if (id) recordFile(id, file)
    return id ? { file, outcome: 'upload', id } : { file, outcome: 'duplicate' }
  }

  function sourceKeysFor(files: readonly File[]): string[] | Promise<string[]> {
    if (options.recordFile === undefined)
      for (const id of localFiles.keys())
        if (!hasOwnedSource(id)) localFiles.delete(id)
    const keys = files.map(fileSourceKey)
    const staged = options.staged()
    const current = staged.flatMap((item) => {
      const file = stagedFile(item.id)
      return file && item.sourceKey ? [{ key: item.sourceKey, file }] : []
    })
    const taken = new Set(staged.flatMap(({ sourceKey }) => sourceKey ?? []))
    const removed = (options.removedSourceFiles?.() ?? []).filter(
      ({ key }) => !taken.has(key),
    )
    const needsContent = (file: File, index: number) =>
      !skipsComparison(file) &&
      ([...current, ...removed].some(
        (other) =>
          sharesFileMetadata(keys[index], other.key) && other.file !== file,
      ) ||
        files.some(
          (other, j) => j < index && keys[j] === keys[index] && other !== file,
        ))
    if (!files.some(needsContent))
      return keys.map(
        (key, index) =>
          [...current, ...removed].find(
            (other) =>
              other.file === files[index] && sharesFileMetadata(key, other.key),
          )?.key ?? key,
      )
    return contentAwareSourceKeys(files, keys, current, removed, taken)
  }

  function skipsComparison(file: File): boolean {
    return (
      !isAgentAttachable(file) ||
      file.size === 0 ||
      exceedsAttachmentLimit(file)
    )
  }

  async function contentAwareSourceKeys(
    files: readonly File[],
    keys: readonly string[],
    current: FileEvidence[],
    removed: readonly FileEvidence[],
    taken: Set<string>,
  ): Promise<string[]> {
    const result: string[] = []
    for (const [index, file] of files.entries()) {
      const key = keys[index]
      const rivalOf = (other: FileEvidence) =>
        sharesFileMetadata(key, other.key)
      const assigned = skipsComparison(file)
        ? key
        : await contentAwareKey(
            file,
            key,
            current.filter(rivalOf),
            removed.filter(rivalOf),
            taken,
          )
      result.push(assigned)
      if (skipsComparison(file)) continue
      taken.add(assigned)
      current.push({ key: assigned, file })
    }
    return result
  }

  async function contentAwareKey(
    file: File,
    key: string,
    current: readonly FileEvidence[],
    removed: readonly FileEvidence[],
    taken: ReadonlySet<string>,
  ): Promise<string> {
    const sameObject = current.find((other) => other.file === file)
    if (sameObject) return sameObject.key
    if (current.length === 0 && removed.length === 0) return key
    const hashOf = (candidate: File) =>
      contentHashFor(candidate).catch(() => undefined)
    const hash = await hashOf(file)
    if (hash === undefined) return `${key}#unreadable-${++unreadableCount}`
    for (const other of current)
      if ((await hashOf(other.file)) === hash) return other.key
    for (const other of removed)
      if (!taken.has(other.key) && (await hashOf(other.file)) === hash)
        return other.key
    const reserved =
      taken.has(key) || removed.some((other) => other.key === key)
    return reserved ? `${key}#${hash}` : key
  }

  function sourceStaged(id: string): readonly ComposerAttachment[] | undefined {
    if (options.stagedForSource) return options.stagedForSource(id)
    const current = options.staged()
    return current.some((item) => item.id === id) ? current : undefined
  }

  function hasOwnedSource(id: string): boolean {
    return sourceStaged(id) !== undefined
  }

  function admitForSource(sourceId: string, sourceKey: string): Admission {
    const staged = sourceStaged(sourceId)
    if (!staged) return 'too_many'
    if (staged.length < MAX_TURN_ATTACHMENTS) return 'admitted'
    return staged.some((item) => item.sourceKey === sourceKey)
      ? 'duplicate'
      : 'too_many'
  }

  function stageDerived(
    sourceId: string,
    name: string,
    sourceKey: string,
  ): string | undefined {
    const id = `upload-${++stagedCount}:${name}`
    const next: ComposerAttachment = {
      id,
      name,
      ref: '',
      uploading: true,
      sourceKey,
    }
    const ok = options.stageForSource
      ? options.stageForSource(sourceId, next)
      : options.stage(next)
    if (!ok) return undefined
    pending.add(id)
    return id
  }

  /**
   * A file whose bytes could not be read in time for its content hash is not
   * read again here, so one stalled file holds the send for one deadline.
   */
  async function deriveOwnedWorkflow(
    id: string,
    file: File,
  ): Promise<File | undefined> {
    if (!deriving.value.has(id) || !hasOwnedSource(id)) return undefined
    const readable = await contentHashFor(file).then(
      () => true,
      () => false,
    )
    if (!readable || !deriving.value.has(id)) return undefined
    return readWithinDeadline(() => deriveWorkflowFile(file)).catch(
      () => undefined,
    )
  }

  async function attachDerivedWorkflows(
    sources: readonly { id: string; file: File }[],
    scope: string,
  ): Promise<void> {
    const candidates = sources.filter(
      ({ id }) => deriving.value.has(id) && hasOwnedSource(id),
    )
    const lifted: Array<{ id: string; file: File }> = []
    try {
      for (const { id, file } of candidates) {
        if (!deriving.value.has(id) || !hasOwnedSource(id)) continue
        const extraction = extractionFinished.then(() =>
          deriveOwnedWorkflow(id, file),
        )
        extractionFinished = extraction.then(() => undefined)
        const derived = await extraction
        if (derived && deriving.value.has(id) && hasOwnedSource(id))
          lifted.push({ id, file: derived })
      }
    } finally {
      for (const { id } of sources) deriving.value.delete(id)
    }
    if (!lifted.length) return

    const staged = lifted
      .filter(({ id }) => hasOwnedSource(id))
      .flatMap(({ id, file }) => {
        const sourceKey = `${DERIVED_WORKFLOW_SOURCE_PREFIX}${id}`
        if (admitForSource(id, sourceKey) !== 'admitted') return []
        if (exceedsAttachmentLimit(file) || exceedsImportLimit(file)) return []
        const derivedId = stageDerived(id, file.name, sourceKey)
        return derivedId ? [{ id: derivedId, file }] : []
      })

    let uploaded = 0
    await Promise.all(
      staged.map(async (item) => {
        if (
          (await uploadStagedFile(item.id, item.file, scope, false)) ===
          'uploaded'
        )
          uploaded += 1
      }),
    )
    if (uploaded > 0) options.onUploaded?.()
  }

  async function uploadFiles(files: Iterable<File>): Promise<string[]> {
    const picked = Array.from(files)
    const scope = currentDraftScope()
    if (options.staged().length >= MAX_TURN_ATTACHMENTS)
      return rejectAtCapacity(picked, scope)
    const keys = admissionPending(scope) ? undefined : sourceKeysFor(picked)
    if (Array.isArray(keys)) return uploadStaged(stageAll(picked, keys), scope)
    const epoch = admissionEpoch
    const names = picked.map(({ name }) => name)
    const staged = await queueAdmission(
      scope,
      async () => {
        for (;;) {
          const before = admissionState()
          const sourceKeys = await sourceKeysFor(picked)
          if (!isAdmissionCurrent(scope, epoch)) {
            reportIfSwitchedAway(scope, epoch, names)
            return undefined
          }
          if (admissionState() === before) return stageAll(picked, sourceKeys)
        }
      },
      names,
    )
    if (!staged) return []
    if (!isAdmissionCurrent(scope, epoch)) {
      rollBack(staged)
      reportIfSwitchedAway(scope, epoch, names)
      return []
    }
    return uploadStaged(staged, scope)
  }

  /** Takes back chips an admission staged after it stopped being current. */
  function rollBack(staged: readonly FileStaging[]): void {
    for (const item of staged) {
      if (item.outcome !== 'upload' && item.outcome !== 'staged') continue
      discard(item.id)
      settle(item.id)
    }
  }

  /**
   * A pick or drop that waited on a comparison is dropped, not moved, when
   * the user switches chats first; say so instead of losing it silently.
   * Canceling every upload (the panel closing) is not reported.
   */
  function reportIfSwitchedAway(
    scope: string,
    epoch: number,
    names: readonly string[] | undefined,
  ): void {
    if (!names?.length || epoch !== admissionEpoch) return
    if (currentDraftScope() === scope) return
    options.onError?.(
      i18n.global.t('agent.attachmentDiscardedOnSwitch', {
        name: names.join(', '),
      }),
    )
  }

  /**
   * A pick made while the tray is full cannot add an attachment, so its
   * comparison only decides which rejection to report and never holds the
   * send. Capacity is judged when the pick is made, and so is the rejection:
   * a send that clears the tray mid-comparison must not turn a duplicate of
   * a sent file into a turn-limit report.
   */
  async function rejectAtCapacity(
    picked: readonly File[],
    scope: string,
  ): Promise<string[]> {
    const epoch = admissionEpoch
    const keysAtPick = new Set(
      options.staged().flatMap(({ sourceKey }) => sourceKey ?? []),
    )
    const sourceKeys = await sourceKeysFor(picked)
    if (!isAdmissionCurrent(scope, epoch)) return []
    const duplicates: string[] = []
    let tooMany = false
    for (const [index, file] of picked.entries()) {
      if (isAgentAttachable(file) && hasUnacceptableSize(file)) continue
      if (keysAtPick.has(sourceKeys[index])) duplicates.push(file.name)
      else tooMany = true
    }
    if (duplicates.length) options.onDuplicate?.(duplicates)
    if (tooMany) reportTurnLimit()
    return []
  }

  function isAdmissionCurrent(scope: string, epoch: number): boolean {
    return epoch === admissionEpoch && currentDraftScope() === scope
  }

  function admissionPending(scope: string): boolean {
    return admissionTurns.value.some((turn) => turn.scope === scope)
  }

  /**
   * Runs `admitNow` after every earlier admission still pending in this draft,
   * so the tray keeps the order the user added things in. With none pending it
   * runs synchronously. Resolves `undefined`, without running it, when uploads
   * are canceled or the draft changes first.
   */
  function inAdmissionOrder<T>(
    admitNow: () => T | Promise<T>,
    names?: readonly string[],
  ): T | Promise<T | undefined> {
    const scope = currentDraftScope()
    if (!admissionPending(scope)) return admitNow()
    return queueAdmission(scope, admitNow, names)
  }

  async function queueAdmission<T>(
    scope: string,
    admitNow: () => T | Promise<T>,
    names?: readonly string[],
  ): Promise<T | undefined> {
    const epoch = admissionEpoch
    const canceled = admissionsCanceled.signal
    let stop = () => {}
    const stopped = new Promise<undefined>((resolve) => {
      stop = () => resolve(undefined)
    })
    canceled.addEventListener('abort', stop, { once: true })
    const token = { scope }
    admissionTurns.value = [...admissionTurns.value, token]
    const turn = (admissions.get(scope) ?? Promise.resolve()).then(() => {
      if (isAdmissionCurrent(scope, epoch)) return admitNow()
      reportIfSwitchedAway(scope, epoch, names)
      return undefined
    })
    const settled = turn.then(
      () => undefined,
      () => undefined,
    )
    admissions.set(scope, settled)
    try {
      return await Promise.race([turn, stopped])
    } finally {
      canceled.removeEventListener('abort', stop)
      if (admissions.get(scope) === settled) admissions.delete(scope)
      admissionTurns.value = admissionTurns.value.filter(
        (pending) => pending !== token,
      )
    }
  }

  function admissionState(): string {
    return JSON.stringify([
      options.staged().map(({ id }) => id),
      options.removedSourceKeys?.() ?? [],
    ])
  }

  function stageAll(
    picked: readonly File[],
    sourceKeys: readonly string[],
  ): FileStaging[] {
    const staged = picked.map((file, index) =>
      stageFile(file, sourceKeys[index]),
    )
    const duplicates = staged.flatMap(({ file, outcome }) =>
      outcome === 'duplicate' ? [file.name] : [],
    )
    if (duplicates.length) options.onDuplicate?.(duplicates)
    if (staged.some(({ outcome }) => outcome === 'too_many')) reportTurnLimit()
    return staged
  }

  async function uploadStaged(
    staged: readonly FileStaging[],
    scope: string,
  ): Promise<string[]> {
    const sources = (
      await Promise.all(
        staged.map(async (item) => {
          if (item.outcome !== 'upload') return undefined
          if (
            (await uploadSourceFile(item.id, item.file, scope)) === 'uploaded'
          )
            return { id: item.id, file: item.file }
          return undefined
        }),
      )
    ).flatMap((source) => (source ? [source] : []))
    if (sources.length) {
      void attachDerivedWorkflows(sources, scope)
      options.onUploaded?.()
    }
    return sources.map(({ id }) => id)
  }

  async function addFiles(files: Iterable<File>): Promise<boolean> {
    return (await uploadFiles(files)).length > 0
  }

  async function addFile(file: File): Promise<string | undefined> {
    const [id] = await uploadFiles([file])
    return id
  }

  return {
    addDeferredFile,
    addFile,
    addFiles,
    addUnsupportedAsset,
    inAdmissionOrder,
    cancelUpload,
    cancelAllUploads,
    forgetUploads,
    derivingWorkflow: computed(
      () =>
        admissionPending(currentDraftScope()) ||
        Array.from(deriving.value).some(hasCurrentSource),
    ),
  }
}
