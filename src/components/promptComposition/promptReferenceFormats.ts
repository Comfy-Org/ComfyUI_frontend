import { findLastIndex } from '@/utils/arrayUtil'

import { localReferencePattern } from './promptComposition'

export type PromptTokenKind =
  | 'variable'
  | 'image'
  | 'video'
  | 'audio'
  | 'subject'
  | 'object'
  | 'control'
  | 'section'

type ReferencePattern = {
  prefix: string
  suffix: string
  kind: Exclude<PromptTokenKind, 'variable' | 'control' | 'section'>
  base: 0 | 1
  max?: number
}

type ReferenceFormat = {
  id: string
  label: string
  references: readonly ReferencePattern[]
  ignoreCase?: boolean
  dialogue?: boolean
  sections?: readonly string[]
}

export type PromptToken = {
  from: number
  to: number
  text: string
  kind: PromptTokenKind
  issue?: 'outOfRange' | 'unclosed' | 'openTag' | 'missingVariable'
  variableId?: string
  index?: number
  max?: number
}

export const promptReferenceFormats: readonly ReferenceFormat[] = [
  {
    id: 'qwen-edit-plus',
    label: 'Qwen Image Edit Plus',
    references: [
      { prefix: 'Picture ', suffix: '', kind: 'image', base: 1, max: 3 },
    ],
  },
  {
    id: 'qwen-image-2.1',
    label: 'Qwen Image 2.1',
    references: [
      { prefix: '<image', suffix: '>', kind: 'image', base: 1, max: 16 },
    ],
  },
  {
    id: 'flux-2',
    label: 'FLUX.2 / Klein',
    ignoreCase: true,
    references: [{ prefix: 'image ', suffix: '', kind: 'image', base: 1 }],
  },
  {
    id: 'flux-3',
    label: 'FLUX 3 layout',
    references: [
      { prefix: '<ref_image_', suffix: '>', kind: 'image', base: 0 },
      { prefix: '<obj_', suffix: '>', kind: 'object', base: 1 },
    ],
  },
  {
    id: 'minimax-h3',
    label: 'MiniMax H3',
    dialogue: true,
    sections: [
      'subject_definitions',
      'summary',
      'retention_analysis',
      'detailed_description',
      'overall_soundscape',
      'non_diegetic_music',
    ],
    references: [
      { prefix: '<Picture ', suffix: '>', kind: 'image', base: 1 },
      { prefix: '<Video ', suffix: '>', kind: 'video', base: 1, max: 3 },
      { prefix: '<Audio ', suffix: '>', kind: 'audio', base: 1, max: 6 },
      { prefix: '<Subject ', suffix: '>', kind: 'subject', base: 1 },
    ],
  },
  {
    id: 'partner-at',
    label: 'API nodes (@Image1)',
    ignoreCase: true,
    references: [
      { prefix: '@Image', suffix: '', kind: 'image', base: 1 },
      { prefix: '@Video', suffix: '', kind: 'video', base: 1 },
      { prefix: '@Audio', suffix: '', kind: 'audio', base: 1 },
    ],
  },
  {
    id: 'kling-omni',
    label: 'Kling Omni (@image1)',
    references: [{ prefix: '@image', suffix: '', kind: 'image', base: 1 }],
  },
]

const dialogueControls = ['<scenetrans>', '<cutoff>', '<|cutoff|>']
const dialogueTags = new Set([
  'pause',
  'long pause',
  'breath',
  'inhale',
  'exhale',
  'catches breath',
  'deep breath',
  'laughs',
  'chuckle',
  'sighs',
  'uh',
  'stutter',
  'gasp',
  'coughs',
  'clears throat',
  'sniff',
  'pant',
  'pants',
  'softer',
  'mhm',
  'phew',
  'smacks lips',
])
const pairedDialogueTags = new Set(['i', 'whisper', 'humming'])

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
    ignoreCase ? 'gi' : 'g',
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
            issue: 'outOfRange' as const,
          }),
        }
      },
    ),
  )
}

type DialogueScan = {
  tokens: PromptToken[]
  dialogue?: PromptToken
  openTags: PromptToken[]
}

function endDialogue(scan: DialogueScan) {
  for (const token of scan.openTags) token.issue = 'openTag'
  scan.openTags = []
  scan.dialogue = undefined
}

