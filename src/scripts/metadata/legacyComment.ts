import type {
  ComfyApiWorkflow,
  ComfyWorkflowJSON,
} from '@comfyorg/graph-model/workflowSchema'

import type { ComfyMetadata } from '@/types/metadataTypes'
import { parseJsonWithNonFinite } from '@/utils/jsonUtil'

type LegacyCommentBlob = {
  workflow?: ComfyWorkflowJSON | string
  prompt?: ComfyApiWorkflow | string
}

type JsonValue =
  | LegacyCommentBlob
  | unknown[]
  | string
  | number
  | boolean
  | null

const parseBlob = (comment: string): LegacyCommentBlob | null => {
  try {
    const parsed = parseJsonWithNonFinite<JsonValue>(comment)
    if (typeof parsed !== 'object' || parsed === null) return null
    return Array.isArray(parsed) ? null : parsed
  } catch {
    return null
  }
}

const readField = <T extends object>(
  value: T | string | undefined,
): T | undefined => {
  if (typeof value !== 'string') return value
  try {
    const parsed = parseJsonWithNonFinite<T | string | number | boolean | null>(
      value,
    )
    return typeof parsed === 'object' && parsed !== null ? parsed : undefined
  } catch {
    return undefined
  }
}

export function getFromLegacyComment(comment: string): ComfyMetadata {
  const blob = parseBlob(comment)
  if (!blob) return {}

  const metadata: ComfyMetadata = {}
  const workflow = readField(blob.workflow)
  if (workflow) metadata.workflow = workflow
  const prompt = readField(blob.prompt)
  if (prompt) metadata.prompt = prompt
  return metadata
}

export function withLegacyCommentFallback(
  metadata: ComfyMetadata,
  comment: unknown,
): ComfyMetadata {
  if (metadata.workflow || metadata.prompt) return metadata
  if (typeof comment !== 'string') return metadata
  return { ...metadata, ...getFromLegacyComment(comment) }
}
