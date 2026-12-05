import { abortPrompt } from '@/platform/extApiEcs/promptPipeline'
import { t } from '@/platform/extApiEcs/schema'
import {
  Groups,
  NodeMeta,
  NodeMode,
  Slots,
  WORKSPACE,
  Widgets,
  defineComponent,
  defineExtension
} from '@/platform/extApiEcs/tokens'
import type {
  ConnectionValidationRequest,
  ConnectionValidationResult,
  EcsExtensionDefinition,
  GroupsValue,
  JsonValue,
  NodeId,
  NodeMetaValue,
  PresentCtx,
  SlotSpec,
  WorldReader
} from '@/platform/extApiEcs/types'

interface UeBroadcastRule {
  readonly enabled: boolean
  readonly titlePattern: string
  readonly inputPattern: string
  readonly groupRestricted: boolean
  readonly colorRestricted: boolean
}

interface BroadcastMatch {
  readonly sourceId: NodeId
  readonly sourceSlotName: string
  readonly sourceSlotIndex: number
  readonly slotType: string
  readonly targetNodeId: NodeId
  readonly targetSlotName: string
}

interface BroadcastResolution {
  readonly matches: readonly BroadcastMatch[]
  readonly error?: string
}

const UE_BROADCAST_COLOR = '#38bdf8'
const UE_VIRTUAL_REF_PREFIX = 'ue://'

