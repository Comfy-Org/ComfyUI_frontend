import { toFrozenSavable } from './schema'
import type {
  AppChromeEnv,
  AppChromePresentation,
  AuditedEditRequest,
  ComponentToken,
  DocumentUid,
  EditBuilder,
  EphemeralPresentWriter,
  EphemeralPreviewInput,
  EphemeralPreviewItem,
  JsonValue,
  MergedNodePresentation,
  NodeBadgeSpec,
  NodeId,
  NodePresentationResult,
  NodeRecord,
  NodeSpec,
  NodeSpecWidgets,
  NodeStatusOverlay,
  PackId,
  PresentService,
  SlotDecoration,
  TrayBadgeEntry,
  TypedNodeView,
  Unsubscribe,
  WidgetDirectiveMap,
  WidgetStateDirective,
  WidgetVisibilityState
} from './types'

interface NodePresentationRuleEntry {
  readonly packId: PackId
  readonly order: number
  readonly targetType: string | '*'
  readonly spec?: NodeSpec
  readonly evaluate: (node: NodeRecord) => NodePresentationResult | undefined
}

interface ChromeRuleEntry {
  readonly packId: PackId
  readonly order: number
  readonly evaluate: (env: AppChromeEnv) => AppChromePresentation | undefined
}

const VISIBILITY_RANK: Record<WidgetVisibilityState, number> = {
  visible: 0,
  disabled: 1,
  hidden: 2
}

/** Monotone lattice merge (`hidden > disabled > visible`) for Overlap Rule 1. */
function mergeWidgetDirective(
  current: WidgetStateDirective | undefined,
  incoming: WidgetStateDirective
): WidgetStateDirective {
  if (!current) return incoming
  const currentRank = VISIBILITY_RANK[current.state]
  const incomingRank = VISIBILITY_RANK[incoming.state]
  if (incomingRank > currentRank) return incoming
  if (incomingRank < currentRank) return current
  const reasons = [current.reason, incoming.reason].filter((r): r is string =>
    Boolean(r)
  )
  return {
    state: current.state,
    reason: reasons.length > 0 ? [...new Set(reasons)].join('; ') : undefined
  }
}

function isNodePresentationResult(
  value: NodePresentationResult | WidgetDirectiveMap
): value is NodePresentationResult {
  const keys = Object.keys(value)
  if (keys.length === 0) return true
  const structuralKeys = new Set(['widgets', 'node', 'slots', 'badges'])
  if (keys.every((k) => structuralKeys.has(k))) {
    const candidate = value as Record<string, unknown>
    // Distinguish a widget literally named "node" ({ state: 'hidden' }) from a result bag.
    const looksLikeDirective = (v: unknown) =>
      typeof v === 'object' &&
      v !== null &&
      'state' in v &&
      typeof v.state === 'string'
    return !Object.values(candidate).some(looksLikeDirective)
  }
  return false
}

function normalizePresentationReturn(
  raw: NodePresentationResult | WidgetDirectiveMap | undefined
): NodePresentationResult | undefined {
  if (!raw) return undefined
  return isNodePresentationResult(raw) ? raw : { widgets: raw }
}

function buildTypedWidgets<S extends NodeSpec>(
  spec: S,
  node: NodeRecord
): NodeSpecWidgets<S> {
  const byName = new Map(node.widgets.map((w) => [w.name, w.value]))
  const values: Record<string, JsonValue> = {}
  for (const [name, fieldSchema] of Object.entries(spec.widgets)) {
    const raw = byName.get(name)
    const parsed = fieldSchema.parse(raw)
    values[name] =
      parsed !== undefined
        ? (parsed as JsonValue)
        : fieldSchema.defaultValue !== undefined
          ? (fieldSchema.defaultValue as JsonValue)
          : (raw ?? null)
  }
  return Object.freeze(values) as NodeSpecWidgets<S>
}

function bindDispose(signal: AbortSignal, cleanup: () => void): Unsubscribe {
  if (signal.aborted) {
    cleanup()
    return () => {}
  }
  let done = false
  const dispose = () => {
    if (done) return
    done = true
    signal.removeEventListener('abort', dispose)
    cleanup()
  }
  signal.addEventListener('abort', dispose, { once: true })
  return dispose
}

