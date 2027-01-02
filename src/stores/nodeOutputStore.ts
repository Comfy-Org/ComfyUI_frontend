import type {
  ExecutedWsMessage,
  ResultItem,
} from '@comfyorg/api-client/executionTypes'
import type { ResultItemType } from '@comfyorg/api-client/resultItemTypeSchema'
import { parseNodeOutput } from '@comfyorg/api-client/results/resultItemParsing'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import {
  createNodeLocatorId,
  parseNodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import type {
  NodeExecutionId,
  NodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useTimeoutFn } from '@vueuse/core'
import { mapKeys } from 'es-toolkit'
import { defineStore } from 'pinia'
import { ref, toRaw } from 'vue'

import type {
  LGraph,
  LGraphNode,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { runImageOutput } from '@/platform/telemetry/runImageOutput'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { clone } from '@/scripts/utils'
import { parseAnnotatedPath } from '@/utils/createAnnotatedPath'
import { parseFilePath } from '@/utils/formatUtil'
import {
  executionIdToNodeLocatorId,
  getNodeByLocatorId,
} from '@/utils/graphTraversalUtil'
import { parseImageWidgetValue } from '@/utils/imageUtil'
import {
  isAnimatedOutput,
  isVideoNode,
  resolveNode,
} from '@/utils/litegraphUtil'
import { isInputPreviewOutput, mergeNodeOutput } from '@/utils/nodeOutputUtil'
import {
  releaseSharedObjectUrl,
  retainSharedObjectUrl,
} from '@/utils/objectUrlUtil'
import { resultItemPreviewUrl, resultItemUrl } from '@/utils/resultItemUrl'

const PREVIEW_REVOKE_DELAY_MS = 400

const createOutputs = (
  filenames: string[],
  type: ResultItemType,
  isAnimated: boolean,
): ExecutedWsMessage['output'] => {
  return {
    images: filenames.map((image) => ({ type, ...parseFilePath(image) })),
    animated: filenames.map((image) => {
      const { filepath } = parseAnnotatedPath(image, type)
      return (
        isAnimated && (filepath.endsWith('.webp') || filepath.endsWith('.png'))
      )
    }),
  }
}

function isResolvedPreviewOf(
  output: ExecutedWsMessage['output'] | undefined,
  widgetValue: string,
): boolean {
  const images = output?.images ?? []
  if (images.length !== 1 || !images[0].preview_id) return false
  const [image] = images
  const { filename, subfolder, type } = parseImageWidgetValue(widgetValue)
  return (
    image.filename === filename &&
    (image.subfolder ?? '') === subfolder &&
    image.type === type
  )
}

const isResultItem = (
  image: ResultItem | null | undefined,
): image is ResultItem => image != null

/**
 * Output entries can carry non-string fields (ComfyUI adds a `metadata`
 * object with media properties). Only scalar fields belong on a `/view`
 * query; objects would serialize as `[object Object]`.
 */
function viewQueryParams(image: Record<string, unknown>): URLSearchParams {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(image)) {
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    )
      params.set(key, String(value))
  }
  return params
}

interface SetOutputOptions {
  merge?: boolean
}

type NodePreviewMap = Partial<Record<string, string[]>>
type RuntimeOutput = Pick<ExecutedWsMessage['output'], 'animated'> & {
  images?: (ResultItem | null)[]
}

function nextOutput(
  existing: ExecutedWsMessage['output'] | undefined,
  incoming: ExecutedWsMessage['output'] | ResultItem,
  options: SetOutputOptions,
): ExecutedWsMessage['output'] {
  const incomingImages = 'images' in incoming ? incoming.images : undefined
  const hasIncomingImages =
    Array.isArray(incomingImages) && incomingImages.length > 0
  const outputs =
    !hasIncomingImages && isInputPreviewOutput(existing)
      ? { ...incoming, images: existing.images }
      : incoming
  return options.merge && existing
    ? mergeNodeOutput(existing, outputs)
    : outputs
}

interface ExecutedWrite {
  readonly incoming: ExecutedWsMessage['output'] | ResultItem
  readonly options: SetOutputOptions
}

