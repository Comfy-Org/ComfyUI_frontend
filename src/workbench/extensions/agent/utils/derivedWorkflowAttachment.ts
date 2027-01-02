import { IncompleteMetadataScan } from '@/scripts/metadata/exif'
import { JxlReadError } from '@/scripts/metadata/jxl'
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
  | 'unreadable_metadata'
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

type PngPreflight = 'ok' | 'oversized_metadata' | 'unreadable_metadata'

function preflightPngTextChunk(
  bytes: Uint8Array,
  chunk: PngChunk,
): PngPreflight {
  if (!PNG_TEXT_CHUNKS.has(chunk.type)) return 'ok'
  if (chunk.dataEnd - chunk.dataStart > MAX_WORKFLOW_METADATA_BYTES)
    return 'oversized_metadata'
  const keywordLength = bytes
    .subarray(chunk.dataStart, chunk.dataEnd)
    .indexOf(0)
  if (keywordLength < 0) return 'unreadable_metadata'
  if (chunk.type !== 'iTXt') return 'ok'
  const flagIndex = chunk.dataStart + keywordLength + 1
  if (bytes[flagIndex] === 1) return 'unreadable_metadata'
  // Uncompressed iTXt: flag, method, language\0, translated keyword\0, text.
  const fields = bytes.subarray(flagIndex + 2, chunk.dataEnd)
  const languageEnd = fields.indexOf(0)
  if (languageEnd < 0) return 'unreadable_metadata'
  return fields.indexOf(0, languageEnd + 1) < 0 ? 'unreadable_metadata' : 'ok'
}

function hasPngSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= SHARED_READER_PNG_MAGIC.length &&
    SHARED_READER_PNG_MAGIC.every((byte, index) => bytes[index] === byte)
  )
}

async function preflightPngMetadata(file: File): Promise<PngPreflight> {
  if (file.type !== 'image/png') return 'ok'
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!hasPngSignature(bytes)) return 'ok'
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = PNG_CHUNK_START_OFFSET
  while (offset < bytes.length) {
    const chunk = readPngChunk(bytes, view, offset)
    if (!chunk) return 'unreadable_metadata'
    const verdict = preflightPngTextChunk(bytes, chunk)
    if (verdict !== 'ok') return verdict
    if (chunk.type === 'IEND') return 'ok'
    offset = chunk.nextOffset
  }
  return 'unreadable_metadata'
}

/** An API-format prompt maps node ids to objects that each name a `class_type`. */
function looksLikeApiPrompt(value: unknown): boolean {
  let prompt = value
  if (typeof prompt === 'string') {
    try {
      prompt = parseJsonWithNonFinite(prompt)
    } catch {
      return false
    }
  }
  if (typeof prompt !== 'object' || prompt === null || Array.isArray(prompt))
    return false
  const nodes = Object.values(prompt)
  return (
    nodes.length > 0 &&
    nodes.every(
      (node) =>
        typeof node === 'object' &&
        node !== null &&
        'class_type' in node &&
        typeof node.class_type === 'string',
    )
  )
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

  const preflight = await preflightPngMetadata(parserFile)
  if (preflight !== 'ok') return fail(preflight)

  let metadata
  try {
    metadata = await getWorkflowDataFromFile(parserFile)
  } catch {
    return fail('parser_error')
  }

  if (
    metadata instanceof JxlReadError ||
    metadata instanceof IncompleteMetadataScan
  )
    return undefined
  const raw = metadata?.workflow
  if (!raw)
    return fail(
      looksLikeApiPrompt(metadata?.prompt) ? 'prompt_only' : 'no_workflow',
    )
  if (typeof raw === 'string') {
    // The ceiling is in bytes; `raw.length` counts UTF-16 code units, which
    // undercounts any non-ASCII text.
    const workflowBytes = new TextEncoder().encode(raw).byteLength
    if (workflowBytes > MAX_WORKFLOW_METADATA_BYTES) {
      report?.({ outcome: 'too_large', workflowBytes })
      return undefined
    }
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