function clonePreviewItem(item: EphemeralPreviewItem): EphemeralPreviewItem {
  if (item.kind === 'text') {
    return { kind: 'text', lines: [...item.lines] }
  }
  return { kind: item.kind, url: item.url }
}

function normalizePreviewInput(
  preview: EphemeralPreviewInput
): readonly EphemeralPreviewItem[] | null {
  if (preview === null) return null
  if ('kind' in preview) {
    return [{ kind: 'text', lines: [...preview.lines] }]
  }
  if ('text' in preview) {
    const lines =
      typeof preview.text === 'string'
        ? preview.text.split(/\r?\n/)
        : [...preview.text]
    return [{ kind: 'text', lines }]
  }
  return preview.map(clonePreviewItem)
}

function applyConnectedInputGuard(
  node: NodeRecord,
  widgets: Record<string, WidgetStateDirective>
): void {
  const connectedInputs = new Set(
    node.inputs.filter((slot) => slot.isConnected).map((slot) => slot.name)
  )
  for (const [widgetName, directive] of Object.entries(widgets)) {
    if (directive.state === 'hidden' && connectedInputs.has(widgetName)) {
      widgets[widgetName] = {
        state: 'disabled',
        reason: directive.reason ?? 'Widget input is linked'
      }
    }
  }
}

export interface PresentationRegistry {
  createPresentService(
    packId: PackId,
    signal: AbortSignal,
    getWriter?: (docUid: DocumentUid) => EphemeralPresentWriter | undefined
  ): PresentService
  createEphemeralWriter(
    packId: PackId,
    docUid: DocumentUid,
    callbacks: {
      setStatus: (nodeId: NodeId, status: NodeStatusOverlay | null) => void
      setProgress: (nodeId: NodeId, fraction: number | null) => void
      setEphemeralComponent: (
        nodeId: NodeId,
        token: ComponentToken<unknown, 'node', false>,
        value: unknown
      ) => boolean
      onAuditedEdit: (
        req: AuditedEditRequest,
        build: (tx: EditBuilder) => void
      ) => void
    }
  ): EphemeralPresentWriter

  /**
   * Evaluates all matching presentation rules in deterministic Ben Q9 order:
   * 1. Owning pack (`owningPackId === rule.packId`)
   * 2. Type-targeted rules (`targetType === node.type`)
   * 3. Wildcard rules (`targetType === '*'`)
   */
  evaluateNode(
    node: NodeRecord,
    options?: { readonly owningPackId?: PackId }
  ): MergedNodePresentation
  evaluateAppChrome(env: AppChromeEnv): {
    readonly topBarBadges: readonly (NonNullable<
      AppChromePresentation['topBarBadges']
    >[number] & { readonly packId: PackId })[]
    readonly actionBarButtons: readonly (NonNullable<
      AppChromePresentation['actionBarButtons']
    >[number] & { readonly packId: PackId })[]
  }
  getNodeBadges(docUid: DocumentUid, nodeId: NodeId): readonly TrayBadgeEntry[]
  getNodePreviews(
    docUid: DocumentUid,
    nodeId: NodeId
  ): readonly EphemeralPreviewItem[]
  getNodeData(
    docUid: DocumentUid,
    nodeId: NodeId,
    key: string
  ): JsonValue | undefined
  clearPackEphemeral(packId: PackId): void
  onChange(listener: () => void): Unsubscribe
}

function removePackFromNestedMap<V extends { readonly packId: PackId }>(
  outer: Map<string, Map<string, V>>,
  packId: PackId
): boolean {
  let changed = false
  for (const [outerKey, inner] of outer) {
    for (const [innerKey, entry] of inner) {
      if (entry.packId === packId) {
        inner.delete(innerKey)
        changed = true
      }
    }
    if (inner.size === 0) outer.delete(outerKey)
  }
  return changed
}

function removePackFromMap<V>(
  outer: Map<string, Map<PackId, V>>,
  packId: PackId
): boolean {
  let changed = false
  for (const [outerKey, inner] of outer) {
    if (inner.delete(packId)) changed = true
    if (inner.size === 0) outer.delete(outerKey)
  }
  return changed
}

interface MutableConstraints {
  minW: number | undefined
  minH: number | undefined
  maxW: number | undefined
  maxH: number | undefined
  resizable: boolean | undefined
  fitHeight: boolean | undefined
  hideOutputImages: boolean | undefined
}

