import {
  linksMap,
  nodesMap,
  OPAQUE_WIDGETS_KEY,
} from '@comfyorg/comfy-multi-player'
import { isEqual } from 'es-toolkit'
import * as Y from 'yjs'

import {
  definitionsObserverRoot,
  readBoundaryDeclarations,
  readInteriorLink,
  readSubgraphInteriorTypes,
  readSubgraphInteriorLinks,
} from './agentSubgraphDefinitions'
import type {
  BoundaryDeclarations,
  InteriorLink,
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
  /**
   * Each definition's boundary declarations before the first change since the
   * last `take()`; `undefined` when the document did not declare it then,
   * until a later change records its first concrete declarations.
   */
  private readonly inputBaselines = new Map<
    string,
    BoundaryDeclarations extends ReadonlyMap<string, infer V>
      ? V | undefined
      : never
  >()
  private readonly interiorDeletes = new Map<string, Set<string>>()
  private readonly interiorDeletedTypes = new Map<
    string,
    Map<string, string | undefined>
  >()
  private readonly interiorDeletedLinks = new Map<
    string,
    Map<string, InteriorLink[]>
  >()
  private readonly interiorLinkDeletes = new Map<string, Set<string>>()
  private readonly interiorLinkDeleteRecords = new Map<
    string,
    Map<string, InteriorLink>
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
  private readonly restamped = new Set<string>()
  private readonly doc: Y.Doc
  /**
   * Interior node types per definition as of the last definitions event. A
   * deleted entry is unreadable once Yjs reports it, so its type comes from here.
   */
  private knownInteriorTypes: Map<string, Map<string, string | undefined>>
  /** Interior links per definition, refreshed like the types. */
  private knownInteriorLinks: Map<string, Map<string, InteriorLink>>
  /**
   * Interior node and link keys per definition as of the last event. A
   * replaced Y.Map is unreadable once detached, so a same-key replacement is
   * diffed against this.
   */
  private known: Map<string, InteriorKeys>
  /** Boundary declarations per definition as of the last event. */
  private knownBoundaries: BoundaryDeclarations

  constructor(doc: Y.Doc) {
    this.doc = doc
    this.knownInteriorTypes = readSubgraphInteriorTypes(doc)
    this.knownInteriorLinks = readSubgraphInteriorLinks(doc)
    this.stamps = doc.getMap('__stamps')
    this.nodesMap = nodesMap(doc)
    this.linksMap = linksMap(doc)
    this.definitionsMap = definitionsObserverRoot(doc)
    this.metaMap = doc.getMap<unknown>('meta')
    this.known = interiorKeysOf(this.definitionsMap)
    this.knownBoundaries = readBoundaryDeclarations(doc)
    this.nodesMap.observeDeep(this.onNodesChanged)
    this.linksMap.observe(this.onLinksChanged)
    this.definitionsMap.observeDeep(this.onDefinitionsChanged)
    this.metaMap.observe(this.onMetaChanged)
    this.stamps.observe(this.onStampsChanged)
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
      definitionInputAppends: this.definitionInputAppends(),
      definitionInputRemovals: this.definitionInputRemovals(),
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
      interiorLinkDeletes: copyKeyed(this.interiorLinkDeletes),
      interiorLinkDeleteRecords: new Map(
        [...this.interiorLinkDeleteRecords].map(([definitionId, links]) => [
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
    this.definitionNames.clear()
    this.inputBaselines.clear()
    this.interiorDeletes.clear()
    this.interiorDeletedTypes.clear()
    this.interiorDeletedLinks.clear()
    this.interiorLinkDeletes.clear()
    this.interiorLinkDeleteRecords.clear()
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
    this.stamps.unobserve(this.onStampsChanged)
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

  private readonly onStampsChanged = (event: Y.YMapEvent<unknown>): void => {
    for (const key of event.keysChanged) this.restamped.add(key)
  }

  private readonly onDefinitionsChanged = (
    events: Y.YEvent<Y.AbstractType<unknown>>[],
  ): void => {
    for (const event of events) this.collectDefinitionEvent(event)
    this.knownInteriorTypes = readSubgraphInteriorTypes(this.doc)
    this.knownInteriorLinks = readSubgraphInteriorLinks(this.doc)
    this.collectBoundaryBaselines()
    // An edit inside an interior node, such as a widget value, changes no
    // node or link key, so the snapshot stays current.
    if (events.every(isInsideInteriorNode)) return
    // A replaced ancestor hides dropped children from observeDeep. Compare
    // the whole transaction so a definition moved elsewhere stays live.
    const current = interiorKeysOf(this.definitionsMap)
    for (const [id, before] of this.known) {
      if (!before.nested || current.has(id)) continue
      this.interiorDefinitions.add(id)
      this.collectReplacedKeys(id)
    }
    this.known = current
    this.restamped.clear()
  }

  private collectBoundaryBaselines(): void {
    const current = readBoundaryDeclarations(this.doc)
    for (const id of new Set([
      ...this.knownBoundaries.keys(),
      ...current.keys(),
    ])) {
      const before = this.knownBoundaries.get(id)
      if (isEqual(before, current.get(id))) continue
      // A definition first declared since the last take() has no baseline,
      // so that delivery alone is never an append. Its first concrete
      // declarations become the baseline for a later extension, as when a
      // catch-up and an append both arrive before the graph loads
      // (https://github.com/Comfy-Org/ComfyUI_frontend/pull/26126#discussion_r5066579264).
      if (this.inputBaselines.get(id) !== undefined) continue
      this.inputBaselines.set(id, before)
    }
    this.knownBoundaries = current
  }

  /**
   * The declaration count each definition held before the collected changes,
   * for those whose declarations the changes only extended. A declaration the
   * document already held is not new here, even if the canvas lacks it: a
   * person may have removed that input, and a removal never reaches the
   * document.
   */
  private definitionInputAppends(): Map<string, number> {
    const appends = new Map<string, number>()
    for (const [id, before] of this.inputBaselines) {
      const now = this.knownBoundaries.get(id)
      if (!before || !now || now.length <= before.length) continue
      if (isEqual(now.slice(0, before.length), before))
        appends.set(id, before.length)
    }
    return appends
  }

  private definitionInputRemovals(): BoundaryDeclarations {
    const removed = new Map()
    for (const [id, before] of this.inputBaselines) {
      const now = this.knownBoundaries.get(id)
      if (
        before &&
        now &&
        before.length === now.length + 1 &&
        isEqual(before.slice(0, -1), now)
      )
        removed.set(id, before)
    }
    return removed
  }

  private collectDefinitionEvent(
    event: Y.YEvent<Y.AbstractType<unknown>>,
  ): void {
    const path = event.path.map(String)
    if (isInsideInteriorNode(event)) {
      this.collectInteriorEvent(event, path, path.lastIndexOf('nodes'))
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
    if (event instanceof Y.YMapEvent) this.collectDefinitionKeys(event, path)
  }

  /**
   * Yjs reports a delivered or replaced subtree only at its parent, so a
   * definition, a nested `definitions` container or its `subgraphs` map is
   * scanned here. A replacement also removes what the new value lacks.
   */
  private collectDefinitionKeys(
    event: Y.YMapEvent<unknown>,
    path: string[],
  ): void {
    const target = event.target
    const holdsDefinitions =
      target === this.definitionsMap || path.at(-1) === 'subgraphs'
    for (const [key, change] of event.changes.keys) {
      if (holdsDefinitions) this.interiorDefinitions.add(key)
      if (change.action === 'delete') continue
      const replaced =
        change.action === 'update' ? event.transaction : undefined
      if (holdsDefinitions)
        this.collectInitialAdditions(key, target.get(key), replaced)
      else {
        const container = nestedContainer(target, key, path)
        if (container) this.collectNestedAdditions(container, replaced)
      }
    }
  }

  private collectNestedAdditions(
    definitions: Y.Map<unknown>,
    replaced: Y.Transaction | undefined,
  ): void {
    const nested = definitions.get('subgraphs')
    if (nested instanceof Y.Map)
      nested.forEach((child, key) =>
        this.collectInitialAdditions(key, child, replaced),
      )
  }

  private collectInitialAdditions(
    id: string,
    definition: unknown,
    replaced?: Y.Transaction,
  ): void {
    if (!(definition instanceof Y.Map)) return
    this.interiorDefinitions.add(id)
    const definitions = definition.get('definitions')
    if (definitions instanceof Y.Map)
      this.collectNestedAdditions(definitions, replaced)
    if (replaced) {
      this.definitionNames.add(id)
      this.collectReplacedKeys(id, definition)
    }
    // Stamps are candidates. The applier pairs already-present nodes first.
    // A stamp does not prove this canvas never held the key, so these are
    // also reported as recovered; the applier drops them on a canvas that
    // already holds the definition's additions.
    this.collectStampedKeys(id, definition, {
      held: replaced ? this.known.get(id) : undefined,
      stampedNow: stampedIn(replaced),
    })
  }

  private collectStampedKeys(
    id: string,
    definition: Y.Map<unknown>,
    replacing: {
      held: InteriorKeys | undefined
      stampedNow: ReadonlySet<string> | undefined
    },
  ): void {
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
        const added = this.additionOf(
          JSON.stringify([stamp, id, key]),
          replacing.stampedNow,
          replacing.held?.[container].has(key) ?? false,
        )
        if (added !== 'none') addKeyed(into, id, key)
        if (added === 'recovered') addKeyed(recovered, id, key)
      }
    }
  }

  private additionOf(
    stampKey: string,
    stampedNow: ReadonlySet<string> | undefined,
    heldBefore: boolean,
  ): 'none' | 'new' | 'recovered' {
    if (!this.stamps.has(stampKey)) return 'none'
    if (stampedNow?.has(stampKey)) return 'new'
    return heldBefore && !this.restamped.has(stampKey) ? 'none' : 'recovered'
  }

  private collectReplacedKeys(id: string, definition?: Y.Map<unknown>): void {
    const before = this.known.get(id)
    if (!before) return
    const after = definition && definitionKeys(definition)
    for (const key of before.nodes)
      if (!after?.nodes.has(key)) addKeyed(this.interiorDeletes, id, key)
    if (after) this.collectReplacementAdditions(id, before, after)
    for (const [key, link] of before.links) {
      if (after?.links.has(key)) continue
      addKeyed(this.interiorLinkDeletes, id, key)
      if (!link) continue
      const records = this.interiorLinkDeleteRecords.get(id) ?? new Map()
      records.set(key, link)
      this.interiorLinkDeleteRecords.set(id, records)
    }
  }

  /**
   * A replacement is a fresh mint with no order stamps, so the keys it adds
   * are reported from the diff rather than by the stamp scan.
   */
  private collectReplacementAdditions(
    id: string,
    before: InteriorKeys,
    after: InteriorKeys,
  ): void {
    for (const key of after.nodes)
      if (!before.nodes.has(key)) addKeyed(this.interiorAdds, id, key)
    for (const key of after.links.keys())
      if (!before.links.has(key)) addKeyed(this.interiorLinkAdds, id, key)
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

/** Whether `event` changed something inside one interior node's record. */
function isInsideInteriorNode(
  event: Y.YEvent<Y.AbstractType<unknown>>,
): boolean {
  const path = event.path.map(String)
  const nodesIndex = path.lastIndexOf('nodes')
  return nodesIndex >= 1 && path.length > nodesIndex + 1
}

/** The nested `definitions` map that key `key` of `target` creates or replaces. */
function nestedContainer(
  target: Y.Map<unknown>,
  key: string,
  path: readonly string[],
): Y.Map<unknown> | undefined {
  const isDefinition = path.length === 1 || path.at(-2) === 'subgraphs'
  const container =
    isDefinition && key === 'definitions'
      ? target.get(key)
      : path.at(-1) === 'definitions' && key === 'subgraphs'
        ? target
        : undefined
  return container instanceof Y.Map ? container : undefined
}

interface InteriorKeys {
  nested: boolean
  nodes: Set<string>
  /** Each link key with its record, kept so a replacement can name its endpoints. */
  links: Map<string, InteriorLink | null>
}

function definitionKeys(
  definition: Y.Map<unknown>,
  nested = false,
): InteriorKeys {
  const nodes = definition.get('nodes')
  const links = definition.get('links')
  return {
    nested,
    nodes: new Set(nodes instanceof Y.Map ? [...nodes.keys()] : []),
    links: new Map(
      links instanceof Y.Map
        ? [...links.entries()].map(([key, value]) => [
            key,
            readInteriorLink(key, value),
          ])
        : [],
    ),
  }
}

function interiorKeysOf(
  definitions: Y.Map<unknown>,
  into = new Map<string, InteriorKeys>(),
  isNested = false,
): Map<string, InteriorKeys> {
  definitions.forEach((definition, id) => {
    if (!(definition instanceof Y.Map)) return
    into.set(id, definitionKeys(definition, isNested))
    const container = definition.get('definitions')
    const nested = container instanceof Y.Map && container.get('subgraphs')
    if (nested instanceof Y.Map) interiorKeysOf(nested, into, true)
  })
  return into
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

function stampedIn(
  transaction: Y.Transaction | undefined,
): ReadonlySet<string> | undefined {
  const stamps = transaction?.doc.share.get('__stamps')
  const changed = stamps && transaction?.changed.get(stamps)
  return changed
    ? new Set([...changed].filter((key) => key !== null))
    : undefined
}
