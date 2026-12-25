import {
  linksMap,
  nodesMap,
  OPAQUE_WIDGETS_KEY,
} from '@comfyorg/comfy-multi-player'
import * as Y from 'yjs'

import {
  definitionsObserverRoot,
  readSubgraphInteriorTypes,
  readSubgraphInteriorLinks,
} from './agentSubgraphDefinitions'
import type { InteriorLink } from './agentSubgraphDefinitions'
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
  private readonly interiorDeletes = new Map<string, Set<string>>()
  private readonly interiorDeletedTypes = new Map<
    string,
    Map<string, string | undefined>
  >()
  private readonly interiorDeletedLinks = new Map<
    string,
    Map<string, InteriorLink[]>
  >()
  private readonly interiorAdds = new Map<string, Set<string>>()
  private readonly interiorLinkAdds = new Map<string, Set<string>>()
  private readonly interiorRecoveredAdds = new Map<string, Set<string>>()
  private readonly interiorRecoveredLinkAdds = new Map<string, Set<string>>()
  private readonly groups = new Set<string>()
  private readonly nodesMap: Y.Map<Y.Map<unknown>>
  private readonly linksMap: Y.Map<unknown>
  private readonly definitionsMap: Y.Map<unknown>
  private readonly metaMap: Y.Map<unknown>
  private readonly stamps: Y.Map<unknown>
  private readonly doc: Y.Doc
  /**
   * Interior node types per definition as of the last definitions event. A
   * deleted entry is unreadable once Yjs reports it, so its type comes from here.
   */
  private knownInteriorTypes: Map<string, Map<string, string | undefined>>
  /** Interior links per definition, refreshed like the types. */
  private knownInteriorLinks: Map<string, Map<string, InteriorLink>>

  constructor(doc: Y.Doc) {
    this.doc = doc
    this.knownInteriorTypes = readSubgraphInteriorTypes(doc)
    this.knownInteriorLinks = readSubgraphInteriorLinks(doc)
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
      interiorDeletes: new Map(
        [...this.interiorDeletes].map(([definitionId, nodeIds]) => [
          definitionId,
          new Set(nodeIds),
        ]),
      ),
      interiorDeletedTypes: new Map(
        [...this.interiorDeletedTypes].map(([definitionId, types]) => [
          definitionId,
          new Map(types),
        ]),
      ),
      interiorDeletedLinks: new Map(
        [...this.interiorDeletedLinks].map(([definitionId, links]) => [
          definitionId,
          new Map(links),
        ]),
      ),
      interiorAdds: copyKeyed(this.interiorAdds),
      interiorLinkAdds: copyKeyed(this.interiorLinkAdds),
      interiorRecoveredAdds: copyKeyed(this.interiorRecoveredAdds),
      interiorRecoveredLinkAdds: copyKeyed(this.interiorRecoveredLinkAdds),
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
    this.interiorDeletes.clear()
    this.interiorDeletedTypes.clear()
    this.interiorDeletedLinks.clear()
    this.interiorAdds.clear()
    this.interiorLinkAdds.clear()
    this.interiorRecoveredAdds.clear()
    this.interiorRecoveredLinkAdds.clear()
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
    this.knownInteriorTypes = readSubgraphInteriorTypes(this.doc)
    this.knownInteriorLinks = readSubgraphInteriorLinks(this.doc)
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
    }
    if (!(event instanceof Y.YMapEvent)) return
    if (event.target === this.definitionsMap || path.at(-1) === 'subgraphs') {
      for (const [id, change] of event.changes.keys) {
        this.interiorDefinitions.add(id)
        // Yjs reports a newly delivered definition only at its parent.
        if (change.action !== 'delete')
          this.collectInitialAdditions(id, event.target.get(id))
      }
    }
  }

  private collectInitialAdditions(id: string, definition: unknown): void {
    if (!(definition instanceof Y.Map)) return
    this.interiorDefinitions.add(id)
    const definitions = definition.get('definitions')
    const nested = definitions instanceof Y.Map && definitions.get('subgraphs')
    if (nested instanceof Y.Map)
      nested.forEach((child, key) => this.collectInitialAdditions(key, child))
    // Stamps are candidates. The applier pairs already-present nodes first.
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
        if (!this.stamps.has(JSON.stringify([stamp, id, key]))) continue
        addKeyed(into, id, key)
        addKeyed(recovered, id, key)
      }
    }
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
      if (change.action !== 'delete') continue
      const known = this.knownInteriorTypes.get(definitionId)
      if (!known?.has(nodeId)) continue
      const types = this.interiorDeletedTypes.get(definitionId) ?? new Map()
      // Keep the first record: an id deleted, re-added as another type and
      // deleted again before take() names the node the canvas still holds.
      if (types.has(nodeId)) continue
      types.set(nodeId, known.get(nodeId))
      this.interiorDeletedTypes.set(definitionId, types)
      const links = this.interiorDeletedLinks.get(definitionId) ?? new Map()
      links.set(
        nodeId,
        [...(this.knownInteriorLinks.get(definitionId)?.values() ?? [])].filter(
          (link) => link.origin === nodeId || link.target === nodeId,
        ),
      )
      this.interiorDeletedLinks.set(definitionId, links)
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