function mergeMinBound(cur: number | undefined, next: number): number {
  return cur === undefined ? next : Math.max(cur, next)
}

function mergeMaxBound(cur: number | undefined, next: number): number {
  return cur === undefined ? next : Math.min(cur, next)
}

function applySizeBounds(
  acc: MutableConstraints,
  next: NonNullable<NodePresentationResult['node']>
): void {
  if (next.minSize) {
    acc.minW = mergeMinBound(acc.minW, next.minSize[0])
    acc.minH = mergeMinBound(acc.minH, next.minSize[1])
  }
  if (next.maxSize) {
    acc.maxW = mergeMaxBound(acc.maxW, next.maxSize[0])
    acc.maxH = mergeMaxBound(acc.maxH, next.maxSize[1])
  }
}

function applyNodeConstraints(
  acc: MutableConstraints,
  next: NonNullable<NodePresentationResult['node']>
): void {
  applySizeBounds(acc, next)
  if (
    next.resizable === false ||
    (acc.resizable === undefined && next.resizable === true)
  ) {
    acc.resizable = next.resizable
  }
  if (
    next.fitHeight === true ||
    (acc.fitHeight === undefined && next.fitHeight === false)
  ) {
    acc.fitHeight = next.fitHeight
  }
  if (next.hideOutputImages === true) acc.hideOutputImages = true
}

function mergePresentationInto(
  res: NodePresentationResult,
  packId: PackId,
  widgets: Record<string, WidgetStateDirective>,
  constraints: MutableConstraints,
  slots: Record<string, SlotDecoration>,
  badges: (NodeBadgeSpec & { readonly packId: PackId })[]
): void {
  for (const [widgetName, directive] of Object.entries(res.widgets ?? {})) {
    if (directive) {
      widgets[widgetName] = mergeWidgetDirective(widgets[widgetName], directive)
    }
  }
  if (res.node) applyNodeConstraints(constraints, res.node)
  for (const [slotKey, decoration] of Object.entries(res.slots ?? {})) {
    slots[slotKey] = { ...slots[slotKey], ...decoration }
  }
  for (const badge of res.badges ?? []) {
    badges.push({ ...badge, packId })
  }
}

