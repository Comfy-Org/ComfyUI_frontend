import type {
  NodeExecutionOutput,
  ResultItem,
} from '@comfyorg/api-client/executionTypes'
import type { ResultItemType } from '@comfyorg/api-client/resultItemTypeSchema'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { parseNodeOutput } from '@comfyorg/api-client/results/resultItemParsing'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import {
  createNodeLocatorId,
  parseNodeExecutionId,
  parseNodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import type {
  NodeExecutionId,
  NodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useTimeoutFn } from '@vueuse/core'
import { groupBy, isEqual, mapKeys, mapValues, omit, pickBy } from 'es-toolkit'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowReadonly, toRaw } from 'vue'

import { onGraphIntent } from '@/lib/litegraph/src/graphIntents'
import type {
  LGraph,
  LGraphNode,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { runImageOutput } from '@/platform/telemetry/runImageOutput'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { clone } from '@/scripts/utils'
import { parseAnnotatedPath } from '@/utils/createAnnotatedPath'
import { parseFilePath } from '@/utils/formatUtil'
import {
  executionIdToNodeLocatorId,
  executionIdsOfLocator,
  getNodeByExecutionId,
  getNodeByLocatorId,
} from '@/utils/graphTraversalUtil'
import { parseImageWidgetValue } from '@/utils/imageUtil'
import {
  isAnimatedOutput,
  isVideoNode,
  resolveNode,
} from '@/utils/litegraphUtil'
import {
  executedWrite,
  layerValues,
  mergeOutput,
  moveLayersInto,
  pruneInstances,
  readExecutedOutput,
  readLayer,
  removeLocator,
  resolveExecutionLocator,
  restoreLayersInto,
  writeExecutedOutput,
  writeFromExecution,
  writeFromNode,
} from '@/utils/nodeOutputLayers'
import type { SetOutputOptions } from '@/utils/nodeOutputLayers'
import type { NodeOutputLayers } from '@/utils/nodeOutputUtil'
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
): NodeExecutionOutput => {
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
  output: NodeExecutionOutput | undefined,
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

type RuntimeOutput = Pick<NodeExecutionOutput, 'animated'> & {
  images?: (ResultItem | null)[]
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
  const latestPreview = ref<string[]>([])
  const stashedPreviews = new Map<string, NodeOutputLayers<string[]>>()
  let restoringOutputs = false

  const outputLayers = ref<NodeOutputLayers>({
    shared: { ...useApp().nodeOutputs },
    instances: {},
  })
  const previewLayers = ref<NodeOutputLayers<string[]>>({
    shared: Object.fromEntries(
      Object.entries(useApp().nodePreviewImages).flatMap(([id, urls]) =>
        urls ? [[id, [...urls]]] : [],
      ),
    ),
    instances: {},
  })

  function getNodeOutputs(node: LGraphNode): NodeExecutionOutput | undefined {
    return outputLayers.value.shared[nodeToNodeLocatorId(node)]
  }

  function getNodePreviews(node: LGraphNode): string[] | undefined {
    return previewLayers.value.shared[nodeToNodeLocatorId(node)]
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
    outputs: NodeExecutionOutput,
  ): string {
    return isImageOutputs(node, outputs) ? useApp().getPreviewFormatParam() : ''
  }

  const randParamByOutputs = new WeakMap<object, string>()

  function randParamFor(outputs: NodeExecutionOutput): string {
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

  function getNodeImageUrls(
    node: LGraphNode,
    executionId?: NodeExecutionId,
  ): string[] | undefined {
    const locatorId = nodeToNodeLocatorId(node)
    const previews = readLayer(previewLayers.value, locatorId, executionId)
    if (previews?.length) return previews

    const outputs = executionId
      ? readExecutedOutput(outputLayers.value, locatorId, executionId)
      : getNodeOutputs(node)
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

  function resolveLocator(
    executionId: NodeExecutionId,
  ): NodeLocatorId | undefined {
    return executionIdToNodeLocatorId(
      useApp().rootGraphOrUndefined,
      executionId,
    )
  }

  function getNodeOutputByExecutionId(
    executionId: NodeExecutionId,
  ): NodeExecutionOutput | undefined {
    const locatorId = resolveLocator(executionId)
    return locatorId
      ? readExecutedOutput(outputLayers.value, locatorId, executionId)
      : undefined
  }

  function getNodePreviewImagesByExecutionId(
    executionId: NodeExecutionId,
  ): string[] | undefined {
    const locatorId = resolveLocator(executionId)
    return locatorId
      ? readLayer(previewLayers.value, locatorId, executionId)
      : undefined
  }

  const instancePreviewsByRootHost = computed(() =>
    groupBy(
      Object.values(previewLayers.value.instances)
        .flatMap((instances) => Object.entries(instances ?? {}))
        .flatMap(([executionId, urls]) =>
          urls?.length ? [{ executionId, urls }] : [],
        )
        .sort((a, b) => a.executionId.localeCompare(b.executionId)),
      ({ executionId }) => String(parseNodeExecutionId(executionId)?.[0]),
    ),
  )

  /** Live previews of the nodes inside the instance at `executionId`, ordered by execution ID. */
  function getPreviewImagesInside(
    executionId: NodeExecutionId,
  ): Array<{ executionId: string; urls: string[] }> {
    const prefix = `${executionId}:`
    const rootHost = String(parseNodeExecutionId(executionId)?.[0])
    return (instancePreviewsByRootHost.value[rootHost] ?? []).filter((entry) =>
      entry.executionId.startsWith(prefix),
    )
  }

  /** A node's outputs and previews as one instance sees them; the shared entries when `executionId` does not run this node. */
  function getInstanceOutputs(
    nodeLocatorId: NodeLocatorId,
    executionId: NodeExecutionId,
  ) {
    const instanceId =
      resolveLocator(executionId) === nodeLocatorId ? executionId : undefined
    return {
      outputs: readExecutedOutput(
        outputLayers.value,
        nodeLocatorId,
        instanceId,
      ),
      previews: readLayer(previewLayers.value, nodeLocatorId, instanceId),
    }
  }

  function cloneOutput(output: NodeExecutionOutput): NodeExecutionOutput {
    const copied = clone(output)
    runImageOutput.mirrorImageOrigins(output.images, copied.images)
    return copied
  }

  function cloneOutputs(
    outputs: Partial<Record<string, NodeExecutionOutput>>,
  ): Partial<Record<string, NodeExecutionOutput>> {
    return mapValues(outputs, (output) => output && cloneOutput(output))
  }

  function cloneLayers({ shared, instances, inputPreviews }: NodeOutputLayers) {
    return {
      shared: cloneOutputs(shared),
      instances: mapValues(instances, (group) => group && cloneOutputs(group)),
      ...(inputPreviews && { inputPreviews: cloneOutputs(inputPreviews) }),
    }
  }

  /** Sets outputs that belong to the node rather than one execution, for every instance. */
  function setOutputsByLocatorId(
    nodeLocatorId: NodeLocatorId,
    outputs: NodeExecutionOutput | ResultItem | null | undefined,
    options: SetOutputOptions = {},
  ) {
    if (outputs == null) return

    const merged = mergeOutput(
      outputLayers.value.shared[nodeLocatorId],
      outputs,
      options,
    )
    writeFromNode(outputLayers.value, nodeLocatorId, merged)
    useApp().nodeOutputs[nodeLocatorId] = cloneOutput(merged)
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
      const existingOutput = outputLayers.value.shared[locatorId]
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
    images: NonNullable<NodeExecutionOutput['images']>,
  ) {
    const locatorId = nodeToNodeLocatorId(node)
    if (!locatorId) return

    setOutputsByLocatorId(locatorId, {
      ...outputLayers.value.shared[locatorId],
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
    images: NonNullable<NodeExecutionOutput['images']>,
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
    outputs: NodeExecutionOutput | ResultItem | null | undefined,
    options: SetOutputOptions = {},
  ) {
    const rootGraph = useApp().rootGraphOrUndefined
    const resolved = resolveExecutionLocator(rootGraph, executionId)
    const node =
      rootGraph && resolved
        ? getNodeByLocatorId(rootGraph, resolved.locatorId)
        : undefined
    if (!resolved || (rootGraph && !node)) {
      reportUnresolvedExecutionId(executionId, outputs)
      return
    }
    const write = executedWrite(node?.comfyClass, outputs, options)
    if (!write) return

    const shared = writeExecutedOutput(
      outputLayers.value,
      resolved.locatorId,
      resolved.executionId,
      write.outputs,
      write.options,
      () => executionIdsOfLocator(rootGraph, resolved.locatorId),
    )
    useApp().nodeOutputs[resolved.locatorId] = cloneOutput(shared)
  }

  function reportUnresolvedExecutionId(
    executionId: NodeExecutionId,
    outputs: NodeExecutionOutput | ResultItem | null | undefined,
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
    const nodeLocatorId = resolveLocator(executionId)
    if (!nodeLocatorId) return
    writeFromExecution(
      previewLayers.value,
      nodeLocatorId,
      executionId,
      retainUrls(previewImages),
      () => retainUrls(previewImages),
    ).forEach(releaseUrls)
    useApp().nodePreviewImages[nodeLocatorId] = [...previewImages]
    latestPreview.value = [...previewImages]
  }

  function retainUrls(urls: string[]): string[] {
    for (const url of urls) retainSharedObjectUrl(url)
    return [...urls]
  }

  function releaseUrls(urls: string[]) {
    for (const url of urls) releaseSharedObjectUrl(url)
  }

  /** Sets previews that belong to the node rather than one execution, for every instance. */
  function setNodePreviewsByLocatorId(
    nodeLocatorId: NodeLocatorId,
    previewImages: string[],
  ) {
    writeFromNode(
      previewLayers.value,
      nodeLocatorId,
      retainUrls(previewImages),
    ).forEach(releaseUrls)
    useApp().nodePreviewImages[nodeLocatorId] = [...previewImages]
  }

  function setNodePreviewsByNodeId(nodeId: NodeId, previewImages: string[]) {
    setNodePreviewsByLocatorId(nodeIdToNodeLocatorId(nodeId), previewImages)
  }

  function previewLayersOfWorkflow(workflowPath: string | undefined) {
    if (workflowPath === workflowStore.activeWorkflow?.path)
      return previewLayers.value
    return workflowPath ? stashedPreviews.get(workflowPath) : undefined
  }

  function revokePreviewsByExecutionId(executionId: NodeExecutionId) {
    const nodeLocatorId = resolveLocator(executionId)
    if (!nodeLocatorId) return
    const workflowPath = workflowStore.activeWorkflow?.path
    const sharedFrame = previewLayers.value.shared[nodeLocatorId]
    const instances = previewLayers.value.instances[nodeLocatorId]
    const instanceFrame = instances?.[executionId]

    if (sharedFrame && (!instances || isEqual(sharedFrame, instanceFrame)))
      useTimeoutFn(() => {
        const layers = previewLayersOfWorkflow(workflowPath)
        if (layers?.shared[nodeLocatorId] !== sharedFrame) return
        releaseSharedPreviews(nodeLocatorId, layers)
        useCanvasStore().canvas?.setDirty(true, false)
      }, PREVIEW_REVOKE_DELAY_MS)
    if (!instanceFrame) return

    useTimeoutFn(() => {
      const current =
        previewLayersOfWorkflow(workflowPath)?.instances[nodeLocatorId]
      if (current?.[executionId] !== instanceFrame) return
      releaseUrls(instanceFrame)
      delete current[executionId]
      useCanvasStore().canvas?.setDirty(true, false)
    }, PREVIEW_REVOKE_DELAY_MS)
  }

  function releaseSharedPreviews(
    nodeLocatorId: NodeLocatorId,
    layers = previewLayers.value,
  ) {
    const previews = layers.shared[nodeLocatorId]
    if (!previews) return

    releaseUrls(previews)
    delete layers.shared[nodeLocatorId]
    if (layers === previewLayers.value)
      delete useApp().nodePreviewImages[nodeLocatorId]
  }

  /** Removes the node's previews from every instance. */
  function revokePreviewsByLocatorId(nodeLocatorId: NodeLocatorId) {
    if (previewLayers.value.shared[nodeLocatorId])
      delete useApp().nodePreviewImages[nodeLocatorId]
    removeLocator(previewLayers.value, nodeLocatorId).forEach(releaseUrls)
  }

  function clearLivePreviews() {
    previewLayers.value = { shared: {}, instances: {} }
    useApp().nodePreviewImages = {}
  }

  function revokeAllPreviews() {
    layerValues(previewLayers.value).forEach(releaseUrls)
    clearLivePreviews()
  }

  /** Release the previews held for a workflow that is going away. */
  function discardPreviewsForWorkflow(workflowPath: string) {
    const stashed = stashedPreviews.get(workflowPath)
    if (!stashed) return

    stashedPreviews.delete(workflowPath)
    layerValues(stashed).forEach(releaseUrls)
  }

  function discardClosedWorkflowPreviews() {
    const openPaths = new Set(workflowStore.openWorkflows.map((wf) => wf.path))
    for (const path of Array.from(stashedPreviews.keys())) {
      if (!openPaths.has(path)) discardPreviewsForWorkflow(path)
    }
  }

  function stashPreviewsForWorkflow(workflowPath: string) {
    discardClosedWorkflowPreviews()

    const live = previewLayers.value
    if (Object.keys(live.shared).length || Object.keys(live.instances).length) {
      discardPreviewsForWorkflow(workflowPath)
      stashedPreviews.set(workflowPath, live)
    }
    clearLivePreviews()
  }

  function addLivePreviewsToStash(workflowPath: string) {
    const stashed = stashedPreviews.get(workflowPath)
    if (!stashed) {
      stashPreviewsForWorkflow(workflowPath)
      return
    }

    moveLayersInto(stashed, previewLayers.value).forEach(releaseUrls)
    clearLivePreviews()
  }

  function restorePreviewsForWorkflow(workflowPath: string | undefined) {
    if (!workflowPath) return

    const stashed = stashedPreviews.get(workflowPath)
    if (!stashed) return
    stashedPreviews.delete(workflowPath)

    const rootGraph = useApp().rootGraphOrUndefined
    restoreLayersInto(previewLayers.value, stashed, (nodeLocatorId) =>
      locatesInGraph(rootGraph, nodeLocatorId),
    ).forEach(releaseUrls)
    useApp().nodePreviewImages = clone(toRaw(previewLayers.value.shared))
    pruneDetachedInstances()
  }

  function pruneDetachedInstances(
    rootGraph = useApp().rootGraphOrUndefined,
    outputs: NodeOutputLayers | null = outputLayers.value,
    previews: NodeOutputLayers<string[]> | null = previewLayers.value,
  ) {
    function resolve(executionId: string) {
      return executionIdToNodeLocatorId(rootGraph, executionId)
    }
    if (outputs) pruneInstances(outputs, resolve)
    if (previews) pruneInstances(previews, resolve).forEach(releaseUrls)
  }

  onScopeDispose(
    onGraphIntent((intent) => {
      if (intent.type !== 'remove_node') return
      if (intent.graph.isRootGraph && !intent.node.isSubgraphNode()) return
      const rootGraph = intent.graph.rootGraph
      if (rootGraph === useApp().rootGraphOrUndefined) {
        pruneDetachedInstances(rootGraph)
        return
      }
      const workflow = workflowStore.openWorkflows.find(
        (workflow) => workflow.graph === rootGraph,
      )
      if (!workflow) return
      pruneDetachedInstances(
        rootGraph,
        workflow.changeTracker?.nodeOutputs ?? null,
        stashedPreviews.get(workflow.path) ?? null,
      )
    }),
  )

  function revokeSubgraphPreviews(subgraphNode: SubgraphNode, graph: LGraph) {
    revokePreviewsByLocatorId(
      createNodeLocatorId(graph.isRootGraph ? null : graph.id, subgraphNode.id),
    )
    for (const node of subgraphNode.subgraph.nodes) {
      releaseSharedPreviews(
        createNodeLocatorId(subgraphNode.subgraph.id, node.id),
      )
    }
  }

  function removeOutputsByLocatorId(nodeLocatorId: NodeLocatorId) {
    const hadOutputs = !!outputLayers.value.shared[nodeLocatorId]
    removeLocator(outputLayers.value, nodeLocatorId)
    delete useApp().nodeOutputs[nodeLocatorId]
    revokePreviewsByLocatorId(nodeLocatorId)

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

  function withoutItems(
    node: LGraphNode,
    output: NodeExecutionOutput,
    items: readonly AugmentedResultItem[],
  ) {
    let remaining = output
    for (const [key, entries] of Object.entries(output)) {
      if (!Array.isArray(entries) || key === 'animated') continue
      const keep = entries.map((entry: unknown) => {
        const candidate = getNodeOutputItems(node, { [key]: [entry] }).at(0)
        return (
          !candidate ||
          !items.some(
            (item) =>
              item.mediaType === candidate.mediaType &&
              item.filename === candidate.filename &&
              item.subfolder === candidate.subfolder &&
              item.type === candidate.type,
          )
        )
      })
      if (keep.every(Boolean)) continue
      remaining = {
        ...remaining,
        [key]: entries.filter((_: unknown, index: number) => keep[index]),
        ...(key === 'images' &&
          output.animated && {
            animated: output.animated.filter((_, index) => keep[index]),
          }),
      }
    }
    return remaining
  }

  function removeLocatorOutputItems(
    node: LGraphNode,
    items: readonly AugmentedResultItem[],
  ) {
    const locator = nodeToNodeLocatorId(node)
    const shared = outputLayers.value.shared[locator]
    if (shared) {
      const remaining = withoutItems(node, shared, items)
      outputLayers.value.shared[locator] = remaining
      useApp().nodeOutputs[locator] = cloneOutput(remaining)
    }
    const group = outputLayers.value.instances[locator]
    if (group)
      for (const [executionId, output] of Object.entries(group))
        if (output) group[executionId] = withoutItems(node, output, items)
    const inputPreviews = outputLayers.value.inputPreviews
    const inputPreview = inputPreviews?.[locator]
    if (inputPreviews && inputPreview) {
      const remaining = withoutItems(node, inputPreview, items)
      if (remaining.images?.length) inputPreviews[locator] = remaining
      else delete inputPreviews[locator]
    }
  }

  function removeNodeOutputItems(
    nodeId: NodeId,
    items: readonly AugmentedResultItem[],
  ) {
    const node = resolveNode(nodeId)
    if (node) removeLocatorOutputItems(node, items)
  }

  function removeExecutionOutputItems(
    executionId: NodeExecutionId,
    items: readonly AugmentedResultItem[],
  ) {
    const rootGraph = useApp().rootGraphOrUndefined
    const node = rootGraph && getNodeByExecutionId(rootGraph, executionId)
    const locator = resolveLocator(executionId)
    if (!node || !locator) return
    const group = outputLayers.value.instances[locator]
    const output = group?.[executionId]
    if (group && output) group[executionId] = withoutItems(node, output, items)
    else removeLocatorOutputItems(node, items)
  }

  function removeNodeOutputEntry(node: LGraphNode, key: string) {
    const nodeLocatorId = nodeToNodeLocatorId(node)
    const outputs = outputLayers.value.shared[nodeLocatorId]
    if (outputs && key in outputs) {
      const remaining = omit(outputs, [key])
      outputLayers.value.shared[nodeLocatorId] = remaining
      useApp().nodeOutputs[nodeLocatorId] = cloneOutput(remaining)
    }
    const instances = outputLayers.value.instances[nodeLocatorId] ?? {}
    for (const [executionId, output] of Object.entries(instances)) {
      if (output && key in output) instances[executionId] = omit(output, [key])
    }
    if (key === 'images')
      delete outputLayers.value.inputPreviews?.[nodeLocatorId]
  }

  function snapshotOutputs(): NodeOutputLayers {
    return cloneLayers(toRaw(outputLayers.value))
  }

  function replaceOutputsFromLegacy(
    outputs: Partial<Record<string, NodeExecutionOutput>>,
  ) {
    if (restoringOutputs) return
    const parsedOutputs = mapKeys(
      outputs,
      (_, id) => executionIdToNodeLocatorId(useApp().rootGraph, id) ?? id,
    )
    outputLayers.value = {
      shared: { ...parsedOutputs },
      instances: pickBy(
        outputLayers.value.instances,
        (_, nodeLocatorId) => nodeLocatorId in parsedOutputs,
      ),
      ...(outputLayers.value.inputPreviews && {
        inputPreviews: pickBy(
          outputLayers.value.inputPreviews,
          (_, nodeLocatorId) => nodeLocatorId in parsedOutputs,
        ),
      }),
    }
  }

  function setOutputFromLegacy(id: string, output: NodeExecutionOutput): void {
    const locatorId = executionIdToNodeLocatorId(useApp().rootGraph, id) ?? id
    outputLayers.value.shared[locatorId] = { ...output }
  }

  function removeOutputFromLegacy(id: string): void {
    const locatorId = executionIdToNodeLocatorId(useApp().rootGraph, id) ?? id
    removeLocator(outputLayers.value, locatorId)
  }

  /** Restores a {@link snapshotOutputs} record, keeping each instance's outputs apart. */
  function restoreOutputs(layers: NodeOutputLayers) {
    outputLayers.value = cloneLayers(layers)
    pruneDetachedInstances()
    restoringOutputs = true
    try {
      useApp().nodeOutputs = cloneOutputs(outputLayers.value.shared)
    } finally {
      restoringOutputs = false
    }
  }

  /** Replaces every output with a job's outputs keyed by execution ID. */
  function restoreJobOutputs(
    outputs: Partial<Record<string, NodeExecutionOutput>>,
  ) {
    const rootGraph = useApp().rootGraphOrUndefined
    const layers: NodeOutputLayers = { shared: {}, instances: {} }
    for (const [id, output] of Object.entries(outputs)) {
      const resolved = resolveExecutionLocator(rootGraph, id)
      if (output && resolved)
        writeExecutedOutput(
          layers,
          resolved.locatorId,
          resolved.executionId,
          output,
          {},
          () => [],
        )
    }
    restoreOutputs(layers)
  }

  function refreshNodeOutputs(node: LGraphNode) {
    const locatorId = nodeToNodeLocatorId(node)
    if (!locatorId) return

    const { shared, instances } = outputLayers.value
    const outputs = shared[locatorId]
    if (!outputs) return

    shared[locatorId] = { ...outputs }
    const group = instances[locatorId]
    if (group)
      instances[locatorId] = mapValues(
        group,
        (output) => output && { ...output },
      )
  }

  function resetAllOutputsAndPreviews() {
    outputLayers.value = { shared: {}, instances: {} }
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
    getNodeOutputByExecutionId,
    getInstanceOutputs,
    getNodePreviewImagesByExecutionId,
    getNodePreviews,
    getPreviewImagesInside,
    getPreviewParam,

    setNodeOutputs,
    setOutputsByLocatorId,
    setNodeOutputImages,
    replaceNodeOutputImages,
    setNodeOutputsByExecutionId,
    setNodePreviewsByExecutionId,
    setNodePreviewsByLocatorId,
    setNodePreviewsByNodeId,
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
    removeNodeOutputItems,
    removeExecutionOutputItems,
    removeNodeOutputEntry,
    snapshotOutputs,
    replaceOutputsFromLegacy,
    setOutputFromLegacy,
    removeOutputFromLegacy,
    restoreOutputs,
    restoreJobOutputs,
    resetAllOutputsAndPreviews,

    nodeOutputs: computed(() => shallowReadonly(outputLayers.value.shared)),
    nodePreviewImages: computed(() =>
      shallowReadonly(previewLayers.value.shared),
    ),
    latestPreview,
  }
})
