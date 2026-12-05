import {
  NodeMeta,
  Slots,
  Widgets,
  defineExtension,
  observe
} from '@/platform/extApiEcs/tokens'
import type {
  CompletionItem,
  ConnectionValidationRequest,
  ConnectionValidationResult,
  EcsExtensionDefinition,
  NodeId,
  PresentCtx
} from '@/platform/extApiEcs/types'

interface WildcardEntry {
  readonly name: string
  readonly choices: readonly string[]
}

const SEGS_COLOR = '#f97316'

const DETAILER_NODE_TYPES = [
  'FaceDetailer',
  'DetailerForEach',
  'SAMDetectorCombined',
  'MaskDetailerPipe'
] as const

const SEED_CONTROLLED_NODE_TYPES = [
  'ImpactWildcardProcessor',
  'ImpactWildcardEncode',
  'FaceDetailer',
  'DetailerForEach'
] as const

const WILDCARD_CATALOG: readonly WildcardEntry[] = [
  { name: 'hair_color', choices: ['silver', 'auburn', 'midnight blue'] },
  { name: 'lighting_mood', choices: ['golden hour', 'neon rim', 'overcast'] },
  { name: 'camera_lens', choices: ['35mm', '85mm f/1.4', 'macro'] },
  { name: 'outfit_style', choices: ['techwear', 'trench coat', 'linen suit'] },
  { name: 'art_medium', choices: ['oil impasto', 'gouache', '35mm film'] }
]

const WILDCARD_TOKEN_PATTERN = /__([a-z0-9_-]+)__/gi

function findWildcardCompletions(
  text: string,
  cursor: number,
  trigger: string
): readonly CompletionItem[] {
  const before = text.slice(0, cursor)
  const triggerIndex = before.lastIndexOf(trigger)
  if (triggerIndex < 0) return []
  const needle = before
    .slice(triggerIndex + trigger.length)
    .trim()
    .toLowerCase()
  if (needle.includes('__')) return []

  return WILDCARD_CATALOG.filter(
    (entry) => !needle || entry.name.toLowerCase().includes(needle)
  ).map((entry) => ({
    label: `__${entry.name}__`,
    insertText: `__${entry.name}__`,
    detail: `${entry.choices.length} choices · ${entry.choices.join(', ')}`,
    replaceRange: [triggerIndex, cursor] as const
  }))
}

function pickWildcardChoice(
  entry: WildcardEntry,
  seed: number | undefined
): string {
  const idx =
    seed !== undefined && Number.isFinite(seed)
      ? Math.abs(Math.trunc(seed)) % entry.choices.length
      : 0
  return entry.choices[idx] ?? entry.choices[0]
}

function expandWildcardTokens(text: string, seed: number | undefined): string {
  return text.replace(WILDCARD_TOKEN_PATTERN, (full, name: string) => {
    const match = WILDCARD_CATALOG.find(
      (entry) => entry.name.toLowerCase() === name.toLowerCase()
    )
    return match ? pickWildcardChoice(match, seed) : full
  })
}

function validateSegsConnection(
  request: ConnectionValidationRequest
): ConnectionValidationResult {
  const originType = request.origin.slotType.toUpperCase()
  const targetType = request.target.slotType.toUpperCase()
  const involvesSegs = originType === 'SEGS' || targetType === 'SEGS'
  if (!involvesSegs) return true

  if (originType === targetType || originType === '*' || targetType === '*') {
    return true
  }
  return {
    allow: false,
    reason: `SEGS slots require SEGS or wildcard (*) connections, got ${originType} -> ${targetType}`
  }
}

function readSegsCount(
  output: Readonly<Record<string, unknown>>
): number | undefined {
  if (
    typeof output.segs_count === 'number' &&
    Number.isFinite(output.segs_count)
  ) {
    return Math.max(0, Math.round(output.segs_count))
  }
  if (Array.isArray(output.segs)) {
    return output.segs.length
  }
  return undefined
}

