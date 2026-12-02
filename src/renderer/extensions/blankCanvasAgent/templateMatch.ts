import type {
  SearchableTemplate,
  createTemplateSearchIndex
} from '@comfyorg/shared-frontend-utils/templateSearch'
import { searchTemplates } from '@comfyorg/shared-frontend-utils/templateSearch'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

const STRONG_MATCH = 0.85
const MIN_MATCH = 0.34
const MAX_RESULTS = 4

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'by',
  'create',
  'for',
  'from',
  'generate',
  'i',
  'in',
  'into',
  'it',
  'make',
  'me',
  'my',
  'of',
  'on',
  'some',
  'the',
  'this',
  'to',
  'turn',
  'want',
  'with'
])

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}.]+/u)
    .map((word) => word.replace(/s$/, ''))
    .filter(Boolean)
}

/** The words of a query that can match a template. */
export function meaningfulTerms(query: string): string[] {
  return [...new Set(words(query).filter((word) => !STOP_WORDS.has(word)))]
}

const MIN_PREFIX = 2

function termMatches(
  term: string,
  word: string,
  { asPrefix }: { asPrefix: boolean }
): boolean {
  if (term === word) return true
  if (asPrefix && term.length >= MIN_PREFIX && word.startsWith(term))
    return true
  if (term.length < 4 || word.length < 4) return false
  return word.startsWith(term) || term.startsWith(word)
}

/** The share of the query's meaningful terms that the template mentions, 0 to 1. */
export function matchCoverage(
  template: TemplateInfo,
  terms: string[],
  { typingWord }: { typingWord?: string } = {}
): number {
  if (terms.length === 0) return 0
  const haystack = words(
    [
      template.localizedTitle ?? template.title ?? template.name,
      template.localizedDescription ?? template.description,
      ...(template.tags ?? []),
      ...(template.models ?? []),
      template.name.replace(/[_-]/g, ' ')
    ].join(' ')
  )
  const hits = terms.filter((term) =>
    haystack.some((word) =>
      termMatches(term, word, { asPrefix: term === typingWord })
    )
  )
  return hits.length / terms.length
}

interface TemplateMatch<T extends TemplateInfo = TemplateInfo> {
  template: T
  coverage: number
}

export interface TemplateMatchResult<T extends TemplateInfo = TemplateInfo> {
  matches: TemplateMatch<T>[]
  strong: boolean
  /** False when the query had no searchable words yet, such as "turn my". */
  searched: boolean
}

export function matchTemplates<T extends TemplateInfo & SearchableTemplate>(
  index: ReturnType<typeof createTemplateSearchIndex>,
  byName: (name: string) => T | undefined,
  query: string,
  { minCoverage = MIN_MATCH }: { minCoverage?: number } = {}
): TemplateMatchResult<T> {
  const typingWord = /\s$/.test(query) ? undefined : words(query).at(-1)
  const stillShort = (term: string) =>
    term === typingWord && term.length < MIN_PREFIX
  const terms = meaningfulTerms(query).filter((term) => !stillShort(term))
  if (terms.length === 0) return { matches: [], strong: false, searched: false }
  const matches = searchTemplates(index, terms.join(' '))
    .map((name) => byName(name))
    .filter((template) => template !== undefined)
    .map((template) => ({
      template,
      coverage: matchCoverage(template, terms, { typingWord })
    }))
    .filter(({ coverage }) => coverage >= minCoverage)
    .sort((a, b) => b.coverage - a.coverage)
    .slice(0, MAX_RESULTS)
  return {
    matches,
    strong: (matches[0]?.coverage ?? 0) >= STRONG_MATCH,
    searched: true
  }
}

/** How many of the template's inputs are images, for the "Needs an image" chip. */
export function imageInputCount(template: TemplateInfo): number {
  return (template.io?.inputs ?? []).filter(
    (input) => input.mediaType === 'image'
  ).length
}
