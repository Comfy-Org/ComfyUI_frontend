import { getWorkflowDataFromFile } from '@/scripts/metadata/parser'
import { parseJsonWithNonFinite } from '@/utils/jsonUtil'

const DERIVED_SUFFIX = '.workflow.json'
const MAX_WORKFLOW_METADATA_BYTES = 10 * 1024 * 1024
const SHARED_READER_PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47]
const PNG_CHUNK_START_OFFSET = 8
const PNG_TEXT_CHUNKS = new Set(['tEXt', 'comf', 'iTXt'])

export const DERIVED_WORKFLOW_SOURCE_PREFIX = 'derived-workflow:'

/**
 * Why one lift attempt ended the way it did.
 *
 * `no_workflow` is the overwhelmingly common and entirely healthy case, so a
 * bare lifted/not-lifted counter would say nothing: it would bury a parser
 * regression under every ordinary photo someone attaches. `prompt_only` is the
 * image that carries an API-format `prompt` and no editor graph, which is the
 * case BE-4259 owns and the one worth sizing before anyone builds it.
 * `not_editor_workflow` is a `workflow` entry that parses but is not an editor
 * graph.
 */
export type EmbeddedWorkflowLiftOutcome =
  | 'lifted'
  | 'unsupported_type'
  | 'oversized_metadata'
  | 'parser_error'
  | 'no_workflow'
  | 'prompt_only'
  | 'too_large'
  | 'parse_error'
  | 'not_editor_workflow'
  | 'serialize_error'

/** One lift attempt. Counts and reason codes only: never the graph or the file name. */
export interface EmbeddedWorkflowLiftReport {
  outcome: EmbeddedWorkflowLiftOutcome
  /** Serialized workflow size, set only when that size is known and meaningful. */
  workflowBytes?: number
}

function stripExtension(name: string): string {
  return name.replace(/\.[^./\\]+$/, '') || name
}

export function derivedWorkflowName(sourceName: string): string {
  return `${stripExtension(sourceName)}${DERIVED_SUFFIX}`
}

const WORKFLOW_BEARING_IMAGE = /\.(png|webp|avif)$/i

export function canCarryEmbeddedWorkflow(file: File): boolean {
  return (
    WORKFLOW_BEARING_IMAGE.test(file.name) &&
    (file.type === '' ||
      file.type === 'application/octet-stream' ||
      /^image\/(png|webp|avif)$/.test(file.type))
  )
}

function looksLikeEditorWorkflow(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || !('nodes' in value))
    return false
  return Array.isArray(value.nodes) && value.nodes.length > 0
}

function parseWorkflow(raw: string | object): unknown {
  return typeof raw === 'string' ? parseJsonWithNonFinite(raw) : raw
}

type PngChunk = {
  type: string
  dataStart: number
  dataEnd: number
  nextOffset: number
}

function readPngChunk(
  bytes: Uint8Array,
  view: DataView,
  offset: number,
): PngChunk | undefined {
  if (offset + 12 > bytes.length) return undefined
  const length = view.getUint32(offset)
  const dataStart = offset + 8
  const dataEnd = dataStart + length
  if (dataEnd + 4 > bytes.length) return undefined
  return {
    type: String.fromCharCode(...bytes.subarray(offset + 4, offset + 8)),
    dataStart,
    dataEnd,
    nextOffset: dataEnd + 4,
  }
}

function isBoundedPngTextChunk(bytes: Uint8Array, chunk: PngChunk): boolean {
  if (!PNG_TEXT_CHUNKS.has(chunk.type)) return true
  if (chunk.dataEnd - chunk.dataStart > MAX_WORKFLOW_METADATA_BYTES)
    return false
  const keywordLength = bytes
    .subarray(chunk.dataStart, chunk.dataEnd)
    .indexOf(0)
  if (keywordLength < 0) return false
  return (
    chunk.type !== 'iTXt' || bytes[chunk.dataStart + keywordLength + 1] !== 1
  )
}

function hasPngSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= SHARED_READER_PNG_MAGIC.length &&
    SHARED_READER_PNG_MAGIC.every((byte, index) => bytes[index] === byte)
  )
}

async function hasBoundedPngMetadata(file: File): Promise<boolean> {
  if (file.type !== 'image/png') return true
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!hasPngSignature(bytes)) return true
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = PNG_CHUNK_START_OFFSET
  while (offset < bytes.length) {
    const chunk = readPngChunk(bytes, view, offset)
    if (!chunk || !isBoundedPngTextChunk(bytes, chunk)) return false
    if (chunk.type === 'IEND') return true
    offset = chunk.nextOffset
  }
  return false
}

/**
 * Lift the workflow out of an image, reporting why when nothing comes back.
 *
 * `report` is optional and additive on purpose: every existing caller keeps the
 * plain `File | undefined` contract, and the user-visible behavior is unchanged.
 * Failure stays silent to the user; it stops being silent to us.
 */
export async function deriveWorkflowFile(
  file: File,
  report?: (lift: EmbeddedWorkflowLiftReport) => void,
): Promise<File | undefined> {
  const fail = (outcome: EmbeddedWorkflowLiftOutcome): undefined => {
    report?.({ outcome })
    return undefined
  }
  if (!canCarryEmbeddedWorkflow(file)) return fail('unsupported_type')

  const parserFile =
    file.type === '' || file.type === 'application/octet-stream'
      ? new File([file], file.name, {
          type: `image/${file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase()}`,
          lastModified: file.lastModified,
        })
      : file

  if (!(await hasBoundedPngMetadata(parserFile)))
    return fail('oversized_metadata')

  let metadata
  try {
    metadata = await getWorkflowDataFromFile(parserFile)
  } catch {
    return fail('parser_error')
  }

  const raw = metadata?.workflow
  if (!raw) return fail(metadata?.prompt ? 'prompt_only' : 'no_workflow')
  if (typeof raw === 'string' && raw.length > MAX_WORKFLOW_METADATA_BYTES) {
    report?.({ outcome: 'too_large', workflowBytes: raw.length })
    return undefined
  }

  let workflow: unknown
  try {
    workflow = parseWorkflow(raw)
  } catch {
    return fail('parse_error')
  }
  if (!looksLikeEditorWorkflow(workflow)) return fail('not_editor_workflow')

  let serialized: string
  try {
    serialized = JSON.stringify(workflow)
  } catch {
    return fail('serialize_error')
  }

  const derived = new File([serialized], derivedWorkflowName(file.name), {
    type: 'application/json',
  })
  report?.({ outcome: 'lifted', workflowBytes: derived.size })
  return derived
}
