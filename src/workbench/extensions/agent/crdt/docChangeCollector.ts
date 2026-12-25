import {
  linksMap,
  nodesMap,
  OPAQUE_WIDGETS_KEY,
} from '@comfyorg/comfy-multi-player'
import * as Y from 'yjs'

import type { InteriorLink } from './agentSubgraphDefinitions'
import {
  definitionsObserverRoot,
  droppedByReplacement,
  heldBeforeReplacement,
} from './agentSubgraphDefinitions'
import type { FrameChanges, NodeChange } from './liveGraphApplier'
import { readDocGroups, SYNCED_NODE_FIELDS } from './liveGraphApplier'

/**
 * Collects what the Y observers on one follower document report between two
 * `take()` calls, in the shape the applier consumes. Observers fire
 * synchronously inside `applyRemoteUpdate`, so the frame that delivered an
 * update sees exactly that update's changes. Changes stay collected until a
 * graph is there to take them, so a frame delivered before the graph loads is
 * applied once it does.
 */
export class DocChangeCollector {
  private readonly nodes = new Map<string, NodeChange>()
  private readonly widgets = new Map<string, Set<string> | 'all'>()
  private readonly resyncNodes = new Map<string, Set<string>>()
  private readonly links = new Set<string>()
  private readonly interiors = new Map<
    string,
    Map<string, Set<string> | 'all'>
  >()
  private readonly interiorDefinitions = new Set<string>()
  private readonly definitionNames = new Set<string>()
  private readonly interiorDeletes = new Map<string, Set<string>>()
  private readonly interiorAdds = new Map<string, Set<string>>()
  private readonly interiorLinkAdds = new Map<string, Set<string>>()
  private readonly interiorRecoveredAdds = new Map<string, Set<string>>()
  private readonly interiorRecoveredLinkAdds = new Map<string, Set<string>>()
  private readonly interiorDroppedLinks = new Map<
    string,
    Map<string, InteriorLink>
  >()
  private readonly groups = new Set<string>()
  private readonly nodesMap: Y.Map<Y.Map<unknown>>
  private readonly linksMap: Y.Map<unknown>
  private readonly definitionsMap: Y.Map<unknown>
  private readonly metaMap: Y.Map<unknown>
  private readonly stamps: Y.Map<unknown>

  constructor(doc: Y.Doc) {
    this.stamps = doc.getMap('__stamps')
    this.nodesMap = nodesMap(doc)
    this.linksMap = linksMap(doc)
    this.definitionsMap = definitionsObserverRoot(doc)
    this.metaMap = doc.getMap<unknown>('meta')
    this.nodesMap.observeDeep(this.onNodesChanged)
    this.linksMap.observe(this.onLinksChanged)
    this.definitionsMap.observeDeep(this.onDefinitionsChanged)
    this.metaMap.observe(this.onMetaChanged)
  }

  /** Returns everything collected so far without clearing it. */
  peek(): FrameChanges {
    return {
      nodes: new Map(this.nodes),
      widgets: new Map(this.widgets),
      resyncNodes: new Map(
        [...this.resyncNodes].map(([id, keys]) => [id, new Set(keys)]),
      ),
      links: new Set(this.links),
      interiors: new Map(
        [...this.interiors].map(([definitionId, nodes]) => [
          definitionId,
          new Map(nodes),
        ]),
      ),
      interiorDefinitions: new Set(this.interiorDefinitions),
      definitionNames: new Set(this.definitionNames),
      interiorDeletes: new Map(
        [...this.interiorDeletes].map(([definitionId, nodeIds]) => [
          definitionId,
          new Set(nodeIds),
        ]),
      ),
      interiorAdds: copyKeyed(this.interiorAdds),
      interiorLinkAdds: copyKeyed(this.interiorLinkAdds),
      interiorRecoveredAdds: copyKeyed(this.interiorRecoveredAdds),
      interiorRecoveredLinkAdds: copyKeyed(this.interiorRecoveredLinkAdds),
      interiorDroppedLinks: new Map(
        [...this.interiorDroppedLinks].map(([definitionId, links]) => [
          definitionId,
          new Map(links),
        ]),
      ),
      groups: new Set(this.groups),
    }
  }