function toggleDialogue(
  scan: DialogueScan,
  token: PromptToken,
  closing: boolean,
) {
  const unclosed = closing ? !scan.dialogue && token : scan.dialogue
  if (unclosed) unclosed.issue = 'unclosed'
  endDialogue(scan)
  if (!closing) scan.dialogue = token
  scan.tokens.push(token)
}

function addDialogueTag(
  scan: DialogueScan,
  token: PromptToken,
  name: string,
  closing: boolean,
) {
  if (!pairedDialogueTags.has(name)) {
    if (!closing && dialogueTags.has(name)) scan.tokens.push(token)
    return
  }
  const opened = findLastIndex(
    scan.openTags,
    ({ text }) => text === `<${name}>`,
  )
  if (!closing) scan.openTags.push(token)
  else if (opened >= 0) scan.openTags.splice(opened, 1)
  scan.tokens.push(token)
}

function dialogueTokens(text: string): PromptToken[] {
  const scan: DialogueScan = { tokens: [], openTags: [] }
  for (const match of text.matchAll(
    /<(\/?)(\|cutoff\||[a-z]+(?: [a-z]+)?)>/g,
  )) {
    const [tag, slash, name] = match
    const token: PromptToken = {
      from: match.index,
      to: match.index + tag.length,
      text: tag,
      kind: 'control',
    }
    if (name === 'd') toggleDialogue(scan, token, !!slash)
    else if (dialogueControls.includes(tag)) scan.tokens.push(token)
    else if (scan.dialogue) addDialogueTag(scan, token, name, !!slash)
  }
  if (scan.dialogue) scan.dialogue.issue = 'unclosed'
  endDialogue(scan)
  return scan.tokens
}

function sectionTokens(text: string, sections: readonly string[]) {
  const heading = new RegExp(`^[ \\t]*(${sections.join('|')})[ \\t]*:`, 'gm')
  return [...text.matchAll(heading)].map((match): PromptToken => {
    const from = match.index + match[0].indexOf(match[1])
    const to = match.index + match[0].length
    return { from, to, text: text.slice(from, to), kind: 'section' }
  })
}

function localTokens(
  text: string,
  variableIds: ReadonlySet<string>,
): PromptToken[] {
  return [...text.matchAll(localReferencePattern)].map((match) => ({
    from: match.index,
    to: match.index + match[0].length,
    text: match[0],
    kind: 'variable',
    variableId: match[1],
    ...(!variableIds.has(match[1]) && { issue: 'missingVariable' as const }),
  }))
}

/** Non-overlapping tokens of a prompt in text order; local variables win overlaps. */
export function promptTokens(
  text: string,
  variableIds: ReadonlySet<string>,
  formatId: string | undefined,
): PromptToken[] {
  const format = referenceFormat(formatId)
  const candidates = [
    ...localTokens(text, variableIds),
    ...(format ? formatTokens(text, format) : []),
    ...(format?.dialogue ? dialogueTokens(text) : []),
    ...(format?.sections ? sectionTokens(text, format.sections) : []),
  ]
  const kept: PromptToken[] = []
  for (const token of candidates) {
    if (kept.every(({ from, to }) => token.to <= from || token.from >= to))
      kept.push(token)
  }
  return kept.sort((a, b) => a.from - b.from)
}

/** Paired tags left open before the caret inside a MiniMax `<d>` dialogue, innermost last; undefined outside a dialogue. */
export function openDialogueTags(text: string, caret: number) {
  const before = text.slice(0, caret)
  const start = before.lastIndexOf('<d>')
  if (start < 0 || before.includes('</d>', start)) return undefined
  const open: string[] = []
  for (const [, slash, name] of before
    .slice(start)
    .matchAll(/<(\/?)([a-z]+)>/g)) {
    if (!pairedDialogueTags.has(name)) continue
    const opened = open.lastIndexOf(name)
    if (!slash) open.push(name)
    else if (opened >= 0) open.splice(opened, 1)
  }
  return open
}

function letters(text: string) {
  return text.toLowerCase().replace(/[^a-z]/g, '')
}

function closingTagSuggestions(openTags: readonly string[]) {
  return [...openTags]
    .reverse()
    .concat('d')
    .map((name) => ({
      kind: 'control' as const,
      label: `</${name}>`,
      insert: `</${name}>`,
    }))
}

