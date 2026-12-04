import type {
  LGraph,
  LLink,
  Reroute
} from '@comfyorg/graph-model/entityRegistry'
import { st, t } from '@/i18n'
import type { IContextMenuValue } from '@/lib/litegraph/src/types/contextMenu'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { useLinkStore } from '@/stores/linkStore'
import { useNodeDataStore } from '@/stores/nodeDataStore'
import { outputNameId, useOutputNameStore } from '@/stores/outputNameStore'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { GraphScope } from '@comfyorg/graph-model/graphScopeId'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'

import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import { cancelPendingLinkBadgeStackExpansion } from './linkBadges'
import {
  cancelLinkHideTransition,
  startLinkHideTransitions
} from '@/lib/litegraph/src/canvas/linkHideTransition'

export interface LinkMutationHost {
  emitBeforeChange(): void
  emitAfterChange(): void
  setDirty(fgcanvas: boolean, bgcanvas?: boolean): void
}

export interface LinkRenameHost extends LinkMutationHost {
  prompt(
    title: string,
    value: string | number,
    callback: (value: string) => void,
    event: CanvasPointerEvent
  ): unknown
}

export function mutateLink(host: LinkMutationHost, mutation: () => void): void {
  host.emitBeforeChange()
  try {
    mutation()
    host.setDirty(false, true)
  } finally {
    host.emitAfterChange()
  }
}

export function hideLink(
  host: LinkMutationHost,
  scope: GraphScope,
  linkId: LinkId
): void {
  hideLinks(host, scope, [linkId])
}

function originOutputName(
  scope: GraphScope,
  linkId: LinkId
): string | undefined {
  const topology = useLinkStore().getTopology(scope.rootGraphId, linkId)
  if (!topology || topology.graphId !== scope.owningGraphId) return
  const output = useNodeDataStore().getNode(
    scope.rootGraphId,
    topology.originNodeId
  )?.outputs[topology.originSlot]
  if (!output) return
  return useOutputNameStore().get(
    outputNameId(scope.rootGraphId, topology.originNodeId, output.name)
  )?.name
}

export function hideLinks(
  host: LinkMutationHost,
  scope: GraphScope,
  linkIds: Iterable<LinkId>
): void {
  mutateLink(host, () => {
    const store = useLinkPresentationStore()
    const newlyHidden: LinkId[] = []
    for (const linkId of linkIds) {
      const presentation = store.getPresentation(scope, linkId)
      if (presentation?.hidden === true) continue
      store.patch(scope, linkId, {
        hidden: true,
        label: presentation?.label ?? originOutputName(scope, linkId)
      })
      if (store.getPresentation(scope, linkId)?.hidden === true)
        newlyHidden.push(linkId)
    }
    startLinkHideTransitions(scope.rootGraphId, newlyHidden, performance.now())
  })
}

export function showLinks(
  host: LinkMutationHost,
  scope: GraphScope,
  linkIds: Iterable<LinkId>
): void {
  mutateLink(host, () => {
    const store = useLinkPresentationStore()
    for (const linkId of linkIds) store.patch(scope, linkId, { hidden: false })
  })
}

/** The visible links among a slot's links, with the menu label that hides them; undefined when none is visible. */
export function getSlotLinksToHide(
  scope: GraphScope,
  direction: SlotDirection,
  slotLinkIds: readonly LinkId[]
): { label: string; linkIds: LinkId[] } | undefined {
  const store = useLinkPresentationStore()
  const linkIds = slotLinkIds.filter(
    (linkId) => store.getPresentation(scope, linkId)?.hidden !== true
  )
  if (!linkIds.length) return
  const label = direction === 'output' ? 'Hide Links' : 'Hide Link'
  return { label: st(`contextMenu.${label}`, label), linkIds }
}

export function getLinkStackMenuOptions(): IContextMenuValue<string>[] {
  return ['Rename', 'Show Links'].map((value) => ({
    content: st(`contextMenu.${value}`, value),
    value
  }))
}

export function getVisibleRerouteLink(
  graph: LGraph,
  reroute: Reroute
): LLink | undefined {
  const scope = graphScopeOf(graph)
  const store = useLinkPresentationStore()
  for (const linkId of reroute.linkIds) {
    const link = graph.getLink(linkId)
    if (link && store.getPresentation(scope, linkId)?.hidden !== true)
      return link
  }
}

export function showLink(
  host: LinkMutationHost,
  scope: GraphScope,
  linkId: LinkId
): void {
  mutateLink(host, () => {
    cancelLinkHideTransition(scope.rootGraphId, linkId)
    useLinkPresentationStore().patch(scope, linkId, { hidden: false })
  })
}

export function renameLinks(
  host: LinkMutationHost,
  scope: GraphScope,
  linkIds: Iterable<LinkId>,
  value: string
): void {
  const label = value.trim() || undefined
  mutateLink(host, () => {
    const store = useLinkPresentationStore()
    for (const linkId of linkIds) store.patch(scope, linkId, { label })
  })
}

/** Prompts for one name and gives it to every listed link, seeded with the first link's name. */
export function promptRenameLinkBadge(
  host: LinkRenameHost,
  scope: GraphScope,
  linkIds: readonly LinkId[],
  event: CanvasPointerEvent,
  onRename?: (value: string) => void
): void {
  cancelPendingLinkBadgeStackExpansion(host)
  host.prompt(
    t('contextMenu.Rename'),
    useLinkPresentationStore().getPresentation(scope, linkIds[0])?.label ?? '',
    (value) => {
      renameLinks(host, scope, linkIds, value)
      onRename?.(value)
    },
    event
  )
}

export function getLinkMenuOptions(
  scope: GraphScope,
  linkId?: LinkId
): (IContextMenuValue<string> | string | null)[] {
  const options: (IContextMenuValue<string> | string | null)[] = []
  const hidden =
    linkId !== undefined &&
    useLinkPresentationStore().getPresentation(scope, linkId)?.hidden
  if (linkId !== undefined) {
    const actions = hidden ? ['Rename', 'Show Link'] : ['Hide Link']
    for (const value of actions) {
      options.push({ content: st(`contextMenu.${value}`, value), value })
    }
    options.push(null)
  }
  options.push('Add Node')
  if (!hidden) options.push('Add Reroute')
  options.push(null, 'Delete', null)
  return options
}