function executedWrite(
  node: LGraphNode | undefined,
  outputs: ExecutedWsMessage['output'] | ResultItem | null | undefined,
  options: SetOutputOptions,
): ExecutedWrite | undefined {
  if (outputs != null) return { incoming: outputs, options }
  const textNode =
    node?.comfyClass === 'PreviewAny' || node?.comfyClass === 'SaveText'
  return textNode ? { incoming: {}, options: {} } : undefined
}

interface InstanceOutput {
  readonly output: ExecutedWsMessage['output']
  readonly generation: symbol
}

function locatesInGraph(
  rootGraph: LGraph | undefined,
  nodeLocatorId: string,
): boolean {
  const subgraphUuid = parseNodeLocatorId(nodeLocatorId)?.subgraphUuid
  return !subgraphUuid || !!rootGraph?.subgraphs.has(subgraphUuid)
}

export const useNodeOutputStore = defineStore('nodeOutput', () => {
  const workflowStore = useWorkflowStore()
  const { nodeIdToNodeLocatorId, nodeToNodeLocatorId } = workflowStore
  const scheduledRevoke: Partial<Record<NodeLocatorId, { stop: () => void }>> =
    {}
  const latestPreview = ref<string[]>([])
  /**
   * Previews belonging to open-but-inactive workflows, keyed by workflow path.
   * The stash owns the object URL retain taken when the previews were set.
   */
  const stashedPreviews = new Map<string, NodePreviewMap>()

  function scheduleRevoke(locator: NodeLocatorId, cb: () => void) {
    scheduledRevoke[locator]?.stop()

    const { stop } = useTimeoutFn(() => {
      delete scheduledRevoke[locator]
      cb()
    }, PREVIEW_REVOKE_DELAY_MS)

    scheduledRevoke[locator] = { stop }
  }

  const nodeOutputs = ref<Partial<Record<string, ExecutedWsMessage['output']>>>(
    {
      ...useApp().nodeOutputs,
    },
  )
  const instanceOutputs = ref<Partial<Record<NodeExecutionId, InstanceOutput>>>(
    {},
  )
  const generationOf = new WeakMap<object, symbol>()
  const instanceLivePreviews = ref<Partial<Record<NodeExecutionId, string>>>({})
  const nodePreviewImages = ref<NodePreviewMap>(
    Object.fromEntries(
      Object.entries(useApp().nodePreviewImages).flatMap(([id, urls]) =>
        urls ? [[id, [...urls]]] : [],
      ),
    ),
  )

  function getNodeOutputs(
    node: LGraphNode,
  ): ExecutedWsMessage['output'] | undefined {
    return nodeOutputs.value[nodeToNodeLocatorId(node)]
  }

  function getNodePreviews(node: LGraphNode): string[] | undefined {
    return nodePreviewImages.value[nodeToNodeLocatorId(node)]
  }

  const isImageOutputs = (
    node: LGraphNode,
    outputs: RuntimeOutput,
  ): boolean => {
    if (isAnimatedOutput(outputs) || isVideoNode(node)) return false

    const images = outputs.images?.filter((image) => image !== null)
    if (!images?.length) return false

    if (images.some((image) => image.filename?.toLowerCase().endsWith('.svg')))
      return false

    return true
  }

  function getPreviewParam(
    node: LGraphNode,
    outputs: ExecutedWsMessage['output'],
  ): string {
    return isImageOutputs(node, outputs) ? useApp().getPreviewFormatParam() : ''
  }

  const randParamByOutputs = new WeakMap<object, string>()

  function randParamFor(outputs: ExecutedWsMessage['output']): string {
    const key = toRaw(outputs)
    let rand = randParamByOutputs.get(key)
    if (rand === undefined) {
      rand = useApp().getRandParam()
      randParamByOutputs.set(key, rand)
    }
    return rand
  }

  function getNodeOutputItems(
    node: LGraphNode,
    outputs = getNodeOutputs(node),
  ) {
    if (!outputs) return []
    const rand = randParamFor(outputs)
    return parseNodeOutput(node.id, outputs).map((item) => {
      const { filepath, rootFolder } = parseAnnotatedPath(
        item.filename,
        item.type,
      )
      const result = {
        ...item,
        filename:
          node.comfyClass === 'LoadImageOutput' ? item.filename : filepath,
        type: rootFolder,
      }
      const projected = {
        ...result,
        url: result.url ?? resultItemUrl(result) + rand,
        previewUrl: resultItemPreviewUrl(result, {
          previewFormat: getPreviewParam(node, outputs),
          rand,
        }),
      }
      runImageOutput.projectImage(outputs.images, item, projected)
      return projected
    })
  }

  function buildImageUrls(
    node: LGraphNode,
    outputs: ExecutedWsMessage['output'] | undefined,
  ): string[] | undefined {
    if (!outputs?.images?.length) return

    const rand = randParamFor(outputs)
    const previewParam = getPreviewParam(node, outputs)

    return outputs.images.filter(isResultItem).map((image) => {
      const filename = image.filename ?? ''
      const { filepath, rootFolder } = parseAnnotatedPath(filename, image.type)
      const params = viewQueryParams({
        ...image,
        filename: node.comfyClass === 'LoadImageOutput' ? filename : filepath,
        type: rootFolder,
      })
      return api.apiURL(`/view?${params}${previewParam}${rand}`)
    })
  }

  function getNodeImageUrls(
    node: LGraphNode,
    executionId?: NodeExecutionId,
  ): string[] | undefined {
    const previews = getNodePreviews(node)
    if (previews?.length) return previews

    return buildImageUrls(
      node,
      executionId
        ? instanceOutputOf(executionId, nodeToNodeLocatorId(node))
        : getNodeOutputs(node),
    )
  }

  function getNodeOutputByExecutionId(
    executionId: NodeExecutionId,
  ): ExecutedWsMessage['output'] | undefined {
    const locatorId = executionIdToNodeLocatorId(
      useApp().rootGraph,
      executionId,
    )
    if (!locatorId) return undefined
    return instanceOutputOf(executionId, locatorId)
  }

  function instanceOutputOf(
    executionId: NodeExecutionId,
    locatorId: NodeLocatorId,
  ): ExecutedWsMessage['output'] | undefined {
    const shared = nodeOutputs.value[locatorId]
    const own = instanceOutputs.value[executionId]
    return own && shared && generationOf.get(toRaw(shared)) === own.generation
      ? own.output
      : shared
  }

  function getNodePreviewImagesByExecutionId(
    executionId: NodeExecutionId,
  ): string[] | undefined {
    const live = instanceLivePreviews.value[executionId]
    if (live) return [live]
    const locatorId = executionIdToNodeLocatorId(
      useApp().rootGraph,
      executionId,
    )
    if (!locatorId) return undefined
    return nodePreviewImages.value[locatorId]
  }

  function getNodeImageUrlsByExecutionId(
    executionId: NodeExecutionId,
    node: LGraphNode,
  ): string[] | undefined {
    const previews = getNodePreviewImagesByExecutionId(executionId)
    if (previews?.length) return previews

    return buildImageUrls(node, getNodeOutputByExecutionId(executionId))
  }

  function cloneOutput(output: ExecutedWsMessage['output']) {
    const copied = clone(output)
    runImageOutput.mirrorImageOrigins(output.images, copied.images)
    return copied
  }

  function mirrorOutput(
    nodeLocatorId: NodeLocatorId,
    output: ExecutedWsMessage['output'],
  ) {
    useApp().nodeOutputs[nodeLocatorId] = cloneOutput(output)
  }

  function setOutputsByLocatorId(
    nodeLocatorId: NodeLocatorId,
    outputs: ExecutedWsMessage['output'] | ResultItem | null | undefined,
    options: SetOutputOptions = {},
  ) {
    if (outputs == null) return
    writeLocatorOutput(
      nodeLocatorId,
      nextOutput(nodeOutputs.value[nodeLocatorId], outputs, options),
    )
  }

  function writeLocatorOutput(
    nodeLocatorId: NodeLocatorId,
    output: ExecutedWsMessage['output'],
  ) {
    nodeOutputs.value[nodeLocatorId] = output
    mirrorOutput(nodeLocatorId, output)
  }

  function setNodeOutputs(
    node: LGraphNode | null | undefined,
    filenames: string | string[] | ResultItem,
    {
      folder = 'input',
      isAnimated = false,
    }: { folder?: ResultItemType; isAnimated?: boolean } = {},
  ) {
    if (!filenames || !node) return

    const locatorId = nodeToNodeLocatorId(node)
    if (!locatorId) return
    if (typeof filenames === 'string') {
      const existingOutput = nodeOutputs.value[locatorId]
      const outputs = createOutputs([filenames], folder, isAnimated)
      setOutputsByLocatorId(
        locatorId,
        isResolvedPreviewOf(existingOutput, filenames)
          ? { ...outputs, images: existingOutput?.images }
          : outputs,
      )
    } else if (!Array.isArray(filenames)) {
      setOutputsByLocatorId(locatorId, filenames)
    } else {
      const resultItems = createOutputs(filenames, folder, isAnimated)
      if (!resultItems.images?.length) return
      setOutputsByLocatorId(locatorId, resultItems)
    }
  }

  function setNodeOutputImages(
    node: LGraphNode,
    images: NonNullable<ExecutedWsMessage['output']['images']>,
  ) {
    const locatorId = nodeToNodeLocatorId(node)
    if (!locatorId) return

    setOutputsByLocatorId(locatorId, {
      ...nodeOutputs.value[locatorId],
      images,
    })
    node.images = images
  }

  /**
   * Replaces a node's output with exactly these images, dropping any media
   * metadata the previous output carried. `animated`, `video` and friends are
   * parallel to the images they were produced with, so an editor that rewrites
   * the image list wholesale must not inherit them.
   */
  function replaceNodeOutputImages(
    node: LGraphNode,
    images: NonNullable<ExecutedWsMessage['output']['images']>,
  ) {
    if (!images.length) return

    const locatorId = nodeToNodeLocatorId(node)
    if (!locatorId) return

    revokePreviewsByLocatorId(locatorId)
    setOutputsByLocatorId(locatorId, { images })
    node.images = images
  }

  function setNodeOutputsByExecutionId(
    executionId: NodeExecutionId,
    outputs: ExecutedWsMessage['output'] | ResultItem | null | undefined,
    options: SetOutputOptions = {},
  ) {
    const target = resolveExecutedNode(executionId)
    if (!target) {
      reportUnresolvedExecutionId(executionId, outputs)
      return
    }
    const write = executedWrite(target.node, outputs, options)
    if (write) writeInstanceOutput(executionId, target.locatorId, write)
  }

  function resolveExecutedNode(
    executionId: NodeExecutionId,
  ): { locatorId: NodeLocatorId; node?: LGraphNode } | undefined {
    const rootGraph = useApp().rootGraphOrUndefined
    const locatorId = executionIdToNodeLocatorId(rootGraph, executionId)
    if (!locatorId) return undefined
    if (!rootGraph) return { locatorId }
    const node = getNodeByLocatorId(rootGraph, locatorId)
    return node ? { locatorId, node } : undefined
  }

  function writeInstanceOutput(
    executionId: NodeExecutionId,
    locatorId: NodeLocatorId,
    { incoming, options }: ExecutedWrite,
  ) {
    const shared = nodeOutputs.value[locatorId]
    const generation =
      (shared && generationOf.get(toRaw(shared))) ?? Symbol(locatorId)
    const locatorOutput = nextOutput(shared, incoming, options)
    instanceOutputs.value[executionId] = {
      output: nextOutput(
        instanceOutputOf(executionId, locatorId),
        incoming,
        options,
      ),
      generation,
    }
    generationOf.set(toRaw(locatorOutput), generation)
    writeLocatorOutput(locatorId, locatorOutput)
  }

  function reportUnresolvedExecutionId(
    executionId: NodeExecutionId,
    outputs: ExecutedWsMessage['output'] | ResultItem | null | undefined,
  ) {
    const incomingImages =
      typeof outputs === 'object' && outputs !== null && 'images' in outputs
        ? outputs.images
        : undefined
    const filenames = Array.isArray(incomingImages)
      ? incomingImages
          .filter(isResultItem)
          .map((image) => image.filename)
          .filter((filename): filename is string => !!filename)
      : undefined
    reportError(new Error('No live node resolves the executed output'), {
      surface: 'graph',
      errorType: 'failure_resolving_node_output_execution_id',
      level: 'warning',
      sentryMode: 'never',
      tags: { executionId },
      context: {
        filenames: filenames?.length ? filenames : undefined,
      },
    })
  }

  function setNodePreviewsByExecutionId(
    executionId: NodeExecutionId,
    previewImages: string[],
  ) {
    const nodeLocatorId = executionIdToNodeLocatorId(
      useApp().rootGraph,
      executionId,
    )
    if (!nodeLocatorId) return
    setNodePreviewsByLocatorId(nodeLocatorId, previewImages)
    latestPreview.value = [...previewImages]
  }

  function setNodePreviewsByLocatorId(
    nodeLocatorId: NodeLocatorId,
    previewImages: string[],
  ) {
    const existingPreviews = nodePreviewImages.value[nodeLocatorId]
    scheduledRevoke[nodeLocatorId]?.stop()
    delete scheduledRevoke[nodeLocatorId]
    if (existingPreviews) {
      for (const url of existingPreviews) {
        releaseSharedObjectUrl(url)
      }
    }
    for (const url of previewImages) {
      retainSharedObjectUrl(url)
    }
    nodePreviewImages.value[nodeLocatorId] = [...previewImages]
    useApp().nodePreviewImages[nodeLocatorId] = [...previewImages]
  }

  function setNodePreviewsByNodeId(nodeId: NodeId, previewImages: string[]) {
    setNodePreviewsByLocatorId(nodeIdToNodeLocatorId(nodeId), previewImages)
  }

  function setInstanceLivePreview(executionId: NodeExecutionId, url?: string) {
    const previous = instanceLivePreviews.value[executionId]
    if (previous === url) return
    retainSharedObjectUrl(url)
    releaseSharedObjectUrl(previous)
    if (url) instanceLivePreviews.value[executionId] = url
    else delete instanceLivePreviews.value[executionId]
  }

  function clearInstanceLivePreviews() {
    for (const url of Object.values(instanceLivePreviews.value)) {
      releaseSharedObjectUrl(url)
    }
    instanceLivePreviews.value = {}
  }

  function revokePreviewsByExecutionId(executionId: NodeExecutionId) {
    const nodeLocatorId = executionIdToNodeLocatorId(
      useApp().rootGraph,
      executionId,
    )
    if (!nodeLocatorId) return
    scheduleRevoke(nodeLocatorId, () =>
      revokePreviewsByLocatorId(nodeLocatorId),
    )
  }

  function revokePreviewsByLocatorId(nodeLocatorId: NodeLocatorId) {
    const previews = nodePreviewImages.value[nodeLocatorId]
    if (!previews) return

    for (const url of previews) {
      releaseSharedObjectUrl(url)
    }

    delete nodePreviewImages.value[nodeLocatorId]
    delete useApp().nodePreviewImages[nodeLocatorId]
  }

  function releasePreviewUrls(previews: NodePreviewMap) {
    for (const urls of Object.values(previews)) {
      if (!urls) continue

      for (const url of urls) {
        releaseSharedObjectUrl(url)
      }
    }
  }

  function revokeAllPreviews() {
    clearInstanceLivePreviews()
    releasePreviewUrls(nodePreviewImages.value)
    nodePreviewImages.value = {}
    useApp().nodePreviewImages = {}
  }

  /** Release the previews held for a workflow that is going away. */
  function discardPreviewsForWorkflow(workflowPath: string) {
    const stashed = stashedPreviews.get(workflowPath)
    if (!stashed) return

    stashedPreviews.delete(workflowPath)
    releasePreviewUrls(stashed)
  }

  function discardClosedWorkflowPreviews() {
    const openPaths = new Set(workflowStore.openWorkflows.map((wf) => wf.path))
    for (const path of Array.from(stashedPreviews.keys())) {
      if (!openPaths.has(path)) discardPreviewsForWorkflow(path)
    }
  }

  function stashPreviewsForWorkflow(workflowPath: string) {
    clearInstanceLivePreviews()
    discardClosedWorkflowPreviews()

    const previews = nodePreviewImages.value
    if (Object.keys(previews).length) {
      discardPreviewsForWorkflow(workflowPath)
      stashedPreviews.set(workflowPath, previews)
    }
    nodePreviewImages.value = {}
    useApp().nodePreviewImages = {}
  }

  function addLivePreviewsToStash(workflowPath: string) {
    clearInstanceLivePreviews()
    const stashed = stashedPreviews.get(workflowPath)
    if (!stashed) {
      stashPreviewsForWorkflow(workflowPath)
      return
    }

    const superseded: Record<string, string[]> = {}
    for (const [nodeLocatorId, urls] of Object.entries(
      nodePreviewImages.value,
    )) {
      if (!urls) continue

      const replaced = stashed[nodeLocatorId]
      if (replaced) superseded[nodeLocatorId] = replaced
      stashed[nodeLocatorId] = urls
    }
    releasePreviewUrls(superseded)
    nodePreviewImages.value = {}
    useApp().nodePreviewImages = {}
  }

  function restorePreviewsForWorkflow(workflowPath: string | undefined) {
    if (!workflowPath) return

    const stashed = stashedPreviews.get(workflowPath)
    if (!stashed) return
    stashedPreviews.delete(workflowPath)

    const live = nodePreviewImages.value
    const rootGraph = useApp().rootGraphOrUndefined
    const released: Record<string, string[]> = {}
    for (const [nodeLocatorId, urls] of Object.entries(stashed)) {
      if (!urls) continue

      if (live[nodeLocatorId] || !locatesInGraph(rootGraph, nodeLocatorId))
        released[nodeLocatorId] = urls
      else live[nodeLocatorId] = urls
    }
    releasePreviewUrls(released)
    nodePreviewImages.value = { ...live }
    useApp().nodePreviewImages = clone(nodePreviewImages.value)
  }

  function revokeSubgraphPreviews(subgraphNode: SubgraphNode, graph: LGraph) {
    revokePreviewsByLocatorId(
      createNodeLocatorId(graph.isRootGraph ? null : graph.id, subgraphNode.id),
    )
    for (const node of subgraphNode.subgraph.nodes) {
      revokePreviewsByLocatorId(
        createNodeLocatorId(subgraphNode.subgraph.id, node.id),
      )
    }
  }

  function removeOutputsByLocatorId(nodeLocatorId: NodeLocatorId) {
    const hadOutputs = !!nodeOutputs.value[nodeLocatorId]
    delete nodeOutputs.value[nodeLocatorId]
    delete useApp().nodeOutputs[nodeLocatorId]

    const previews = nodePreviewImages.value[nodeLocatorId]
    if (previews) {
      for (const url of previews) {
        releaseSharedObjectUrl(url)
      }
      delete nodePreviewImages.value[nodeLocatorId]
      delete useApp().nodePreviewImages[nodeLocatorId]
    }

    return hadOutputs
  }

  function removeNodeOutputs(nodeId: NodeId) {
    const nodeLocatorId = nodeIdToNodeLocatorId(nodeId)
    if (!nodeLocatorId) return false
    return removeOutputsByLocatorId(nodeLocatorId)
  }

  function removeNodeOutputsForNode(node: LGraphNode) {
    return removeOutputsByLocatorId(nodeToNodeLocatorId(node))
  }

  function removeNodeOutputEntry(node: LGraphNode, key: string) {
    const nodeLocatorId = nodeToNodeLocatorId(node)
    const outputs = nodeOutputs.value[nodeLocatorId]
    if (!outputs || !(key in outputs)) return

    const remaining = { ...outputs }
    delete remaining[key]
    const generation = generationOf.get(toRaw(outputs))
    if (generation) generationOf.set(remaining, generation)
    writeLocatorOutput(nodeLocatorId, remaining)
  }

  function snapshotOutputs(): Record<string, ExecutedWsMessage['output']> {
    return Object.fromEntries(
      Object.entries(nodeOutputs.value).flatMap(([id, output]) =>
        output ? [[id, cloneOutput(output)]] : [],
      ),
    )
  }

  function replaceOutputsFromLegacy(
    outputs: Partial<Record<string, ExecutedWsMessage['output']>>,
  ) {
    const parsedOutputs = mapKeys(
      outputs,
      (_, id) => executionIdToNodeLocatorId(useApp().rootGraph, id) ?? id,
    )
    nodeOutputs.value = { ...parsedOutputs }
    instanceOutputs.value = {}
  }

  function setOutputFromLegacy(
    id: string,
    output: ExecutedWsMessage['output'],
  ): void {
    const locatorId = executionIdToNodeLocatorId(useApp().rootGraph, id) ?? id
    nodeOutputs.value[locatorId] = { ...output }
  }

  function removeOutputFromLegacy(id: string): void {
    const locatorId = executionIdToNodeLocatorId(useApp().rootGraph, id) ?? id
    delete nodeOutputs.value[locatorId]
  }

  function restoreOutputs(
    outputs: Partial<Record<string, ExecutedWsMessage['output']>>,
  ) {
    replaceOutputsFromLegacy(outputs)
    useApp().nodeOutputs = snapshotOutputs()
  }

  function refreshNodeOutputs(node: LGraphNode) {
    const locatorId = nodeToNodeLocatorId(node)
    if (!locatorId) return

    const outputs = nodeOutputs.value[locatorId]
    if (!outputs) return

    const refreshed = { ...outputs }
    const generation = generationOf.get(toRaw(outputs))
    if (generation) generationOf.set(refreshed, generation)
    nodeOutputs.value[locatorId] = refreshed
  }

  function resetAllOutputsAndPreviews() {
    nodeOutputs.value = {}
    instanceOutputs.value = {}
    useApp().nodeOutputs = {}
    revokeAllPreviews()
  }

  function syncLegacyNodeImgs(
    nodeId: NodeId,
    element: HTMLImageElement,
    activeIndex: number = 0,
  ) {
    if (!LiteGraph.vueNodesMode) return

    const node = resolveNode(nodeId)
    if (!node) return

    node.imgs = [element]
    node.imageIndex = activeIndex

    const outputs = getNodeOutputs(node)
    if (outputs?.images) node.images = outputs.images
  }

  return {
    getNodeOutputs,
    getNodeOutputItems,
    getNodeImageUrls,
    getNodeImageUrlsByExecutionId,
    getNodeOutputByExecutionId,
    getNodePreviewImagesByExecutionId,
    getNodePreviews,
    getPreviewParam,

    setNodeOutputs,
    setNodeOutputImages,
    replaceNodeOutputImages,
    setNodeOutputsByExecutionId,
    setNodePreviewsByExecutionId,
    setNodePreviewsByLocatorId,
    setNodePreviewsByNodeId,
    setInstanceLivePreview,
    refreshNodeOutputs,
    syncLegacyNodeImgs,

    revokePreviewsByExecutionId,
    revokePreviewsByLocatorId,
    revokeAllPreviews,
    revokeSubgraphPreviews,
    stashPreviewsForWorkflow,
    addLivePreviewsToStash,
    restorePreviewsForWorkflow,
    discardPreviewsForWorkflow,
    removeNodeOutputs,
    removeNodeOutputsForNode,
    removeNodeOutputEntry,
    snapshotOutputs,
    replaceOutputsFromLegacy,
    setOutputFromLegacy,
    removeOutputFromLegacy,
    restoreOutputs,
    resetAllOutputsAndPreviews,

    nodeOutputs,
    nodePreviewImages,
    latestPreview,
  }
})
