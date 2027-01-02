import type {
  NodeExecutionOutput,
  ResultItem,
} from '@comfyorg/api-client/executionTypes'
import {
  parseNodeLocatorId,
  tryNormalizeNodeExecutionId,
} from '@comfyorg/graph-model/nodeIdentification'
import type {
  NodeExecutionId,
  NodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { executionIdToNodeLocatorId } from '@/utils/graphTraversalUtil'
import { isInputPreviewOutput, mergeNodeOutput } from '@/utils/nodeOutputUtil'
import type { NodeOutputLayers } from '@/utils/nodeOutputUtil'

type Entries<T> = Partial<Record<string, T>>

export interface SetOutputOptions {
  merge?: boolean
}

interface ResolvedExecution {
  executionId: NodeExecutionId
  locatorId: NodeLocatorId
}

/** Resolves a raw execution ID to the locator of the node it runs in `rootGraph`. */
export function resolveExecutionLocator(
  rootGraph: LGraph | undefined,
  id: string | number,
): ResolvedExecution | undefined {
  const executionId = tryNormalizeNodeExecutionId(id)
  const locatorId =
    executionId && executionIdToNodeLocatorId(rootGraph, executionId)
  return executionId && locatorId ? { executionId, locatorId } : undefined
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined
}

function isInteriorLocator(nodeLocatorId: string): boolean {
  return !!parseNodeLocatorId(nodeLocatorId)?.subgraphUuid
}

/** Reads an instance's entry once its locator has an instance group, and the shared entry otherwise or without an execution ID. */
export function readLayer<T>(
  layers: NodeOutputLayers<T>,
  nodeLocatorId: string,
  executionId?: string,
): T | undefined {
  const group = layers.instances[nodeLocatorId]
  return group && executionId !== undefined
    ? group[executionId]
    : layers.shared[nodeLocatorId]
}

/** Writes from execution: the shared entry, and for an interior locator its instance entry, creating the group. Returns the displaced values. */
export function writeFromExecution<T>(
  layers: NodeOutputLayers<T>,
  nodeLocatorId: NodeLocatorId,
  executionId: NodeExecutionId,
  value: T,
  instanceValue: (previous: T | undefined) => T,
): T[] {
  const shared = layers.shared[nodeLocatorId]
  layers.shared[nodeLocatorId] = value
  if (!isInteriorLocator(nodeLocatorId)) return [shared].filter(isDefined)

  const group = (layers.instances[nodeLocatorId] ??= {})
  const previous = group[executionId]
  group[executionId] = instanceValue(previous)
  return [shared, previous].filter(isDefined)
}

/** Writes from the node itself: sets the shared entry and deletes the locator's instance group. Returns the displaced values. */
export function writeFromNode<T>(
  layers: NodeOutputLayers<T>,
  nodeLocatorId: string,
  value: T,
): T[] {
  const displaced = locatorValues(layers, nodeLocatorId)
  layers.shared[nodeLocatorId] = value
  delete layers.instances[nodeLocatorId]
  if (layers.inputPreviews) delete layers.inputPreviews[nodeLocatorId]
  return displaced
}

/** Removes a locator's shared entry and instance group. Returns the removed values. */
export function removeLocator<T>(
  layers: NodeOutputLayers<T>,
  nodeLocatorId: string,
): T[] {
  const removed = locatorValues(layers, nodeLocatorId)
  delete layers.shared[nodeLocatorId]
  delete layers.instances[nodeLocatorId]
  if (layers.inputPreviews) delete layers.inputPreviews[nodeLocatorId]
  return removed
}

function locatorValues<T>(
  layers: NodeOutputLayers<T>,
  nodeLocatorId: string,
): T[] {
  return [
    layers.shared[nodeLocatorId],
    ...Object.values(layers.instances[nodeLocatorId] ?? {}),
    layers.inputPreviews?.[nodeLocatorId],
  ].filter(isDefined)
}

/** Removes instance entries whose execution ID no longer resolves to their locator, keeping the groups. Returns the removed values. */
export function pruneInstances<T>(
  layers: NodeOutputLayers<T>,
  resolve: (executionId: string) => string | undefined,
): T[] {
  const removed: T[] = []
  for (const [nodeLocatorId, group = {}] of Object.entries(layers.instances)) {
    for (const [executionId, value] of Object.entries(group)) {
      if (resolve(executionId) === nodeLocatorId) continue
      if (value !== undefined) removed.push(value)
      delete group[executionId]
    }
  }
  return removed
}

/** Every shared, instance, and retained input-preview value. */
export function layerValues<T>(layers: NodeOutputLayers<T>): T[] {
  return [
    ...Object.values(layers.shared),
    ...Object.values(layers.instances).flatMap((group = {}) =>
      Object.values(group),
    ),
    ...Object.values(layers.inputPreviews ?? {}),
  ].filter(isDefined)
}

function moveEntries<T>(target: Entries<T>, source: Entries<T>): T[] {
  const superseded: T[] = []
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue
    const replaced = target[key]
    if (replaced !== undefined) superseded.push(replaced)
    target[key] = value
  }
  return superseded
}