export function createPresentationRegistry(
  reportFailure: (packId: PackId, area: string, error: unknown) => void
): PresentationRegistry {
  let nextOrder = 1
  const nodeRules: NodePresentationRuleEntry[] = []
  const chromeRules: ChromeRuleEntry[] = []
  const listeners = new Set<() => void>()

  // Pack-keyed multi-badge tray: `${docUid}\0${nodeId}` -> Map<`${packId}\0${key}`, TrayBadgeEntry>
  const badgeTray = new Map<string, Map<string, TrayBadgeEntry>>()
  const previews = new Map<
    string,
    Map<PackId, readonly EphemeralPreviewItem[]>
  >()
  const nodeData = new Map<
    string,
    Map<string, { readonly packId: PackId; readonly value: JsonValue }>
  >()

  const entityKey = (docUid: DocumentUid, nodeId: NodeId) =>
    `${docUid}\0${nodeId}`

  function notify(): void {
    for (const listener of listeners) {
      try {
        listener()
      } catch (error) {
        reportFailure('host' as PackId, 'present.onChange', error)
      }
    }
  }

  function clearPackEphemeral(packId: PackId): void {
    const badgesChanged = removePackFromNestedMap(badgeTray, packId)
    const previewsChanged = removePackFromMap(previews, packId)
    const dataChanged = removePackFromNestedMap(nodeData, packId)
    if (badgesChanged || previewsChanged || dataChanged) notify()
  }

  function createPresentService(
    packId: PackId,
    signal: AbortSignal,
    getWriter?: (docUid: DocumentUid) => EphemeralPresentWriter | undefined
  ): PresentService {
    bindDispose(signal, () => clearPackEphemeral(packId))

    function forNode(
      target: string | NodeSpec,
      rule: (
        arg: never
      ) => NodePresentationResult | WidgetDirectiveMap | undefined
    ): Unsubscribe {
      if (signal.aborted) return () => {}
      const isSpec = typeof target !== 'string'
      const entry: NodePresentationRuleEntry = {
        packId,
        order: nextOrder++,
        targetType: isSpec ? target.type : target,
        spec: isSpec ? target : undefined,
        evaluate(node) {
          if (isSpec) {
            const view: TypedNodeView<NodeSpec> = {
              id: node.id,
              record: node,
              widgets: buildTypedWidgets(target, node)
            }
            return normalizePresentationReturn(rule(view as never))
          }
          return normalizePresentationReturn(rule(node as never))
        }
      }
      nodeRules.push(entry)
      notify()
      return bindDispose(signal, () => {
        const idx = nodeRules.indexOf(entry)
        if (idx !== -1) {
          nodeRules.splice(idx, 1)
          notify()
        }
      })
    }

    function forAllNodes(
      rule: (node: NodeRecord) => NodePresentationResult | undefined
    ): Unsubscribe {
      if (signal.aborted) return () => {}
      const entry: NodePresentationRuleEntry = {
        packId,
        order: nextOrder++,
        targetType: '*',
        evaluate: rule
      }
      nodeRules.push(entry)
      notify()
      return bindDispose(signal, () => {
        const idx = nodeRules.indexOf(entry)
        if (idx !== -1) {
          nodeRules.splice(idx, 1)
          notify()
        }
      })
    }

    function appChrome(
      rule: (env: AppChromeEnv) => AppChromePresentation | undefined
    ): Unsubscribe {
      if (signal.aborted) return () => {}
      const entry: ChromeRuleEntry = {
        packId,
        order: nextOrder++,
        evaluate: rule
      }
      chromeRules.push(entry)
      notify()
      return bindDispose(signal, () => {
        const idx = chromeRules.indexOf(entry)
        if (idx !== -1) {
          chromeRules.splice(idx, 1)
          notify()
        }
      })
    }

    return {
      forNode,
      forAllNodes,
      appChrome,
      getEphemeralWriter(docUid) {
        if (signal.aborted) return undefined
        return getWriter?.(docUid)
      }
    }
  }

  function evaluateNode(
    node: NodeRecord,
    options?: { readonly owningPackId?: PackId }
  ): MergedNodePresentation {
    const ruleTier = (r: NodePresentationRuleEntry) =>
      r.targetType === '*'
        ? 2
        : options?.owningPackId && r.packId === options.owningPackId
          ? 0
          : 1

    const matching = nodeRules
      .filter((r) => r.targetType === '*' || r.targetType === node.type)
      .sort((a, b) => ruleTier(a) - ruleTier(b) || a.order - b.order)

    const widgets: Record<string, WidgetStateDirective> = {}
    const constraints: MutableConstraints = {
      minW: undefined,
      minH: undefined,
      maxW: undefined,
      maxH: undefined,
      resizable: undefined,
      fitHeight: undefined,
      hideOutputImages: undefined
    }
    const slots: Record<string, SlotDecoration> = {}
    const badges: (NodeBadgeSpec & { readonly packId: PackId })[] = []

    for (const rule of matching) {
      try {
        const res = rule.evaluate(node)
        if (res) {
          mergePresentationInto(
            res,
            rule.packId,
            widgets,
            constraints,
            slots,
            badges
          )
        }
      } catch (error) {
        reportFailure(rule.packId, `present.forNode:${rule.targetType}`, error)
      }
    }

    applyConnectedInputGuard(node, widgets)

    return {
      widgets,
      node: {
        minSize:
          constraints.minW !== undefined && constraints.minH !== undefined
            ? [constraints.minW, constraints.minH]
            : undefined,
        maxSize:
          constraints.maxW !== undefined && constraints.maxH !== undefined
            ? [constraints.maxW, constraints.maxH]
            : undefined,
        resizable: constraints.resizable,
        fitHeight: constraints.fitHeight,
        hideOutputImages: constraints.hideOutputImages
      },
      slots,
      badges
    }
  }

  function evaluateAppChrome(env: AppChromeEnv) {
    const topBarBadges: (NonNullable<
      AppChromePresentation['topBarBadges']
    >[number] & { readonly packId: PackId })[] = []
    const actionBarButtons: (NonNullable<
      AppChromePresentation['actionBarButtons']
    >[number] & { readonly packId: PackId })[] = []

    for (const rule of chromeRules) {
      try {
        const res = rule.evaluate(env)
        if (!res) continue
        if (res.topBarBadges) {
          for (const b of res.topBarBadges) {
            topBarBadges.push({ ...b, packId: rule.packId })
          }
        }
        if (res.actionBarButtons) {
          for (const btn of res.actionBarButtons) {
            actionBarButtons.push({ ...btn, packId: rule.packId })
          }
        }
      } catch (error) {
        reportFailure(rule.packId, 'present.appChrome', error)
      }
    }

    return { topBarBadges, actionBarButtons }
  }

  function createEphemeralWriter(
    packId: PackId,
    docUid: DocumentUid,
    callbacks: {
      setStatus: (nodeId: NodeId, status: NodeStatusOverlay | null) => void
      setProgress: (nodeId: NodeId, fraction: number | null) => void
      setEphemeralComponent: (
        nodeId: NodeId,
        token: ComponentToken<unknown, 'node', false>,
        value: unknown
      ) => boolean
      onAuditedEdit: (
        req: AuditedEditRequest,
        build: (tx: EditBuilder) => void
      ) => void
    }
  ): EphemeralPresentWriter {
    return {
      setBadge(nodeId, badgeKey, badge) {
        const k = entityKey(docUid, nodeId)
        const trayKey = `${packId}\0${badgeKey}`
        if (badge === null) {
          const map = badgeTray.get(k)
          if (map?.delete(trayKey)) {
            if (map.size === 0) badgeTray.delete(k)
            notify()
          }
          return
        }
        let map = badgeTray.get(k)
        if (!map) {
          map = new Map()
          badgeTray.set(k, map)
        }
        map.set(trayKey, {
          id: `${packId}:${badgeKey}`,
          key: badgeKey,
          packId,
          ...badge
        })
        notify()
      },
      setStatus(nodeId, status) {
        callbacks.setStatus(nodeId, status)
      },
      setProgress(nodeId, fraction) {
        callbacks.setProgress(nodeId, fraction)
      },
      setPreview(nodeId, preview) {
        const k = entityKey(docUid, nodeId)
        const normalized = normalizePreviewInput(preview)
        if (normalized === null) {
          const map = previews.get(k)
          if (map?.delete(packId)) {
            if (map.size === 0) previews.delete(k)
            notify()
          }
          return
        }
        let map = previews.get(k)
        if (!map) {
          map = new Map()
          previews.set(k, map)
        }
        map.set(packId, normalized)
        notify()
      },
      setNodeData(nodeId, key, value) {
        const k = entityKey(docUid, nodeId)
        const dataKey = `${packId}\0${key}`
        if (value === null) {
          const map = nodeData.get(k)
          if (map?.delete(dataKey)) {
            if (map.size === 0) nodeData.delete(k)
            notify()
          }
          return
        }
        const frozen = toFrozenSavable(value)
        if (frozen === undefined) {
          reportFailure(
            packId,
            `present.setNodeData:${key}`,
            new TypeError('Ephemeral node data must be savable JSON')
          )
          return
        }
        let map = nodeData.get(k)
        if (!map) {
          map = new Map()
          nodeData.set(k, map)
        }
        map.set(dataKey, { packId, value: frozen })
        notify()
      },
      setComponent(nodeId, token, value) {
        if (Object.is(token.persist, true)) {
          reportFailure(
            packId,
            `present.setComponent:${token.key}`,
            new Error(
              'present.setComponent only accepts persist: false components'
            )
          )
          return false
        }
        return callbacks.setEphemeralComponent(nodeId, token, value)
      },
      requestEdit(targetDocUid, reason, build) {
        callbacks.onAuditedEdit({ packId, docUid: targetDocUid, reason }, build)
      }
    }
  }

  return {
    createPresentService,
    createEphemeralWriter,
    evaluateNode,
    evaluateAppChrome,
    getNodeBadges(docUid, nodeId) {
      const map = badgeTray.get(entityKey(docUid, nodeId))
      return map ? [...map.values()] : []
    },
    getNodePreviews(docUid, nodeId) {
      const map = previews.get(entityKey(docUid, nodeId))
      if (!map) return []
      const out: EphemeralPreviewItem[] = []
      for (const list of map.values()) out.push(...list)
      return out
    },
    getNodeData(docUid, nodeId, key) {
      const map = nodeData.get(entityKey(docUid, nodeId))
      if (!map) return undefined
      for (const [k, entry] of map) {
        if (k.endsWith(`\0${key}`)) return entry.value
      }
      return undefined
    },
    clearPackEphemeral,
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}
