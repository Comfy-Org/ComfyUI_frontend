import type { NodeExecutionOutput } from '@comfyorg/api-client/executionTypes'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import {
  filterPreviewableResults,
  isAudioResult,
  isImageResult,
  isVideoResult,
} from '@comfyorg/api-client/results/resultItem'
import { createLeafNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { computed, shallowReactive } from 'vue'
import type { ComputedRef } from 'vue'

import {
  isMediaPreviewWidgetName,
  ownPreviewName,
} from '@/core/graph/subgraph/preview/mediaPreviewName'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useWidgetPreviewDisplayStore } from '@/stores/widgetPreviewDisplayStore'
import { useWidgetPreviewFitStore } from '@/stores/widgetPreviewFitStore'
import { getNodeByExecutionId } from '@/utils/graphTraversalUtil'
import { isVideoOutput } from '@/utils/litegraphUtil'

interface MediaContext {
  readonly prefersVideo: boolean
}

const MEDIA_KINDS = [
  {
    type: 'image',
    matches: (item: AugmentedResultItem, context: MediaContext) =>
      isImageResult(item) &&
      !context.prefersVideo &&
      !isVideoResult(item) &&
      !isAudioResult(item),
  },
  { type: 'video', matches: isVideoResult },
  { type: 'audio', matches: isAudioResult },
] as const

type NodePreviewMediaType = (typeof MEDIA_KINDS)[number]['type']

/** One independently rendered piece of a node preview. */
export type NodePreviewPart =
  | { readonly kind: 'live'; readonly source: string; readonly url: string }
  | {
      readonly kind: 'media'
      readonly type: NodePreviewMediaType
      readonly items: AugmentedResultItem[]
    }

export type NodeMediaPart = Extract<NodePreviewPart, { kind: 'media' }>
type NodeLivePart = Extract<NodePreviewPart, { kind: 'live' }>

interface NodePreviewContent {
  readonly source: string
  readonly outputs: NodeExecutionOutput | undefined
  readonly liveUrls: readonly string[] | undefined
}

interface NodePreviewSources extends NodePreviewContent {
  readonly items: readonly AugmentedResultItem[]
  readonly mediaTypeHint: LGraphNode['previewMediaType']
  readonly hasVideoInput: boolean
}

function prefersVideo({
  items,
  outputs,
  mediaTypeHint,
  hasVideoInput,
}: NodePreviewSources): boolean {
  return (
    (isVideoOutput(outputs) && items.some(isVideoResult)) ||
    mediaTypeHint === 'video' ||
    (!mediaTypeHint && hasVideoInput)
  )
}

function mediaParts(sources: NodePreviewSources): NodeMediaPart[] {
  const previewable = filterPreviewableResults(sources.items)
  const context = {
    prefersVideo: prefersVideo({ ...sources, items: previewable }),
  }
  const kindOf = (item: AugmentedResultItem) =>
    MEDIA_KINDS.find((kind) => kind.matches(item, context))?.type
  return MEDIA_KINDS.flatMap(({ type }): NodeMediaPart[] => {
    const items = previewable.filter((item) => kindOf(item) === type)
    return items.length ? [{ kind: 'media', type, items }] : []
  })
}

/** Splits a node's live frame and outputs into parts: the live frame first, then one part per media kind. */
export function computeNodePreview(
  sources: NodePreviewSources,
): NodePreviewPart[] {
  const url = sources.liveUrls?.at(-1)
  const live: NodeLivePart[] = url
    ? [{ kind: 'live', source: sources.source, url }]
    : []
  return [...live, ...mediaParts(sources)]
}

/** The preview `node` shows for the given content, such as one instance's outputs. */
export function nodePreviewOf(
  node: LGraphNode,
  content: NodePreviewContent,
): NodePreviewPart[] {
  return computeNodePreview({
    ...content,
    items: content.outputs
      ? useNodeOutputStore().getNodeOutputItems(node, content.outputs)
      : [],
    mediaTypeHint: node.previewMediaType,
    hasVideoInput: node.inputs.some((input) => input.type === 'VIDEO'),
  })
}

const previewComputeds = new WeakMap<
  LGraphNode,
  ComputedRef<NodePreviewPart[]>
>()

/**
 * A node's preview from its own outputs and live frames, memoized per node
 * instance and recomputed when they change.
 */
export function nodePreview(node: LGraphNode): readonly NodePreviewPart[] {
  let preview = previewComputeds.get(node)
  if (!preview) {
    const store = useNodeOutputStore()
    preview = computed(() =>
      nodePreviewOf(node, {
        source: String(node.id),
        outputs: store.getNodeOutputs(node),
        liveUrls: store.getNodePreviews(node),
      }),
    )
    previewComputeds.set(node, preview)
  }
  return preview.value
}

function interiorLiveParts(
  rootGraph: LGraph,
  sources: ReadonlyArray<{ executionId: string; urls: readonly string[] }>,
): NodeLivePart[] {
  return sources.flatMap(({ executionId, urls }): NodeLivePart[] => {
    const url = urls.at(-1)
    const bubbledToNestedHost = getNodeByExecutionId(
      rootGraph,
      executionId,
    )?.isSubgraphNode()
    return url && !bubbledToNestedHost
      ? [{ kind: 'live', source: executionId, url }]
      : []
  })
}

/**
 * The live frames running inside a subgraph node, one part per interior
 * source not in `shownElsewhere`. A node whose instance path is unknown shows
 * the latest frame any interior node sent it, unless a source is shown elsewhere.
 */