  /** Returns and clears everything collected so far. */
  take(): FrameChanges {
    const changes = this.peek()
    this.discard()
    return changes
  }

  discard(): void {
    this.nodes.clear()
    this.widgets.clear()
    this.resyncNodes.clear()
    this.links.clear()
    this.interiors.clear()
    this.interiorDefinitions.clear()
    this.definitionNames.clear()
    this.interiorDeletes.clear()
    this.interiorAdds.clear()
    this.interiorLinkAdds.clear()
    this.interiorRecoveredAdds.clear()
    this.interiorRecoveredLinkAdds.clear()
    this.interiorDroppedLinks.clear()
    this.groups.clear()
  }

  destroy(): void {
    this.nodesMap.unobserveDeep(this.onNodesChanged)
    this.linksMap.unobserve(this.onLinksChanged)
    this.definitionsMap.unobserveDeep(this.onDefinitionsChanged)
    this.metaMap.unobserve(this.onMetaChanged)
    this.discard()
  }

  private markInterior(
    definitionId: string,
    nodeId: string,
    names: ReadonlySet<string> | 'all',
  ): void {
    let nodes = this.interiors.get(definitionId)
    if (!nodes) {
      nodes = new Map()
      this.interiors.set(definitionId, nodes)
    }
    if (names === 'all') {
      if (nodes.get(nodeId) === undefined) nodes.set(nodeId, 'all')
      return
    }
    const current = nodes.get(nodeId)
    const merged = current === 'all' || !current ? new Set<string>() : current
    for (const name of names) merged.add(name)
    nodes.set(nodeId, merged)
  }

  private readonly onDefinitionsChanged = (
    events: Y.YEvent<Y.AbstractType<unknown>>[],
  ): void => {
    for (const event of events) this.collectDefinitionEvent(event)
  }

  private collectDefinitionEvent(
    event: Y.YEvent<Y.AbstractType<unknown>>,
  ): void {
    const path = event.path.map(String)
    const nodesIndex = path.lastIndexOf('nodes')
    if (nodesIndex >= 1 && path.length > nodesIndex + 1) {
      this.collectInteriorEvent(event, path, nodesIndex)
      return
    }
    this.collectDefinitionResync(event, path)
  }

  private collectInteriorEvent(
    event: Y.YEvent<Y.AbstractType<unknown>>,
    path: string[],
    nodesIndex: number,
  ): void {
    const definitionId = path[nodesIndex - 1]
    const nodeId = path[nodesIndex + 1]
    const tail = path[nodesIndex + 2]
    if (tail === 'widgets' && event instanceof Y.YMapEvent) {
      this.markInterior(definitionId, nodeId, new Set(event.keysChanged))
      return
    }
    this.markInterior(definitionId, nodeId, 'all')
  }

  private collectDefinitionResync(
    event: Y.YEvent<Y.AbstractType<unknown>>,
    path: string[],
  ): void {
    const subgraphsIndex = path.lastIndexOf('subgraphs')
    const definitionId =
      subgraphsIndex >= 0 && path.length > subgraphsIndex + 1
        ? path[subgraphsIndex + 1]
        : path[0]
    if (definitionId) {
      this.interiorDefinitions.add(definitionId)
      this.collectInteriorKeys(event, definitionId, path.at(-1))
      if (
        path.at(-1) === definitionId &&
        event instanceof Y.YMapEvent &&
        event.keysChanged.has('name')
      )
        this.definitionNames.add(definitionId)
    }
    if (event.target === this.definitionsMap && event instanceof Y.YMapEvent) {
      for (const [id, change] of event.changes.keys) {
        this.interiorDefinitions.add(id)
        if (change.action === 'add') this.collectInitialAdditions(id)
        else if (change.action === 'update') {
          this.definitionNames.add(id)
          this.collectInitialAdditions(id, {
            transaction: event.transaction,
            held: heldBeforeReplacement(change.oldValue, event.transaction),
          })
          this.collectReplacementDrops(id, change.oldValue, event.transaction)
        }
      }
    }
  }