function writtenFromNode<T>(
  layers: NodeOutputLayers<T>,
  nodeLocatorId: string,
): boolean {
  return (
    layers.shared[nodeLocatorId] !== undefined &&
    !layers.instances[nodeLocatorId]
  )
}

/** Moves source entries over target entries, invalidating instance state for node writes and returning superseded values. */
export function moveLayersInto<T>(
  target: NodeOutputLayers<T>,
  source: NodeOutputLayers<T>,
): T[] {
  const superseded = Object.keys(source.shared)
    .filter((nodeLocatorId) => writtenFromNode(source, nodeLocatorId))
    .flatMap((nodeLocatorId) => {
      const dropped = Object.values(target.instances[nodeLocatorId] ?? {})
      delete target.instances[nodeLocatorId]
      const inputPreview = target.inputPreviews?.[nodeLocatorId]
      if (inputPreview !== undefined) dropped.push(inputPreview)
      if (target.inputPreviews) delete target.inputPreviews[nodeLocatorId]
      return dropped.filter(isDefined)
    })
  superseded.push(...moveEntries(target.shared, source.shared))
  if (source.inputPreviews)
    superseded.push(
      ...moveEntries((target.inputPreviews ??= {}), source.inputPreviews),
    )
  for (const [nodeLocatorId, group = {}] of Object.entries(source.instances)) {
    const targetGroup = target.instances[nodeLocatorId]
    if (targetGroup) superseded.push(...moveEntries(targetGroup, group))
    else target.instances[nodeLocatorId] = group
  }
  return superseded
}

function restoreEntries<T>(
  live: Entries<T>,
  stashed: Entries<T>,
  locates: (key: string) => boolean,
): T[] {
  const dropped: T[] = []
  for (const [key, value] of Object.entries(stashed)) {
    if (value === undefined) continue
    if (live[key] !== undefined || !locates(key)) dropped.push(value)
    else live[key] = value
  }
  return dropped
}

/** Restores locatable stashed entries without overriding live node writes, returning dropped values. */
export function restoreLayersInto<T>(
  live: NodeOutputLayers<T>,
  stashed: NodeOutputLayers<T>,
  locates: (nodeLocatorId: string) => boolean,
): T[] {
  const dropped: T[] = []
  for (const [nodeLocatorId, group = {}] of Object.entries(stashed.instances)) {
    if (writtenFromNode(live, nodeLocatorId)) {
      dropped.push(...Object.values(group).filter(isDefined))
      continue
    }
    const liveGroup = { ...live.instances[nodeLocatorId] }
    dropped.push(
      ...restoreEntries(liveGroup, group, () => locates(nodeLocatorId)),
    )
    live.instances[nodeLocatorId] = liveGroup
  }
  dropped.push(...restoreEntries(live.shared, stashed.shared, locates))
  if (stashed.inputPreviews)
    dropped.push(
      ...restoreEntries(
        (live.inputPreviews ??= {}),
        stashed.inputPreviews,
        (nodeLocatorId) =>
          !writtenFromNode(live, nodeLocatorId) && locates(nodeLocatorId),
      ),
    )
  return dropped
}

