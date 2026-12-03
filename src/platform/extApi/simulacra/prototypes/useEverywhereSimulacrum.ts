import type {
  ComponentRef,
  DefinitionsService,
  DocumentReader,
  DocumentUid,
  ExtensionActivate,
  GroupRecord,
  NodeId,
  NodeOverlayService,
  NodeRecord,
  SlotRef,
  Unsubscribe
} from '@/platform/extApi/types'

type UeBroadcastRule = {
  readonly enabled: boolean
  readonly titlePattern: string
  readonly inputPattern: string
  readonly groupRestricted: boolean
  readonly colorRestricted: boolean
}

interface BroadcastLinkCandidate {
  readonly sourceSlot: SlotRef
  readonly targetNodeId: NodeId
  readonly targetSlot: SlotRef
}

interface BroadcastResolution {
  readonly matches: readonly BroadcastLinkCandidate[]
  readonly error: string | undefined
}

const DEFAULT_RULE: UeBroadcastRule = {
  enabled: true,
  titlePattern: '.*',
  inputPattern: '.*',
  groupRestricted: false,
  colorRestricted: false
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readOptionalString(
  record: Readonly<Record<string, unknown>>,
  key: string,
  fallback: string
): string {
  const value = record[key]
  return typeof value === 'string' && value.length > 0 ? value : fallback
}

function readOptionalBoolean(
  record: Readonly<Record<string, unknown>>,
  key: string,
  fallback: boolean
): boolean {
  const value = record[key]
  return typeof value === 'boolean' ? value : fallback
}

function parseBroadcastRule(raw: unknown): UeBroadcastRule | undefined {
  if (!isRecord(raw)) return undefined
  if (typeof raw.enabled !== 'boolean') return undefined
  return {
    enabled: raw.enabled,
    titlePattern: readOptionalString(raw, 'titlePattern', '.*'),
    inputPattern: readOptionalString(raw, 'inputPattern', '.*'),
    groupRestricted: readOptionalBoolean(raw, 'groupRestricted', false),
    colorRestricted: readOptionalBoolean(raw, 'colorRestricted', false)
  }
}

function migrateLegacyUeProperties(
  legacy: Readonly<Record<string, unknown>>
): UeBroadcastRule | undefined {
  const ueProps = legacy.ue_properties
  if (!isRecord(ueProps)) return undefined
  return {
    enabled: true,
    titlePattern: readOptionalString(ueProps, 'title_regex', '.*'),
    inputPattern: readOptionalString(ueProps, 'input_regex', '.*'),
    groupRestricted: readOptionalBoolean(ueProps, 'group_restricted', false),
    colorRestricted: readOptionalBoolean(ueProps, 'color_restricted', false)
  }
}

function compileSafeRegex(pattern: string): RegExp | undefined {
  try {
    return new RegExp(pattern, 'i')
  } catch {
    return undefined
  }
}

function sharesGroup(
  groups: readonly GroupRecord[],
  sourceId: NodeId,
  targetId: NodeId
): boolean {
  return groups.some(
    (group) =>
      group.nodeIds.includes(sourceId) && group.nodeIds.includes(targetId)
  )
}

function matchesNodeScope(
  source: NodeRecord,
  target: NodeRecord,
  rule: UeBroadcastRule,
  groups: readonly GroupRecord[],
  titleRegex: RegExp
): boolean {
  if (target.id === source.id || target.mode !== 'always') return false
  if (!titleRegex.test(target.title)) return false
  if (rule.groupRestricted && !sharesGroup(groups, source.id, target.id)) {
    return false
  }
  if (
    rule.colorRestricted &&
    (source.color === undefined || target.color !== source.color)
  ) {
    return false
  }
  return true
}

function collectNodeSlotMatches(
  source: NodeRecord,
  target: NodeRecord,
  inputRegex: RegExp,
  defs: DefinitionsService
): BroadcastLinkCandidate[] {
  const found: BroadcastLinkCandidate[] = []
  for (const input of target.inputs) {
    if (input.isConnected || !inputRegex.test(input.name)) continue
    const matchingOutput = source.outputs.find((out) =>
      defs.isTypeCompatible(out.type, input.type)
    )
    if (!matchingOutput) continue
    found.push({
      sourceSlot: {
        slot: matchingOutput.name,
        occurrence: matchingOutput.occurrence
      },
      targetNodeId: target.id,
      targetSlot: { slot: input.name, occurrence: input.occurrence }
    })
  }
  return found
}

function resolveBroadcastTargets(
  doc: DocumentReader,
  source: NodeRecord,
  rule: UeBroadcastRule,
  defs: DefinitionsService
): BroadcastResolution {
  const titleRegex = compileSafeRegex(rule.titlePattern)
  if (!titleRegex) {
    return { matches: [], error: 'Invalid title regex' }
  }
  const inputRegex = compileSafeRegex(rule.inputPattern)
  if (!inputRegex) {
    return { matches: [], error: 'Invalid input regex' }
  }

  const groups = doc.getGroups(source.graphId)
  const nodes = doc.queryNodes({ scope: source.graphId })
  const matches: BroadcastLinkCandidate[] = []

  for (const target of nodes) {
    if (!matchesNodeScope(source, target, rule, groups, titleRegex)) continue
    matches.push(...collectNodeSlotMatches(source, target, inputRegex, defs))
  }
  return { matches, error: undefined }
}

function updateBroadcasterOverlay(
  doc: DocumentReader,
  node: NodeRecord,
  ruleRef: ComponentRef<UeBroadcastRule>,
  defs: DefinitionsService,
  overlays: NodeOverlayService
): void {
  const rule = doc.getComponent(ruleRef, node.id)
  if (!rule || !rule.enabled) {
    overlays.setStatus(doc.info.uid, node.id, null)
    return
  }
  const resolution = resolveBroadcastTargets(doc, node, rule, defs)
  if (resolution.error) {
    overlays.setStatus(doc.info.uid, node.id, {
      level: 'warning',
      text: `UE: ${resolution.error}`
    })
    return
  }
  const scopeTag = rule.groupRestricted ? ' (group)' : ''
  overlays.setStatus(doc.info.uid, node.id, {
    level: 'info',
    text: `UE: ${resolution.matches.length} target(s)${scopeTag}`
  })
}

function refreshDocumentOverlays(
  doc: DocumentReader,
  ruleRef: ComponentRef<UeBroadcastRule>,
  defs: DefinitionsService,
  overlays: NodeOverlayService
): void {
  for (const node of doc.queryNodes({ scope: 'all' })) {
    updateBroadcasterOverlay(doc, node, ruleRef, defs, overlays)
  }
}

/**
 * Declarative, non-egregious simulacrum of cg-use-everywhere built strictly on
 * `@comfyorg/ext`. Persists validated routing rules and materializes real
 * serialized links via `doc.edit()` instead of mutating `graphToPrompt`.
 */
export const activateUseEverywhereSimulacrum: ExtensionActivate = (ctx) => {
  const broadcastRule = ctx.components.define<UeBroadcastRule>({
    key: 'ue.broadcastRule',
    target: 'node',
    parse: parseBroadcastRule,
    migrateLegacy: migrateLegacyUeProperties,
    persist: true
  })

  const commitUnsubs = new Map<DocumentUid, Unsubscribe>()

  const watchDocument = (doc: DocumentReader) => {
    if (commitUnsubs.has(doc.info.uid)) return
    refreshDocumentOverlays(doc, broadcastRule, ctx.defs, ctx.nodes)
    const unsub = doc.onCommit(() => {
      refreshDocumentOverlays(doc, broadcastRule, ctx.defs, ctx.nodes)
    })
    commitUnsubs.set(doc.info.uid, unsub)
  }

  const activeDoc = ctx.documents.active()
  if (activeDoc) watchDocument(activeDoc)

  ctx.documents.onLifecycle((event) => {
    if (event.phase === 'open' || event.phase === 'activate') {
      const doc = ctx.documents.get(event.doc.uid)
      if (doc) watchDocument(doc)
    }
    if (event.phase === 'close') {
      commitUnsubs.get(event.doc.uid)?.()
      commitUnsubs.delete(event.doc.uid)
    }
  })

  ctx.signal.addEventListener(
    'abort',
    () => {
      for (const unsub of commitUnsubs.values()) unsub()
      commitUnsubs.clear()
    },
    { once: true }
  )

  ctx.menus.addAction({
    id: 'ue-materialize-links',
    target: 'node',
    group: 'Use Everywhere',
    order: 10,
    label: 'Materialize Broadcast Links',
    when: (menuCtx) => {
      if (!menuCtx.nodeId) return false
      const node = menuCtx.doc.getNode(menuCtx.nodeId)
      return node !== undefined && node.outputs.length > 0
    },
    run(menuCtx) {
      if (!menuCtx.nodeId) return
      const sourceId = menuCtx.nodeId
      const source = menuCtx.doc.getNode(sourceId)
      if (!source) return

      const rule =
        menuCtx.doc.getComponent(broadcastRule, sourceId) ?? DEFAULT_RULE
      const resolution = resolveBroadcastTargets(
        menuCtx.doc,
        source,
        rule,
        ctx.defs
      )

      if (resolution.error) {
        ctx.ui.notify({
          severity: 'warn',
          summary: 'Broadcast rule invalid',
          detail: resolution.error
        })
        return
      }
      if (resolution.matches.length === 0) {
        ctx.ui.notify({
          severity: 'info',
          summary: 'No unconnected matching targets found'
        })
        return
      }

      const result = menuCtx.doc.edit((tx) => {
        tx.node(sourceId).set(broadcastRule, rule)
        for (const match of resolution.matches) {
          tx.connect(
            { nodeId: sourceId, slot: match.sourceSlot },
            { nodeId: match.targetNodeId, slot: match.targetSlot }
          )
        }
      })

      ctx.ui.notify({
        severity: result.ok ? 'success' : 'warn',
        summary: result.ok
          ? `Materialized ${resolution.matches.length} broadcast link(s)`
          : 'Failed to materialize broadcast links',
        detail: result.ok ? undefined : result.message
      })
    }
  })

  ctx.menus.addAction({
    id: 'ue-edit-title-regex',
    target: 'node',
    group: 'Use Everywhere',
    order: 20,
    label: 'Set Broadcast Title Regex...',
    when: (menuCtx) => menuCtx.nodeId !== undefined,
    async run(menuCtx) {
      if (!menuCtx.nodeId) return
      const nodeId = menuCtx.nodeId
      const current =
        menuCtx.doc.getComponent(broadcastRule, nodeId) ?? DEFAULT_RULE
      const entered = await ctx.ui.prompt({
        label: 'Target node title regex (Use Everywhere)',
        value: current.titlePattern,
        placeholder: 'e.g. KSampler|Decode'
      })
      if (entered === undefined) return
      const nextRule: UeBroadcastRule = {
        ...current,
        enabled: true,
        titlePattern: entered.trim() || '.*'
      }
      menuCtx.doc.edit((tx) => {
        tx.node(nodeId).set(broadcastRule, nextRule)
      })
    }
  })

  ctx.menus.addAction({
    id: 'ue-toggle-group-restriction',
    target: 'node',
    group: 'Use Everywhere',
    order: 30,
    label(menuCtx) {
      const rule = menuCtx.nodeId
        ? menuCtx.doc.getComponent(broadcastRule, menuCtx.nodeId)
        : undefined
      return rule?.groupRestricted
        ? 'Allow Cross-Group Broadcast'
        : 'Restrict Broadcast to Same Group'
    },
    when: (menuCtx) => menuCtx.nodeId !== undefined,
    run(menuCtx) {
      if (!menuCtx.nodeId) return
      const nodeId = menuCtx.nodeId
      const current =
        menuCtx.doc.getComponent(broadcastRule, nodeId) ?? DEFAULT_RULE
      menuCtx.doc.edit((tx) => {
        tx.node(nodeId).set(broadcastRule, {
          ...current,
          enabled: true,
          groupRestricted: !current.groupRestricted
        })
      })
    }
  })
}