  /**
   * `replacing` describes a replacement of a definition this document already
   * held. A key its transaction stamps was never in this document, so this
   * canvas cannot hold it or have removed it, and it is not reported as
   * recovered. A key the replaced definition held was already delivered here,
   * so it is not reported at all: the canvas may have removed it, and the
   * replacement must not bring it back.
   */
  private collectInitialAdditions(
    id: string,
    replacing?: {
      transaction: Y.Transaction
      held: { nodes: ReadonlySet<string>; links: ReadonlySet<string> }
    },
  ): void {
    const definition = this.definitionsMap.get(id)
    if (!(definition instanceof Y.Map)) return
    const stampedNow = stampedIn(replacing?.transaction)
    // Only post-mint additions have order stamps. Seed ids may have
    // been remapped by LiteGraph and must go through existing pairing.
    // A stamp does not prove this canvas never held the key, so these are
    // also reported as recovered; the applier drops them on a canvas that
    // already holds the definition's additions.
    for (const [container, stamp, into, recovered] of [
      [
        'nodes',
        'interior_node_order',
        this.interiorAdds,
        this.interiorRecoveredAdds,
      ],
      [
        'links',
        'interior_link_order',
        this.interiorLinkAdds,
        this.interiorRecoveredLinkAdds,
      ],
    ] as const) {
      const entries = definition.get(container)
      if (!(entries instanceof Y.Map)) continue
      for (const key of entries.keys()) {
        const stampKey = JSON.stringify([stamp, id, key])
        const added = this.additionOf(
          stampKey,
          stampedNow,
          replacing?.held[container].has(key) ?? false,
        )
        if (added === 'none') continue
        addKeyed(into, id, key)
        if (added === 'recovered') addKeyed(recovered, id, key)
      }
    }
  }

  /**
   * How an interior key stamped `stampKey` is reported: not at all when it is
   * unstamped (a seed) or when the replaced definition already held it, as a
   * new addition when the delivering transaction stamped it, and otherwise as
   * a recovered addition.
   */
  private additionOf(
    stampKey: string,
    stampedNow: ReadonlySet<string> | undefined,
    heldBefore: boolean,
  ): 'none' | 'new' | 'recovered' {
    if (!this.stamps.has(stampKey)) return 'none'
    if (stampedNow?.has(stampKey)) return 'new'
    return heldBefore ? 'none' : 'recovered'
  }

  /**
   * Yjs reports a replaced definition only at the definitions map, with no
   * nested delete events, so the interiors the replacement dropped are read
   * from the replaced value.
   */
  private collectReplacementDrops(
    id: string,
    replaced: unknown,
    transaction: Y.Transaction,
  ): void {
    const dropped = droppedByReplacement(
      replaced,
      this.definitionsMap.get(id),
      transaction,
    )
    for (const key of dropped.nodes) addKeyed(this.interiorDeletes, id, key)
    if (dropped.links.size === 0) return
    const links = this.interiorDroppedLinks.get(id) ?? new Map()
    for (const [key, link] of dropped.links) links.set(key, link)
    this.interiorDroppedLinks.set(id, links)
  }

  private collectInteriorKeys(
    event: Y.YEvent<Y.AbstractType<unknown>>,
    definitionId: string,
    container: string | undefined,
  ): void {
    if (container === 'nodes') this.collectInteriorNodeKeys(event, definitionId)
    else if (container === 'links')
      this.collectInteriorLinkKeys(event, definitionId)
  }

  private collectInteriorNodeKeys(
    event: Y.YEvent<Y.AbstractType<unknown>>,
    definitionId: string,
  ): void {
    if (!(event instanceof Y.YMapEvent)) return
    for (const [nodeId, change] of event.changes.keys) {
      const into =
        change.action === 'delete' ? this.interiorDeletes : this.interiorAdds
      addKeyed(into, definitionId, nodeId)
    }
  }