function preserveInputPreviewImages(
  existingOutput: NodeExecutionOutput | undefined,
  outputs: NodeExecutionOutput | ResultItem,
): NodeExecutionOutput {
  const incomingImages = 'images' in outputs ? outputs.images : undefined
  if (Array.isArray(incomingImages) && incomingImages.length > 0) return outputs
  return isInputPreviewOutput(existingOutput)
    ? { ...outputs, images: existingOutput.images }
    : outputs
}

function inputPreviewOf(
  output: NodeExecutionOutput | undefined,
): NodeExecutionOutput | undefined {
  return isInputPreviewOutput(output) ? { images: output.images } : undefined
}

/** Applies an incoming output to a node's previous output, merging when asked and keeping an uploaded input preview. */
export function mergeOutput(
  existingOutput: NodeExecutionOutput | undefined,
  outputs: NodeExecutionOutput | ResultItem,
  { merge }: SetOutputOptions,
): NodeExecutionOutput {
  const merged =
    merge && existingOutput ? mergeNodeOutput(existingOutput, outputs) : outputs
  return preserveInputPreviewImages(existingOutput, merged)
}

/** Reads an instance's output; an instance without its own entry in an existing group sees only the shared uploaded input preview. */
export function readExecutedOutput(
  layers: NodeOutputLayers,
  nodeLocatorId: string,
  executionId?: string,
): NodeExecutionOutput | undefined {
  const output = readLayer(layers, nodeLocatorId, executionId)
  if (output !== undefined) return output
  const preview =
    layers.inputPreviews?.[nodeLocatorId] ??
    inputPreviewOf(layers.shared[nodeLocatorId])
  if (preview) (layers.inputPreviews ??= {})[nodeLocatorId] = preview
  return preview
}

/** Writes execution output while retaining the definition's uploaded input for current and future instances. */
export function writeExecutedOutput(
  layers: NodeOutputLayers,
  nodeLocatorId: NodeLocatorId,
  executionId: NodeExecutionId,
  outputs: NodeExecutionOutput | ResultItem,
  options: SetOutputOptions,
  instancesOf: () => readonly NodeExecutionId[],
): NodeExecutionOutput {
  const shared = layers.shared[nodeLocatorId]
  const inputPreview =
    layers.inputPreviews?.[nodeLocatorId] ?? inputPreviewOf(shared)
  if (inputPreview) (layers.inputPreviews ??= {})[nodeLocatorId] = inputPreview
  const ownPrevious = isInteriorLocator(nodeLocatorId)
    ? (layers.instances[nodeLocatorId]?.[executionId] ?? inputPreview)
    : shared
  const merged = mergeOutput(ownPrevious, outputs, options)
  writeFromExecution(layers, nodeLocatorId, executionId, merged, () => merged)
  const group = layers.instances[nodeLocatorId]
  if (group && inputPreview && !isInputPreviewOutput(merged))
    for (const instanceId of instancesOf()) group[instanceId] ??= inputPreview
  return merged
}

/** The output and options an `executed` message writes for a node of `comfyClass`; nothing for a missing output, except that it clears a text preview. */
export function executedWrite(
  comfyClass: string | undefined,
  outputs: NodeExecutionOutput | ResultItem | null | undefined,
  options: SetOutputOptions,
):
  | { outputs: NodeExecutionOutput | ResultItem; options: SetOutputOptions }
  | undefined {
  if (outputs != null) return { outputs, options }
  return comfyClass === 'PreviewAny' || comfyClass === 'SaveText'
    ? { outputs: {}, options: {} }
    : undefined
}