const DEFAULT_RULE: UeBroadcastRule = {
  enabled: true,
  titlePattern: '.*',
  inputPattern: '.*',
  groupRestricted: false,
  colorRestricted: false
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readOptionalString(
  record: Readonly<Record<string, unknown>>,
  key: string,
  fallback: string
): string {
  const val = record[key]
  return typeof val === 'string' && val.length > 0 ? val : fallback
}

function readOptionalBoolean(
  record: Readonly<Record<string, unknown>>,
  key: string,
  fallback: boolean
): boolean {
  const val = record[key]
  return typeof val === 'boolean' ? val : fallback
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

const UE_BROADCAST_RULE = defineComponent<UeBroadcastRule>('ue:broadcastRule', {
  target: 'node',
  persist: true,
  schema: t.object({
    enabled: t.boolean(),
    titlePattern: t.string(),
    inputPattern: t.string(),
    groupRestricted: t.boolean(),
    colorRestricted: t.boolean()
  }),
  migrateLegacy: migrateLegacyUeProperties
})

function compileSafeRegex(pattern: string): RegExp | undefined {
  try {
    return new RegExp(pattern, 'i')
  } catch {
    return undefined
  }
}

function isSlotTypeCompatible(originType: string, targetType: string): boolean {
  if (originType === '*' || targetType === '*') return true
  return originType.toUpperCase() === targetType.toUpperCase()
}

function sharesWorkspaceGroup(
  groups: GroupsValue | undefined,
  sourceId: NodeId,
  targetId: NodeId
): boolean {
  if (!groups) return false
  return groups.groups.some(
    (group) =>
      group.nodeIds.includes(sourceId) && group.nodeIds.includes(targetId)
  )
}

function matchesTargetScope(
  sourceMeta: NodeMetaValue,
  targetMeta: NodeMetaValue,
  targetMode: string,
  rule: UeBroadcastRule,
  groups: GroupsValue | undefined,
  titleRegex: RegExp
): boolean {
  if (targetMeta.id === sourceMeta.id || targetMode !== 'always') return false
  if (!titleRegex.test(targetMeta.title)) return false
  if (
    rule.groupRestricted &&
    !sharesWorkspaceGroup(groups, sourceMeta.id, targetMeta.id)
  ) {
    return false
  }
  if (
    rule.colorRestricted &&
    (sourceMeta.color === undefined || targetMeta.color !== sourceMeta.color)
  ) {
    return false
  }
  return true
}

function collectSlotMatches(
  sourceId: NodeId,
  sourceOutputs: readonly SlotSpec[],
  targetId: NodeId,
  targetInputs: readonly SlotSpec[],
  inputRegex: RegExp
): BroadcastMatch[] {
  const found: BroadcastMatch[] = []
  for (const input of targetInputs) {
    if (input.isConnected || !inputRegex.test(input.name)) continue
    const outputIndex = sourceOutputs.findIndex((out) =>
      isSlotTypeCompatible(out.type, input.type)
    )
    if (outputIndex < 0) continue
    const outSlot = sourceOutputs[outputIndex]
    found.push({
      sourceId,
      sourceSlotName: outSlot.name,
      sourceSlotIndex: outputIndex,
      slotType: outSlot.type,
      targetNodeId: targetId,
      targetSlotName: input.name
    })
  }
  return found
}

function collectMatchesForTarget(
  world: WorldReader,
  sourceMeta: NodeMetaValue,
  sourceOutputs: readonly SlotSpec[],
  targetId: NodeId,
  rule: UeBroadcastRule,
  groups: GroupsValue | undefined,
  titleRegex: RegExp,
  inputRegex: RegExp
): BroadcastMatch[] {
  const targetMeta = world.get(targetId, NodeMeta)
  const targetSlots = world.get(targetId, Slots)
  if (!targetMeta || !targetSlots) return []
  const targetMode = world.get(targetId, NodeMode) ?? 'always'
  if (
    !matchesTargetScope(
      sourceMeta,
      targetMeta,
      targetMode,
      rule,
      groups,
      titleRegex
    )
  ) {
    return []
  }
  return collectSlotMatches(
    sourceMeta.id,
    sourceOutputs,
    targetId,
    targetSlots.inputs,
    inputRegex
  )
}

function resolveBroadcastsForNode(
  world: WorldReader,
  sourceId: NodeId,
  rule: UeBroadcastRule
): BroadcastResolution {
  const titleRegex = compileSafeRegex(rule.titlePattern)
  if (!titleRegex) return { matches: [], error: 'Invalid title regex' }
  const inputRegex = compileSafeRegex(rule.inputPattern)
  if (!inputRegex) return { matches: [], error: 'Invalid input regex' }

  const sourceMeta = world.get(sourceId, NodeMeta)
  const sourceSlots = world.get(sourceId, Slots)
  if (!sourceMeta || !sourceSlots || sourceSlots.outputs.length === 0) {
    return { matches: [] }
  }

  const groups = world.get(WORKSPACE, Groups)
  const matches: BroadcastMatch[] = []
  for (const targetId of world.query()) {
    matches.push(
      ...collectMatchesForTarget(
        world,
        sourceMeta,
        sourceSlots.outputs,
        targetId,
        rule,
        groups,
        titleRegex,
        inputRegex
      )
    )
  }
  return { matches }
}

function decorateBroadcastMatches(
  ctx: PresentCtx,
  sourceId: NodeId,
  sourceTitle: string,
  matches: readonly BroadcastMatch[]
): void {
  const decoratedOutputs = new Set<string>()
  for (const match of matches) {
    if (!decoratedOutputs.has(match.sourceSlotName)) {
      decoratedOutputs.add(match.sourceSlotName)
      ctx.setSlotDecoration(sourceId, {
        direction: 'output',
        name: match.sourceSlotName,
        color: UE_BROADCAST_COLOR,
        badge: 'UE',
        tooltip: `Broadcasting ${match.slotType} to ${matches.length} input(s)`,
        dashed: true
      })
    }
    ctx.setSlotDecoration(match.targetNodeId, {
      direction: 'input',
      name: match.targetSlotName,
      color: UE_BROADCAST_COLOR,
      badge: 'UE',
      tooltip: `Virtual broadcast from ${sourceTitle}.${match.sourceSlotName}`,
      dashed: true
    })
  }
}

function presentBroadcaster(ctx: PresentCtx, sourceId: NodeId): void {
  const rule = ctx.get(sourceId, UE_BROADCAST_RULE)
  if (!rule?.enabled) return

  const resolution = resolveBroadcastsForNode(ctx, sourceId, rule)
  if (resolution.error) {
    ctx.setBadge(sourceId, 'ue-broadcaster', {
      text: `UE: ${resolution.error}`,
      tone: 'warn',
      slot: 'header'
    })
    return
  }

  const sourceTitle = ctx.get(sourceId, NodeMeta)?.title ?? sourceId
  decorateBroadcastMatches(ctx, sourceId, sourceTitle, resolution.matches)

  const scopeSuffix = rule.groupRestricted ? ' (group)' : ''
  ctx.setBadge(sourceId, 'ue-broadcaster', {
    text: `UE · ${resolution.matches.length}${scopeSuffix}`,
    tone: 'info',
    slot: 'header',
    tooltip: `Pattern: ${rule.titlePattern} -> ${resolution.matches.length} target(s)`
  })
}

function validateUeConnection(
  request: ConnectionValidationRequest
): ConnectionValidationResult {
  if (request.origin.nodeId === request.target.nodeId) {
    return { allow: false, reason: 'Self-connection is not allowed' }
  }
  if (!isSlotTypeCompatible(request.origin.slotType, request.target.slotType)) {
    return {
      allow: false,
      reason: `Incompatible slot types: ${request.origin.slotType} -> ${request.target.slotType}`
    }
  }
  const rule = request.world.get(request.origin.nodeId, UE_BROADCAST_RULE)
  if (!rule?.enabled || !rule.groupRestricted) return true

  const groups = request.world.get(WORKSPACE, Groups)
  if (
    !sharesWorkspaceGroup(groups, request.origin.nodeId, request.target.nodeId)
  ) {
    return {
      allow: false,
      reason: 'Use Everywhere broadcaster is restricted to its group'
    }
  }
  return true
}

function findVirtualBroadcastMatch(
  world: WorldReader,
  targetNodeId: NodeId,
  widgetName: string,
  explicitType?: string
): BroadcastMatch | undefined {
  for (const sourceId of world.query({ with: [UE_BROADCAST_RULE] })) {
    const rule = world.get(sourceId, UE_BROADCAST_RULE)
    if (!rule?.enabled) continue
    const { matches } = resolveBroadcastsForNode(world, sourceId, rule)
    const hit = matches.find(
      (m) =>
        m.targetNodeId === targetNodeId &&
        m.targetSlotName === widgetName &&
        (!explicitType || isSlotTypeCompatible(m.slotType, explicitType))
    )
    if (hit) return hit
  }
  return undefined
}

function findBroadcasterByExplicitType(
  world: WorldReader,
  targetNodeId: NodeId,
  slotType: string
): BroadcastMatch | undefined {
  for (const sourceId of world.query({ with: [UE_BROADCAST_RULE] })) {
    if (sourceId === targetNodeId) continue
    const rule = world.get(sourceId, UE_BROADCAST_RULE)
    if (!rule?.enabled) continue
    const slots = world.get(sourceId, Slots)
    const idx = slots?.outputs.findIndex((o) =>
      isSlotTypeCompatible(o.type, slotType)
    )
    if (idx === undefined || idx < 0 || !slots) continue
    const out = slots.outputs[idx]
    return {
      sourceId,
      sourceSlotName: out.name,
      sourceSlotIndex: idx,
      slotType: out.type,
      targetNodeId,
      targetSlotName: slotType
    }
  }
  return undefined
}

function resolveBroadcastPayload(
  world: WorldReader,
  match: BroadcastMatch
): JsonValue {
  const sourceWidgets = world.get(match.sourceId, Widgets)
  const directValue = sourceWidgets?.[match.sourceSlotName]
  if (directValue !== undefined) return directValue
  return [match.sourceId, match.sourceSlotIndex]
}

/** Simulacrum of cg-use-everywhere translated to Proposal D (`@comfyorg/ext-ecs`). */
export const useEverywhereEcsExtension: EcsExtensionDefinition =
  defineExtension({
    id: 'ecs-simulacra/use-everywhere',
    version: '1.0.0',
    components: [UE_BROADCAST_RULE],
    systems: {
      present: [
        {
          id: 'use-everywhere-slot-decorations',
          run(ctx) {
            for (const nodeId of ctx.query({ with: [UE_BROADCAST_RULE] })) {
              presentBroadcaster(ctx, nodeId)
            }
          }
        }
      ]
    },
    connectionValidators: [
      {
        id: 'ue-broadcast-connection-guard',
        validate: validateUeConnection
      }
    ],
    promptTransforms: [
      {
        id: 'ue-resolve-virtual-broadcasts',
        stage: 'expand',
        transform(input) {
          if (
            typeof input.value === 'string' &&
            input.value.startsWith(UE_VIRTUAL_REF_PREFIX)
          ) {
            const requestedType = input.value
              .slice(UE_VIRTUAL_REF_PREFIX.length)
              .trim()
            const match =
              findVirtualBroadcastMatch(
                input.world,
                input.nodeId,
                input.widgetName,
                requestedType
              ) ??
              findBroadcasterByExplicitType(
                input.world,
                input.nodeId,
                requestedType
              )
            if (!match) {
              return abortPrompt(
                `Unresolved Use Everywhere broadcast for "${requestedType}"`
              )
            }
            return resolveBroadcastPayload(input.world, match)
          }

          if (input.value !== undefined) return input.value
          const match = findVirtualBroadcastMatch(
            input.world,
            input.nodeId,
            input.widgetName
          )
          return match ? resolveBroadcastPayload(input.world, match) : undefined
        }
      }
    ],
    menus: [
      {
        target: 'node',
        items: [
          {
            id: 'ue-materialize-links',
            label: 'Materialize Broadcast Links',
            group: 'Use Everywhere',
            order: 10,
            when(menuCtx) {
              if (!menuCtx.nodeId) return false
              const slots = menuCtx.world.get(menuCtx.nodeId, Slots)
              return (slots?.outputs.length ?? 0) > 0
            },
            run(menuCtx) {
              if (!menuCtx.nodeId) return
              const sourceId = menuCtx.nodeId
              const rule =
                menuCtx.world.get(sourceId, UE_BROADCAST_RULE) ?? DEFAULT_RULE
              const resolution = resolveBroadcastsForNode(
                menuCtx.world,
                sourceId,
                rule
              )
              if (resolution.error) {
                menuCtx.cmd.notify({
                  severity: 'warn',
                  summary: 'Broadcast rule invalid',
                  detail: resolution.error
                })
                return
              }
              if (resolution.matches.length === 0) {
                menuCtx.cmd.notify({
                  severity: 'info',
                  summary: 'No unconnected matching targets found'
                })
                return
              }
              menuCtx.cmd.setComponent(sourceId, UE_BROADCAST_RULE, rule)
              for (const match of resolution.matches) {
                menuCtx.cmd.connect(
                  { nodeId: sourceId, slot: match.sourceSlotName },
                  { nodeId: match.targetNodeId, slot: match.targetSlotName }
                )
              }
              menuCtx.cmd.notify({
                severity: 'success',
                summary: `Materialized ${resolution.matches.length} broadcast link(s)`
              })
            }
          },
          {
            id: 'ue-toggle-group-restriction',
            label(menuCtx) {
              const rule = menuCtx.nodeId
                ? menuCtx.world.get(menuCtx.nodeId, UE_BROADCAST_RULE)
                : undefined
              return rule?.groupRestricted
                ? 'Allow Cross-Group Broadcast'
                : 'Restrict Broadcast to Same Group'
            },
            group: 'Use Everywhere',
            order: 20,
            when: (menuCtx) => menuCtx.nodeId !== undefined,
            run(menuCtx) {
              if (!menuCtx.nodeId) return
              const current =
                menuCtx.world.get(menuCtx.nodeId, UE_BROADCAST_RULE) ??
                DEFAULT_RULE
              menuCtx.cmd.setComponent(menuCtx.nodeId, UE_BROADCAST_RULE, {
                ...current,
                enabled: true,
                groupRestricted: !current.groupRestricted
              })
            }
          }
        ]
      }
    ]
  })
