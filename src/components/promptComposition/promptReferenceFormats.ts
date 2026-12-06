import { localReferencePattern } from './promptComposition'

export type PromptTokenKind =
  | 'variable'
  | 'image'
  | 'video'
  | 'audio'
  | 'subject'
  | 'object'
  | 'control'

type ReferencePattern = {
  prefix: string
  suffix: string
  kind: Exclude<PromptTokenKind, 'variable' | 'control'>
  base: 0 | 1
  max?: number
}

type ReferenceFormat = {
  id: string
  label: string
  references: readonly ReferencePattern[]
  ignoreCase?: boolean
  dialogue?: boolean
}

export type PromptToken = {
  from: number
  to: number
  text: string
  kind: PromptTokenKind
  issue?: 'outOfRange' | 'unclosed' | 'missingVariable'
  variableId?: string
  index?: number
  max?: number
}

export const promptReferenceFormats: readonly ReferenceFormat[] = [
  {
    id: 'qwen-edit-plus',
    label: 'Qwen Image Edit Plus',
    references: [
      { prefix: 'Picture ', suffix: '', kind: 'image', base: 1, max: 3 }
    ]
  },
  {
    id: 'qwen-image-2.1',
    label: 'Qwen Image 2.1',
    references: [
      { prefix: '<image', suffix: '>', kind: 'image', base: 1, max: 16 }
    ]
  },
  {
    id: 'flux-2',
    label: 'FLUX.2 / Klein',
    ignoreCase: true,
    references: [{ prefix: 'image ', suffix: '', kind: 'image', base: 1 }]
  },
  {
    id: 'flux-3',
    label: 'FLUX 3 layout',
    references: [
      { prefix: '<ref_image_', suffix: '>', kind: 'image', base: 0 },
      { prefix: '<obj_', suffix: '>', kind: 'object', base: 1 }
    ]
  },
  {
    id: 'minimax-h3',
    label: 'MiniMax H3',
    dialogue: true,
    references: [
      { prefix: '<Picture ', suffix: '>', kind: 'image', base: 1 },
      { prefix: '<Video ', suffix: '>', kind: 'video', base: 1, max: 3 },
      { prefix: '<Audio ', suffix: '>', kind: 'audio', base: 1, max: 6 },
      { prefix: '<Subject ', suffix: '>', kind: 'subject', base: 1 }
    ]
  },
  {
    id: 'partner-at',
    label: 'API nodes (@Image1)',
    ignoreCase: true,
    references: [
      { prefix: '@Image', suffix: '', kind: 'image', base: 1 },
      { prefix: '@Video', suffix: '', kind: 'video', base: 1 },
      { prefix: '@Audio', suffix: '', kind: 'audio', base: 1 }
    ]
  },
  {
    id: 'kling-omni',
    label: 'Kling Omni (@image1)',
    references: [{ prefix: '@image', suffix: '', kind: 'image', base: 1 }]
  }
]

const dialogueControls = ['<scenetrans>', '<cutoff>', '<|cutoff|>']

export function referenceFormat(id: string | undefined) {
  return promptReferenceFormats.find((format) => format.id === id)
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function referenceRegExp(reference: ReferencePattern, ignoreCase: boolean) {
  const before = /^\w/.test(reference.prefix) ? '(?<![\\w@])' : '(?<!\\w)'
  const after = reference.suffix ? '' : '(?!\\w)'
  return new RegExp(
    `${before}${escapeRegExp(reference.prefix)}(\\d+)${escapeRegExp(reference.suffix)}${after}`,
    ignoreCase ? 'gi' : 'g'
  )
}

function isOutOfRange(reference: ReferencePattern, index: number) {
  return (
    index < reference.base ||
    (reference.max !== undefined && index >= reference.base + reference.max)
  )
}

function formatTokens(text: string, format: ReferenceFormat): PromptToken[] {
  return format.references.flatMap((reference) =>
    [...text.matchAll(referenceRegExp(reference, !!format.ignoreCase))].map(
      (match) => {
        const index = Number(match[1])
        return {
          from: match.index,
          to: match.index + match[0].length,
          text: match[0],
          kind: reference.kind,
          index,
          max: reference.max,
          ...(isOutOfRange(reference, index) && {
            issue: 'outOfRange' as const
          })
        }
      }
    )
  )
}

function dialogueTokens(text: string): PromptToken[] {
  const tokens: PromptToken[] = []
  const tags = /<\/?d>|<scenetrans>|<\|?cutoff\|?>/g
  let open: PromptToken | undefined
  for (const match of text.matchAll(tags)) {
    const token: PromptToken = {
      from: match.index,
      to: match.index + match[0].length,
      text: match[0],
      kind: 'control'
    }
    if (match[0] === '<d>') {
      if (open) open.issue = 'unclosed'
      open = token
    } else if (match[0] === '</d>') {
      if (!open) token.issue = 'unclosed'
      open = undefined
    } else if (!dialogueControls.includes(match[0])) continue
    tokens.push(token)
  }
  if (open) open.issue = 'unclosed'
  return tokens
}

function localTokens(
  text: string,
  variableIds: ReadonlySet<string>
): PromptToken[] {
  return [...text.matchAll(localReferencePattern)].map((match) => ({
    from: match.index,
    to: match.index + match[0].length,
    text: match[0],
    kind: 'variable',
    variableId: match[1],
    ...(!variableIds.has(match[1]) && { issue: 'missingVariable' as const })
  }))
}

/** Non-overlapping tokens of a prompt in text order; local variables win overlaps. */
export function promptTokens(
  text: string,
  variableIds: ReadonlySet<string>,
  formatId: string | undefined
): PromptToken[] {
  const format = referenceFormat(formatId)
  const candidates = [
    ...localTokens(text, variableIds),
    ...(format ? formatTokens(text, format) : []),
    ...(format?.dialogue ? dialogueTokens(text) : [])
  ]
  const kept: PromptToken[] = []
  for (const token of candidates) {
    if (kept.every(({ from, to }) => token.to <= from || token.from >= to))
      kept.push(token)
  }
  return kept.sort((a, b) => a.from - b.from)
}

/** Completions for a model reference typed after `<`, such as `pic2` for `<Picture 2>`. */
export function referenceSuggestions(formatId: string, query: string) {
  const format = referenceFormat(formatId)
  const parts = /^([a-z_ |@]*?)\s*(\d*)$/i.exec(query)
  if (!format || !parts) return []
  const word = parts[1].toLowerCase().replace(/[^a-z]/g, '')
  const wanted = parts[2] === '' ? undefined : Number(parts[2])
  const references = format.references.flatMap((reference) => {
    const name = reference.prefix.toLowerCase().replace(/[^a-z]/g, '')
    if (!name.startsWith(word)) return []
    const count = Math.min(reference.max ?? 9, 9)
    const indexes =
      wanted === undefined
        ? Array.from({ length: count }, (_, offset) => reference.base + offset)
        : [wanted]
    return indexes
      .filter((index) => !isOutOfRange(reference, index))
      .map((index) => ({
        kind: reference.kind,
        insert: `${reference.prefix}${index}${reference.suffix}`
      }))
  })
  const controls =
    format.dialogue && wanted === undefined
      ? [
          { kind: 'control' as const, insert: '<d>[English] </d>' },
          ...dialogueControls.map((insert) => ({
            kind: 'control' as const,
            insert
          }))
        ].filter(({ insert }) => insert.replace(/[^a-z]/g, '').startsWith(word))
      : []
  return [...references, ...controls]
}