export function activityInside(
  node: LGraphNode,
  shownElsewhere: ReadonlySet<string>,
): NodeLivePart[] {
  const store = useNodeOutputStore()
  const hostExecutionId = createLeafNodeExecutionId(node.id)
  if (node.graph && node.graph === node.graph.rootGraph && hostExecutionId)
    return interiorLiveParts(
      node.graph,
      store.getPreviewImagesInside(hostExecutionId),
    ).filter(({ source }) => !shownElsewhere.has(source))
  const url = store.getNodePreviews(node)?.at(-1)
  return url && !shownElsewhere.size
    ? [{ kind: 'live', source: String(node.id), url }]
    : []
}

const LIVE_PREVIEW_NODE_TYPES = new Set([
  'KSampler',
  'KSamplerAdvanced',
  'GLSLShader',
])
const MEDIA_INPUT_TYPES = new Set(['IMAGE', 'VIDEO', 'AUDIO', 'MASK'])
const NON_MEDIA_OUTPUT_NODE_TYPES = new Set([
  'SaveImageDataSetToFolder',
  'SaveImageTextDataSetToFolder',
  'SaveImageWebsocket',
])

function typeParts({ type }: { type: unknown }): string[] {
  return typeof type === 'string'
    ? type.split(',').map((part) => part.trim())
    : []
}

function willShowPreview(node: LGraphNode): boolean {
  const nodeDef = useNodeDefStore().fromLGraphNode(node)
  return pendingServerFact(
    'BE-28119',
    LIVE_PREVIEW_NODE_TYPES.has(node.type) ||
      (!!nodeDef?.output_node &&
        Object.values(nodeDef.inputs)
          .flatMap(typeParts)
          .some((part) => MEDIA_INPUT_TYPES.has(part))),
  )
}

function isKnownWithoutMediaPreview(node: LGraphNode): boolean {
  const nodeDef = useNodeDefStore().fromLGraphNode(node)
  return pendingServerFact(
    'BE-28119',
    NON_MEDIA_OUTPUT_NODE_TYPES.has(node.type) ||
      (!!nodeDef &&
        [...Object.values(nodeDef.inputs), ...nodeDef.outputs]
          .flatMap(typeParts)
          .some((part) => part.startsWith('FILE_3D'))),
  )
}

function hasPreviewNow(node: LGraphNode): boolean {
  return (
    !!node.widgets?.some((widget) => isMediaPreviewWidgetName(widget.name)) ||
    !!useNodeOutputStore().getNodeOutputs(node)?.images?.length
  )
}

/** Whether `node` can show a media preview, whether or not it has run yet. */
export function canHavePreview(node: LGraphNode): boolean {
  return willShowPreview(node) || hasPreviewNow(node)
}

/** Whether a subgraph exposes `node`'s preview without being asked: as {@link canHavePreview}, minus 3D and dataset nodes the interim rule wrongly counts. */
export function exposesPreviewByDefault(node: LGraphNode): boolean {
  return (
    hasPreviewNow(node) ||
    (willShowPreview(node) && !isKnownWithoutMediaPreview(node))
  )
}

/** How a preview region shows: by its content, reserved before content arrives, or not at all. */
export type PreviewDisplay = 'auto' | 'shown' | 'hidden'

function previewDisplayId(node: LGraphNode, name: string) {
  return node.graph
    ? widgetId(node.graph.rootGraph.id, node.id, name)
    : undefined
}

/** The display the user chose for `node`'s preview `name`, or `auto` when they chose none. */
export function chosenPreviewDisplay(
  node: LGraphNode,
  name = ownPreviewName(node),
  id = previewDisplayId(node, name),
): PreviewDisplay {
  return (id && useWidgetPreviewDisplayStore().get(id)?.mode) || 'auto'
}

/**
 * How `node`'s preview `name` shows: the user's choice, else hidden when an
 * extension hides output images. `id` overrides the preview's identity.
 */
export function previewDisplay(
  node: LGraphNode,
  name = ownPreviewName(node),
  id = previewDisplayId(node, name),
): PreviewDisplay {
  const chosen = chosenPreviewDisplay(node, name, id)
  if (chosen !== 'auto') return chosen
  return node.hideOutputImages ? 'hidden' : 'auto'
}

/** Whether the user asked `node`'s preview `name` to size the node to its media, leaving no gaps. */
export function previewFitsMedia(
  node: LGraphNode,
  name = ownPreviewName(node),
  id = previewDisplayId(node, name),
): boolean {
  return !!id && !!useWidgetPreviewFitStore().get(id)?.fit
}

const pendingMediaFits = shallowReactive(new Set<string>())

/** Asks the rendered node to size itself once to `node`'s preview media. */
export function requestPreviewMediaFit(
  node: LGraphNode,
  name = ownPreviewName(node),
): void {
  const id = previewDisplayId(node, name)
  if (id) pendingMediaFits.add(id)
}

/** Whether a media fit is waiting for the preview `id`. */
export function isPreviewMediaFitPending(id: string): boolean {
  return pendingMediaFits.has(id)
}

/** Clears the media fit waiting for the preview `id`. */
export function settlePreviewMediaFit(id: string): void {
  pendingMediaFits.delete(id)
}

/** Records whether `node`'s preview `name` sizes the node to its media. */
export function setPreviewFitsMedia(
  node: LGraphNode,
  { fits }: { fits: boolean },
  name = ownPreviewName(node),
): void {
  const id = previewDisplayId(node, name)
  if (id) useWidgetPreviewFitStore().set(id, fits ? { fit: true } : undefined)
}

/** Records the user's display choice for `node`'s preview `name`; `auto` clears it. */
export function setPreviewDisplay(
  node: LGraphNode,
  display: PreviewDisplay,
  name = ownPreviewName(node),
): void {
  const id = previewDisplayId(node, name)
  if (!id) return
  useWidgetPreviewDisplayStore().set(
    id,
    display === 'auto' ? undefined : { mode: display },
  )
}
