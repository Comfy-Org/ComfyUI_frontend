import { t } from '@/platform/extApiEcs/schema'
import {
  NodeMeta,
  Settings,
  Widgets,
  defineExtension,
  defineSetting
} from '@/platform/extApiEcs/tokens'
import type {
  CompletionItem,
  EcsExtensionDefinition,
  PromptTransformInput,
  TextCommandEdit,
  TextCommandInput
} from '@/platform/extApiEcs/types'

interface TagEntry {
  readonly tag: string
  readonly category: 'danbooru' | 'embedding'
  readonly detail: string
}

const DEFAULT_ATTENTION_DELTA = 0.05
const MIN_WEIGHT = 0.1
const MAX_WEIGHT = 3.0
const WEIGHTED_TOKEN_PATTERN = /^\((.+):(-?\d+(?:\.\d+)?)\)$/
const TEMPLATE_TOKEN_PATTERN =
  /%(date:[^%]+|node:type|node:title|widget:[a-zA-Z0-9_]+)%/g

const AttentionDeltaSetting = defineSetting('customScripts.attentionDelta', {
  name: 'Prompt Attention Weight Delta',
  category: ['Custom Scripts', 'Prompt'],
  description:
    'Increment or decrement step used by Ctrl+ArrowUp and Ctrl+ArrowDown.',
  schema: t.number({ min: 0.01, max: 0.5, step: 0.01 }),
  defaultValue: DEFAULT_ATTENTION_DELTA
})

const TAG_CATALOG: readonly TagEntry[] = [
  { tag: 'masterpiece', category: 'danbooru', detail: 'Danbooru (2.4M)' },
  { tag: 'best_quality', category: 'danbooru', detail: 'Danbooru (2.1M)' },
  {
    tag: 'cinematic_lighting',
    category: 'danbooru',
    detail: 'Danbooru (410k)'
  },
  { tag: 'depth_of_field', category: 'danbooru', detail: 'Danbooru (890k)' },
  {
    tag: 'volumetric_lighting',
    category: 'danbooru',
    detail: 'Danbooru (275k)'
  },
  { tag: 'backlighting', category: 'danbooru', detail: 'Danbooru (615k)' },
  { tag: 'easynegative', category: 'embedding', detail: 'Textual Inversion' },
  { tag: 'bad_hands_5', category: 'embedding', detail: 'Textual Inversion' }
]

let activeAttentionDelta = DEFAULT_ATTENTION_DELTA

function isDelimiterChar(char: string): boolean {
  return char === ',' || char === '\n' || char === '\r'
}

function findSegmentStart(text: string, cursor: number): number {
  let start = cursor
  while (start > 0 && !isDelimiterChar(text[start - 1])) {
    start -= 1
  }
  return start
}

function findSegmentEnd(text: string, cursor: number): number {
  let end = cursor
  while (end < text.length && !isDelimiterChar(text[end])) {
    end += 1
  }
  return end
}

function trimSpaces(
  text: string,
  start: number,
  end: number
): readonly [number, number] | undefined {
  let left = start
  let right = end
  while (left < right && text[left] === ' ') left += 1
  while (right > left && text[right - 1] === ' ') right -= 1
  return left < right ? [left, right] : undefined
}

function resolveSelectionBounds(
  text: string,
  selectionStart: number,
  selectionEnd: number
): readonly [number, number] | undefined {
  if (selectionEnd > selectionStart) {
    return [selectionStart, selectionEnd]
  }
  const start = findSegmentStart(text, selectionStart)
  const end = findSegmentEnd(text, selectionEnd)
  return trimSpaces(text, start, end)
}

function clampWeight(weight: number): number {
  const rounded = Math.round(weight * 100) / 100
  return Math.max(MIN_WEIGHT, Math.min(MAX_WEIGHT, rounded))
}

function formatWeightedToken(token: string, delta: number): string {
  const match = WEIGHTED_TOKEN_PATTERN.exec(token)
  const baseText = match ? match[1] : token
  const baseWeight = match ? Number(match[2]) : 1.0
  const nextWeight = clampWeight(baseWeight + delta)
  if (Math.abs(nextWeight - 1.0) < 0.001) {
    return baseText
  }
  return `(${baseText}:${nextWeight.toFixed(2)})`
}