function dialogueTagSuggestions(query: string, openTags: readonly string[]) {
  const word = letters(query)
  const closing = closingTagSuggestions(openTags)
  if (query.startsWith('/'))
    return closing.filter(({ insert }) => letters(insert).startsWith(word))
  const paired = [...pairedDialogueTags]
    .filter((name) => !openTags.includes(name))
    .map((name) => ({
      kind: 'control' as const,
      label: `<${name}>…</${name}>`,
      insert: `<${name}></${name}>`,
      caret: name.length + 2,
    }))
  const single = [...dialogueTags, 'scenetrans', 'cutoff'].map((name) => ({
    kind: 'control' as const,
    label: `<${name}>`,
    insert: `<${name}>`,
  }))
  return [...(word ? [] : closing), ...paired, ...single].filter(({ insert }) =>
    letters(insert).startsWith(word),
  )
}

function languagePlaceholder(insert: string) {
  const language = /\[([^\]]+)\]/.exec(insert)
  if (!language) return {}
  const caret = language.index + 1
  return { caret, selectionEnd: caret + language[1].length }
}

/** Completions typed after `<` that are allowed at the caret: closing and delivery tags inside a MiniMax dialogue (given its open paired tags), otherwise model references such as `<Picture 2>` for `pic2`. */
export function referenceSuggestions(
  formatId: string,
  query: string,
  { openTags }: { openTags?: readonly string[] } = {},
): {
  kind: PromptTokenKind
  label: string
  insert: string
  caret?: number
  selectionEnd?: number
}[] {
  const format = referenceFormat(formatId)
  if (format?.dialogue && openTags && /^\/?[a-z ]*$/i.test(query))
    return dialogueTagSuggestions(query, openTags)
  const parts = /^([a-z_ |@]*?)\s*(\d*)$/i.exec(query)
  if (!format || !parts || (format.dialogue && openTags)) return []
  const word = letters(parts[1])
  const wanted = parts[2] === '' ? undefined : Number(parts[2])
  const references = format.references.flatMap((reference) => {
    if (!letters(reference.prefix).startsWith(word)) return []
    const count = Math.min(reference.max ?? 9, 9)
    const indexes =
      wanted === undefined
        ? Array.from({ length: count }, (_, offset) => reference.base + offset)
        : [wanted]
    return indexes
      .filter((index) => !isOutOfRange(reference, index))
      .map((index) => {
        const insert = `${reference.prefix}${index}${reference.suffix}`
        return { kind: reference.kind, label: insert, insert }
      })
  })
  const controls =
    format.dialogue && wanted === undefined
      ? ['<d>[English] </d>', ...dialogueControls]
          .filter((insert) => letters(insert).startsWith(word))
          .map((insert) => ({
            kind: 'control' as const,
            label: insert,
            insert,
            ...languagePlaceholder(insert),
          }))
      : []
  return [...references, ...controls]
}

const dialogueLanguages = [
  'English',
  'Chinese',
  'Spanish',
  'French',
  'German',
  'Japanese',
  'Korean',
  'Portuguese',
  'Italian',
  'Russian',
  'Arabic',
  'Hindi',
]

/** Languages for the `[…]` typed right after a MiniMax dialogue's `<d>`; accepting one moves the caret onto the spoken line. */
export function dialogueLanguageSuggestions(
  formatId: string,
  query: string,
  { value, caret }: { value: string; caret: number },
) {
  if (
    !referenceFormat(formatId)?.dialogue ||
    !/^[a-z]*$/i.test(query) ||
    !value.slice(0, caret).endsWith(`<d>[${query}`)
  )
    return []
  const closing = /^[^\]\n[]*\]( ?)/.exec(value.slice(caret))
  return dialogueLanguages
    .filter((language) =>
      language.toLowerCase().startsWith(query.toLowerCase()),
    )
    .map((language) => {
      const label = `[${language}]`
      return closing
        ? {
            kind: 'control' as const,
            label,
            insert: label,
            caret: label.length + closing[1].length,
          }
        : { kind: 'control' as const, label, insert: `${label} ` }
    })
}

/** Section headings such as `summary: ` for a bare word typed at the start of a line outside a dialogue. */
export function sectionSuggestions(
  formatId: string,
  text: string,
  caret: number,
) {
  const sections = referenceFormat(formatId)?.sections ?? []
  const line = text.slice(text.lastIndexOf('\n', caret - 1) + 1, caret)
  const word = /^[ \t]*([a-z_]+)$/i.exec(line)?.[1].toLowerCase()
  if (!word || openDialogueTags(text, caret)) return []
  return sections
    .filter((section) => section.startsWith(word))
    .map((section) => ({
      kind: 'section' as const,
      label: `${section}:`,
      insert: `${section}: `,
    }))
}
