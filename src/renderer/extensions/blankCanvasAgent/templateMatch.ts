import type {
  SearchableTemplate,
  createTemplateSearchIndex
} from '@comfyorg/shared-frontend-utils/templateSearch'
import { searchTemplates } from '@comfyorg/shared-frontend-utils/templateSearch'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

/**
 * DES-1383 prototype. Scores template search hits by how much of the query
 * they cover, so the blank canvas prompt can say "N% match", pick a best match,
 * and decide whether Enter opens it or asks the agent.
 */

/** A best match at or above this coverage is "strong": Enter opens it. */
export const STRONG_MATCH = 0.85
/** Hits below this coverage are not shown at all. */
const MIN_MATCH = 0.34
const MAX_RESULTS = 5

// Words that say nothing about which template fits.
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

function termMatches(term: string, word: string): boolean {
  if (term === word) return true
  if (term.length < 4 || word.length < 4) return false
  return word.startsWith(term) || term.startsWith(word)
}

/** The share of the query's meaningful terms that the template mentions, 0 to 1. */
export function matchCoverage(template: TemplateInfo, terms: string[]): number {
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
    haystack.some((word) => termMatches(term, word))
  )
  return hits.length / terms.length
}

export interface TemplateMatch<T extends TemplateInfo = TemplateInfo> {
  template: T
  /** 0 to 1. */
  coverage: number
}

export interface TemplateMatchResult<T extends TemplateInfo = TemplateInfo> {
  matches: TemplateMatch<T>[]
  /** True when the best match is good enough for Enter to open it. */
  strong: boolean
}

export function matchTemplates<T extends TemplateInfo & SearchableTemplate>(
  index: ReturnType<typeof createTemplateSearchIndex>,
  byName: (name: string) => T | undefined,
  query: string
): TemplateMatchResult<T> {
  const terms = meaningfulTerms(query)
  if (terms.length === 0) return { matches: [], strong: false }
  const matches = searchTemplates(index, terms.join(' '))
    .map((name) => byName(name))
    .filter((template) => template !== undefined)
    .map((template) => ({ template, coverage: matchCoverage(template, terms) }))
    .filter(({ coverage }) => coverage >= MIN_MATCH)
    // Stable: equal coverage keeps the search's own relevance order.
    .sort((a, b) => b.coverage - a.coverage)
    .slice(0, MAX_RESULTS)
  return {
    matches,
    strong: (matches[0]?.coverage ?? 0) >= STRONG_MATCH
  }
}

/** How many of the template's inputs are images, for the "Needs an image" chip. */
export function imageInputCount(template: TemplateInfo): number {
  return (template.io?.inputs ?? []).filter(
    (input) => input.mediaType === 'image'
  ).length
}