  private collectInteriorLinkKeys(
    event: Y.YEvent<Y.AbstractType<unknown>>,
    definitionId: string,
  ): void {
    if (!(event instanceof Y.YMapEvent)) return
    for (const [linkId, change] of event.changes.keys) {
      if (change.action !== 'delete')
        addKeyed(this.interiorLinkAdds, definitionId, linkId)
    }
  }

  private readonly onNodesChanged = (
    events: Y.YEvent<Y.AbstractType<unknown>>[],
  ): void => {
    for (const event of events) {
      if (event instanceof Y.YArrayEvent) this.onOpaqueWidgetsChanged(event)
      else if (event instanceof Y.YMapEvent) this.onNodeMapChanged(event)
    }
  }

  private onNodeMapChanged(event: Y.YMapEvent<unknown>): void {
    if (event.target === this.nodesMap) this.onNodeEntriesChanged(event)
    else if (event.path.length === 1) this.onNodeFieldsChanged(event)
    else if (event.path[1] === 'widgets') this.onNamedWidgetsChanged(event)
    else if (event.path[1] === 'flags')
      this.markFields(
        String(event.path[0]),
        [...event.keysChanged].map((key) => `flags.${key}`),
      )
  }

  private onOpaqueWidgetsChanged(event: Y.YArrayEvent<unknown>): void {
    if (event.path.length === 2 && event.path[1] === OPAQUE_WIDGETS_KEY)
      this.widgets.set(String(event.path[0]), 'all')
  }

  private onNodeEntriesChanged(event: Y.YMapEvent<unknown>): void {
    for (const [id, change] of event.changes.keys)
      this.nodes.set(id, change.action)
  }

  private onNamedWidgetsChanged(event: Y.YMapEvent<unknown>): void {
    const id = String(event.path[0])
    const current = this.widgets.get(id)
    if (current === 'all') return
    const names = current ?? new Set<string>()
    for (const name of event.keysChanged) names.add(name)
    this.widgets.set(id, names)
  }

  private onNodeFieldsChanged(event: Y.YMapEvent<unknown>): void {
    const id = String(event.path[0])
    if (
      event.keysChanged.has('widgets') ||
      event.keysChanged.has(OPAQUE_WIDGETS_KEY)
    )
      this.widgets.set(id, 'all')
    this.markFields(id, event.keysChanged)
  }

  private markFields(id: string, keys: Iterable<string>): void {
    const synced = [...keys].filter(
      (key) => SYNCED_NODE_FIELDS.has(key) || key.startsWith('flags.'),
    )
    if (synced.length === 0) return
    const current = this.resyncNodes.get(id) ?? new Set<string>()
    for (const key of synced) current.add(key)
    this.resyncNodes.set(id, current)
  }

  private readonly onLinksChanged = (event: Y.YMapEvent<unknown>): void => {
    for (const id of event.keysChanged) this.links.add(id)
  }

  private readonly onMetaChanged = (event: Y.YMapEvent<unknown>): void => {
    const change = event.changes.keys.get('groups')
    if (!change) return
    const before = readDocGroups(change.oldValue)
    const after = readDocGroups(this.metaMap.get('groups'))
    for (const id of before.keys()) if (!after.has(id)) this.groups.add(id)
    for (const id of after.keys()) if (!before.has(id)) this.groups.add(id)
  }
}

function addKeyed(
  into: Map<string, Set<string>>,
  definitionId: string,
  key: string,
): void {
  const keys = into.get(definitionId) ?? new Set<string>()
  keys.add(key)
  into.set(definitionId, keys)
}

function copyKeyed(
  source: ReadonlyMap<string, ReadonlySet<string>>,
): Map<string, Set<string>> {
  return new Map([...source].map(([key, values]) => [key, new Set(values)]))
}

/** The `__stamps` keys `transaction` wrote, if it is given. */
function stampedIn(
  transaction: Y.Transaction | undefined,
): ReadonlySet<string> | undefined {
  const stamps = transaction?.doc.share.get('__stamps')
  const changed = stamps && transaction?.changed.get(stamps)
  return changed
    ? new Set([...changed].filter((key) => key !== null))
    : undefined
}