function adjustPromptWeight(
  input: TextCommandInput,
  direction: 1 | -1
): TextCommandEdit | undefined {
  const bounds = resolveSelectionBounds(
    input.text,
    input.selectionStart,
    input.selectionEnd
  )
  if (!bounds) return undefined
  const [start, end] = bounds
  const selected = input.text.slice(start, end)
  if (selected.trim().length === 0) return undefined

  const replacement = formatWeightedToken(
    selected,
    direction * activeAttentionDelta
  )
  const nextText =
    input.text.slice(0, start) + replacement + input.text.slice(end)
  return {
    text: nextText,
    selectionStart: start,
    selectionEnd: start + replacement.length
  }
}

function findTagCompletions(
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
  const isEmbedding = trigger === 'embedding:'

  return TAG_CATALOG.filter((entry) => {
    const kindMatches = isEmbedding
      ? entry.category === 'embedding'
      : entry.category === 'danbooru'
    return kindMatches && (!needle || entry.tag.toLowerCase().includes(needle))
  }).map((entry) => ({
    label: entry.tag,
    insertText: isEmbedding
      ? `embedding:${entry.tag}`
      : `, ${entry.tag.replace(/_/g, ' ')}, `,
    detail: entry.detail,
    replaceRange: [triggerIndex, cursor] as const
  }))
}

function formatIsoDate(date: Date, pattern: string): string {
  const yyyy = String(date.getUTCFullYear())
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(date.getUTCDate()).padStart(2, '0')
  return pattern.replace(/yyyy/g, yyyy).replace(/MM/g, mm).replace(/dd/g, dd)
}

function resolveWidgetTemplate(
  widgetName: string,
  input: PromptTransformInput
): string | undefined {
  const val = input.world.get(input.nodeId, Widgets)?.[widgetName]
  return val !== undefined ? String(val) : undefined
}

function resolveTemplateToken(
  token: string,
  input: PromptTransformInput,
  now: Date
): string | undefined {
  if (token.startsWith('date:')) {
    return formatIsoDate(now, token.slice('date:'.length))
  }
  if (token.startsWith('widget:')) {
    return resolveWidgetTemplate(token.slice('widget:'.length), input)
  }
  if (token === 'node:type') {
    return input.nodeType
  }
  if (token === 'node:title') {
    return input.world.get(input.nodeId, NodeMeta)?.title ?? input.nodeType
  }
  return undefined
}

function applyTemplateSubstitutions(input: PromptTransformInput): string {
  const text = input.value as string
  const now = new Date()
  return text.replace(TEMPLATE_TOKEN_PATTERN, (full, token: string) => {
    return resolveTemplateToken(token, input, now) ?? full
  })
}

/** Bevy ECS (`@comfyorg/ext-ecs`) simulacrum of ComfyUI-Custom-Scripts (pysssss). */
export const customScriptsEcsExtension: EcsExtensionDefinition =
  defineExtension({
    id: 'ecs-simulacra/custom-scripts',
    version: '0.1.0',
    settings: [AttentionDeltaSetting],
    setup({ resource }) {
      activeAttentionDelta = resource(Settings).get(AttentionDeltaSetting)
    },
    systems: {
      present: [
        {
          id: 'custom-scripts-sync-delta',
          run(ctx) {
            activeAttentionDelta = ctx.setting(AttentionDeltaSetting)
          }
        }
      ]
    },
    keybindings: [
      {
        id: 'custom-scripts-weight-up',
        shortcut: 'Ctrl+ArrowUp',
        scope: 'editor',
        inputTypes: ['STRING'],
        applyText(input) {
          return adjustPromptWeight(input, 1)
        }
      },
      {
        id: 'custom-scripts-weight-down',
        shortcut: 'Ctrl+ArrowDown',
        scope: 'editor',
        inputTypes: ['STRING'],
        applyText(input) {
          return adjustPromptWeight(input, -1)
        }
      }
    ],
    completions: [
      {
        id: 'custom-scripts-danbooru-tags',
        triggers: [', ', 'embedding:'],
        inputTypes: ['STRING'],
        provide(request) {
          return findTagCompletions(
            request.text,
            request.cursor,
            request.trigger
          )
        }
      }
    ],
    promptTransforms: [
      {
        id: 'custom-scripts-template-vars',
        stage: 'template',
        transform(input) {
          if (typeof input.value !== 'string' || !input.value.includes('%')) {
            return input.value
          }
          return applyTemplateSubstitutions(input)
        }
      }
    ]
  })
