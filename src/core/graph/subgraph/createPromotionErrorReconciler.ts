import type {
  LGraphNode,
  Subgraph,
  SubgraphEventMap,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'

interface PromotionErrorReconcilerHandlers {
  dropOutOfScope: () => void
  rescanHost: (subgraphNode: SubgraphNode) => void
  removeHostWidgetCandidate: (
    subgraphNode: SubgraphNode,
    widgetName: string,
  ) => void
}

export interface PromotionErrorReconciler {
  attachNode: (node: LGraphNode) => void
  detachNode: (node: LGraphNode) => void
  attach: (subgraph: Subgraph) => void
  dispose: () => void
}

interface Subscription {
  unsubscribe: () => void
  hostCount: number
}

export function createPromotionErrorReconciler({
  dropOutOfScope,
  rescanHost,
  removeHostWidgetCandidate,
}: PromotionErrorReconcilerHandlers): PromotionErrorReconciler {
  const subscriptions = new Map<Subgraph, Subscription>()
  const attachedHosts = new WeakSet<LGraphNode>()

  const reconcileOnceOwnershipSettles = (subgraphNode: SubgraphNode) => {
    queueMicrotask(() => {
      dropOutOfScope()
      rescanHost(subgraphNode)
    })
  }

  const subscribe = (subgraph: Subgraph): (() => void) => {
    const onDemoted = (
      event: CustomEvent<SubgraphEventMap['widget-demoted']>,
    ) => {
      const { subgraphNode, widget } = event.detail
      removeHostWidgetCandidate(subgraphNode, widget.name)
      reconcileOnceOwnershipSettles(subgraphNode)
    }
    const onPromoted = (
      event: CustomEvent<SubgraphEventMap['widget-promoted']>,
    ) => {
      reconcileOnceOwnershipSettles(event.detail.subgraphNode)
    }

    subgraph.events.addEventListener('widget-demoted', onDemoted)
    subgraph.events.addEventListener('widget-promoted', onPromoted)
    return () => {
      subgraph.events.removeEventListener('widget-demoted', onDemoted)
      subgraph.events.removeEventListener('widget-promoted', onPromoted)
    }
  }

  const attach = (subgraph: Subgraph): void => {
    const existing = subscriptions.get(subgraph)
    if (existing) {
      existing.hostCount += 1
      return
    }

    subscriptions.set(subgraph, {
      unsubscribe: subscribe(subgraph),
      hostCount: 1,
    })
    for (const node of subgraph.nodes) attachNode(node)
  }

  const detach = (subgraph: Subgraph): void => {
    const subscription = subscriptions.get(subgraph)
    if (!subscription) return

    subscription.hostCount -= 1
    if (subscription.hostCount > 0) return

    subscription.unsubscribe()
    subscriptions.delete(subgraph)
    for (const node of subgraph.nodes) detachNode(node)
  }

  const attachNode = (node: LGraphNode): void => {
    if (!node.isSubgraphNode()) return
    if (attachedHosts.has(node)) return
    attachedHosts.add(node)
    attach(node.subgraph)
  }

  const detachNode = (node: LGraphNode): void => {
    if (!node.isSubgraphNode()) return
    if (!attachedHosts.delete(node)) return
    detach(node.subgraph)
  }

  const dispose = (): void => {
    for (const { unsubscribe } of subscriptions.values()) unsubscribe()
    subscriptions.clear()
  }

  return { attachNode, detachNode, attach, dispose }
}
