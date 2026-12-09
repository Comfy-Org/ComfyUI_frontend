import { getCurrentScope, onScopeDispose, ref, toValue, watch } from 'vue'

import type { MaybeRefOrGetter, Ref, WatchStopHandle } from 'vue'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'

export interface SelectedNode {
  id: string
  locatorId?: NodeLocatorId
  /** Instance address the Agent tools accept: the root id, or host ids then the interior id joined by `/`. */
  address?: string
  title: string
}

export function selectedNodeKey(node: SelectedNode): string {
  return node.address ?? node.locatorId ?? node.id
}

/** The instance path of the graph that holds an addressed node; empty for the root graph. */
export function nodeAddressScope(address: string): string {
  const separator = address.lastIndexOf('/')
  return separator === -1 ? '' : address.slice(0, separator)
}

export interface UseCanvasSelectionOptions {
  staged?: Ref<SelectedNode[]>
  retainWhenNotLive?: boolean
  selection: MaybeRefOrGetter<SelectedNode[]>
  isLive: MaybeRefOrGetter<boolean>
  enabled?: MaybeRefOrGetter<boolean>
  isTracking?: MaybeRefOrGetter<boolean>
  scope?: MaybeRefOrGetter<string | null>
  dismissedSignature?: Ref<string | null>
  retainStagedNode?: (node: SelectedNode) => boolean
  /** User additions from canvas tracking or a mention, never draft restoration. */
  onNodesAdded?: () => void
}

function signature(scope: string | null, nodes: SelectedNode[]): string {
  return JSON.stringify([scope, nodes.map(selectedNodeKey).sort()])
}

export function useCanvasSelection(options: UseCanvasSelectionOptions) {
  const staged = options.staged ?? ref<SelectedNode[]>([])
  const consumedSig = ref<string | null>(null)
  const stagedSig = ref<string | null>(null)
  const dismissedSig = options.dismissedSignature ?? ref<string | null>(null)
  let lastLiveSig: string | null = null

  let stopSelectionWatch: WatchStopHandle | undefined

  function retainOffSelectionNodes(nodes: SelectedNode[]): SelectedNode[] {
    if (!options.retainStagedNode) return nodes
    const selectedKeys = new Set(nodes.map(selectedNodeKey))
    return [
      ...staged.value.filter(
        (node) =>
          options.retainStagedNode?.(node) &&
          !selectedKeys.has(selectedNodeKey(node))
      ),
      ...nodes
    ]
  }

  function stageUserSelection(nodes: SelectedNode[]): void {
    const previousKeys = new Set(staged.value.map(selectedNodeKey))
    if (nodes.some((node) => !previousKeys.has(selectedNodeKey(node))))
      options.onNodesAdded?.()
    staged.value = nodes
  }

  watch(
    () => toValue(options.enabled ?? true),
    (enabled) => {
      stopSelectionWatch?.()
      stopSelectionWatch = undefined
      if (!enabled) {
        staged.value = []
        consumedSig.value = null
        stagedSig.value = null
        dismissedSig.value = null
        lastLiveSig = null
        return
      }
      stopSelectionWatch = watch(
        () =>
          [
            toValue(options.isLive),
            toValue(options.isTracking ?? true),
            toValue(options.scope ?? null),
            toValue(options.selection)
          ] as const,
        ([isLive, isTracking, scope, nodes]) => {
          if (!isLive) {
            if (options.retainWhenNotLive) return
            staged.value = []
            consumedSig.value = null
            stagedSig.value = null
            lastLiveSig = null
            return
          }
          if (!isTracking) return
          const projectedNodes = retainOffSelectionNodes(nodes)
          if (projectedNodes.length === 0) {
            staged.value = []
            consumedSig.value = null
            stagedSig.value = null
            if (lastLiveSig !== null) dismissedSig.value = null
            lastLiveSig = null
            return
          }
          const sig = signature(scope, projectedNodes)
          lastLiveSig = sig
          if (sig !== dismissedSig.value) dismissedSig.value = null
          if (sig === dismissedSig.value) return
          if (sig === consumedSig.value || sig === stagedSig.value) return
          consumedSig.value = null
          stagedSig.value = sig
          stageUserSelection(projectedNodes)
        },
        { immediate: true, deep: true, flush: 'sync' }
      )
    },
    { immediate: true, flush: 'sync' }
  )

  if (getCurrentScope()) onScopeDispose(() => stopSelectionWatch?.())

  function currentSignature(): string {
    return signature(toValue(options.scope ?? null), toValue(options.selection))
  }

  function consume(): SelectedNode[] {
    const tags = staged.value
    consumedSig.value = currentSignature()
    staged.value = []
    return tags
  }

  function dismissed(): boolean {
    return (
      dismissedSig.value !== null && dismissedSig.value === currentSignature()
    )
  }

  function remove(id: string): void {
    staged.value = staged.value.filter((node) => selectedNodeKey(node) !== id)
    if (staged.value.length === 0) dismissedSig.value = currentSignature()
  }

  function add(node: SelectedNode): void {
    if (
      staged.value.some((tag) => selectedNodeKey(tag) === selectedNodeKey(node))
    )
      return
    stageUserSelection([...staged.value, node])
  }

  function replace(nodes: SelectedNode[]): void {
    staged.value = [...nodes]
    consumedSig.value = null
    stagedSig.value = nodes.length
      ? signature(toValue(options.scope ?? null), nodes)
      : null
    if (nodes.length) dismissedSig.value = null
  }

  return { staged, consume, dismissed, remove, add, replace }
}