function decorateSegsSlots(ctx: PresentCtx, nodeId: NodeId): void {
  const slots = ctx.get(nodeId, Slots)
  if (!slots) return
  for (const input of slots.inputs) {
    if (input.type.toUpperCase() === 'SEGS') {
      ctx.setSlotDecoration(nodeId, {
        direction: 'input',
        name: input.name,
        color: SEGS_COLOR
      })
    }
  }
  for (const output of slots.outputs) {
    if (output.type.toUpperCase() === 'SEGS') {
      ctx.setSlotDecoration(nodeId, {
        direction: 'output',
        name: output.name,
        color: SEGS_COLOR
      })
    }
  }
}

function presentSeedControl(ctx: PresentCtx, nodeId: NodeId): void {
  const widgets = ctx.get(nodeId, Widgets)
  if (!widgets || !('seed' in widgets)) return

  const isFixedMode =
    widgets.mode === 'fixed' ||
    widgets.control_after_generate === 'fixed' ||
    widgets.populate === false

  ctx.setWidgetUI(
    nodeId,
    'seed',
    isFixedMode
      ? { state: 'disabled', reason: 'Seed is locked in fixed mode' }
      : { state: 'visible' }
  )
  ctx.setBadge(
    nodeId,
    'impact-seed-mode',
    isFixedMode ? { text: 'Fixed Seed', tone: 'neutral', slot: 'header' } : null
  )
}

function presentImpactNodes(ctx: PresentCtx): void {
  for (const nodeId of ctx.query({ type: SEED_CONTROLLED_NODE_TYPES })) {
    presentSeedControl(ctx, nodeId)
  }
  for (const nodeId of ctx.query()) {
    decorateSegsSlots(ctx, nodeId)
  }
}

/** Bevy ECS (`@comfyorg/ext-ecs`) simulacrum of ComfyUI-Impact-Pack. */
export const impactPackEcsExtension: EcsExtensionDefinition = defineExtension({
  id: 'ecs-simulacra/impact-pack',
  version: '0.1.0',
  systems: {
    present: [{ id: 'impact-pack-present', run: presentImpactNodes }]
  },
  observers: [
    observe('execution:nodeExecuted', (payload, ctx) => {
      const count = readSegsCount(payload.output)
      if (count === undefined) return
      ctx.setBadge(payload.nodeId, 'impact-segs', {
        text: `${count} SEGS`,
        tone: count > 0 ? 'ok' : 'warn',
        slot: 'header',
        tooltip: count === 1 ? '1 SEGS detected' : `${count} SEGS detected`
      })
    })
  ],
  doubleClickHandlers: [
    {
      id: 'impact-detailer-mask-trigger',
      nodeTypes: DETAILER_NODE_TYPES,
      onDoubleClick({ world, cmd, nodeId, nodeType }) {
        const title = world.get(nodeId, NodeMeta)?.title ?? nodeType
        cmd.openDialog({
          id: `impact-mask-editor-${nodeId}`,
          title: `Impact Detailer / Mask: ${title}`,
          message: `Inspect or refine mask regions for ${nodeType} (${nodeId}).`,
          confirmLabel: 'Apply Mask',
          cancelLabel: 'Close'
        })
        cmd.notify({
          severity: 'info',
          summary: 'Impact Detailer',
          detail: `Opened detailer/mask trigger for ${title}.`
        })
        return true
      }
    }
  ],
  connectionValidators: [
    {
      id: 'impact-segs-type-guard',
      validate: validateSegsConnection
    }
  ],
  completions: [
    {
      id: 'impact-wildcards',
      triggers: ['__'],
      inputTypes: ['STRING'],
      provide(request) {
        return findWildcardCompletions(
          request.text,
          request.cursor,
          request.trigger
        )
      }
    }
  ],
  promptTransforms: [
    {
      id: 'impact-wildcard-expand',
      stage: 'expand',
      transform(input) {
        if (typeof input.value !== 'string' || !input.value.includes('__')) {
          return input.value
        }
        const rawSeed = input.world.get(input.nodeId, Widgets)?.seed
        const seed = typeof rawSeed === 'number' ? rawSeed : undefined
        return expandWildcardTokens(input.value, seed)
      }
    }
  ]
})
