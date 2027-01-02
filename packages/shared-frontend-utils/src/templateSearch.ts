import { uniqBy } from 'es-toolkit'
import MiniSearch from 'minisearch'
import type { SearchResult } from 'minisearch'

import { searchRankBoost } from './templateRanking'

export interface SearchableTemplate {
  name: string
  title?: string
  description?: string
  localizedTitle?: string
  localizedDescription?: string
  tags?: string[]
  models?: string[]
  searchRank?: number
  usage?: number
}

const SEARCH_FIELDS = [
  'title',
  'description',
  'tags',
  'models',
  'name',
] as const

const USAGE_TIEBREAK_BAND = 0.05

const SEARCH_RANK_RELEVANCE_WEIGHT = 0.3

const CJK = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/u
const CJK_RUN = new RegExp(`${CJK.source}+`, 'gu')

function cjkGrams(word: string): string[] {
  const grams: string[] = []
  for (const run of word.match(CJK_RUN) ?? []) {
    const characters = run.split('')
    grams.push(...characters)
    for (let i = 1; i < characters.length; i++) {
      grams.push(characters[i - 1] + characters[i])
    }
  }
  return grams
}

function isPureCjkRun(word: string): boolean {
  return CJK.test(word) && !/[a-z0-9]/.test(word)
}

export function tokenize(text: string): string[] {
  const tokens = new Set<string>()
  for (const word of text.toLowerCase().split(/\s+/).filter(Boolean)) {
    for (const gram of cjkGrams(word)) tokens.add(gram)
    if (isPureCjkRun(word)) continue
    tokens.add(word)
    for (const part of word.split(/[-_]/)) {
      if (part) tokens.add(part)
    }
    const version = word.match(/^([a-z][a-z.]*)(\d+(?:\.\d+)*)$/)
    if (version) {
      tokens.add(version[1].replace(/\.$/, ''))
      tokens.add(version[2])
    }
  }
  return [...tokens]
}

export function termFuzziness(term: string): number | false {
  return term.length <= 3 || /\d/.test(term) ? false : 0.2
}

function searchOptions(combineWith: 'AND' | 'OR' = 'AND') {
  return {
    boost: { title: 3, models: 2, tags: 2, description: 0.5 },
    prefix: true,
    fuzzy: termFuzziness,
    combineWith,
    tokenize,
  }
}

const MODALITY_STEMS: Record<string, string> = {
  t: 'text',
  txt: 'text',
  text: 'text',
  i: 'image',
  img: 'image',
  image: 'image',
  v: 'video',
  vid: 'video',
  video: 'video',
  a: 'audio',
  s: 'audio',
  m: 'music',
}

const SAME_MODALITY_EDIT: Record<string, string> = {
  image: 'image edit',
  video: 'video edit',
  audio: 'audio edit',
}

const ACRONYMS: Record<string, string> = {
  cn: 'controlnet',
}

function ownValue(record: Record<string, string>, key: string) {
  return Object.hasOwn(record, key) ? record[key] : undefined
}

export function expandAbbreviation(token: string): string | null {
  const lower = token.trim().toLowerCase()
  const acronym = ownValue(ACRONYMS, lower)
  if (acronym) return acronym

  const match = lower.match(/^([a-z]+)2([a-z]+)$/)
  if (!match) return null
  const left = ownValue(MODALITY_STEMS, match[1])
  const right = ownValue(MODALITY_STEMS, match[2])
  if (!left || !right) return null
  if (left === right) return ownValue(SAME_MODALITY_EDIT, left) ?? left
  return `${left} ${right}`
}

export function expandQuery(query: string): string | null {
  const expandedTokens = query
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => {
      const expansion = expandAbbreviation(token.toLowerCase())
      return { token: expansion ?? token, expanded: expansion !== null }
    })
  if (!expandedTokens.some(({ expanded }) => expanded)) return null
  return expandedTokens.map(({ token }) => token).join(' ')
}

export function createTemplateSearchIndex(
  templates: SearchableTemplate[],
): MiniSearch<SearchableTemplate> {
  const index = new MiniSearch<SearchableTemplate>({
    idField: 'name',
    fields: [...SEARCH_FIELDS],
    storeFields: ['usage', 'searchRank'],
    extractField: (template, field) => {
      if (field === 'title') return template.localizedTitle ?? template.title
      if (field === 'description') {
        return template.localizedDescription ?? template.description
      }
      const value = template[field as keyof SearchableTemplate]
      return Array.isArray(value) ? value.join(' ') : (value as string)
    },
    tokenize,
    searchOptions: searchOptions('AND'),
  })
  index.addAll(uniqBy(templates, (template) => template.name))
  return index
}

function searchRankMultiplier(searchRank: number | undefined): number {
  return 1 + searchRankBoost(searchRank) * SEARCH_RANK_RELEVANCE_WEIGHT
}

export function rankByRelevanceThenUsage(hits: SearchResult[]): SearchResult[] {
  const ranked = hits.map((hit) => ({
    hit,
    score: hit.score * searchRankMultiplier(Number(hit.searchRank ?? 0)),
  }))
  const bandSize =
    ranked.reduce((max, entry) => Math.max(max, entry.score), 0) *
    USAGE_TIEBREAK_BAND
  const bucket = (score: number) =>
    bandSize > 0 ? Math.round(score / bandSize) : 0
  return ranked
    .sort((a, b) => {
      if (bucket(a.score) !== bucket(b.score)) return b.score - a.score
      return (
        Math.log1p(Number(b.hit.usage ?? 0)) -
        Math.log1p(Number(a.hit.usage ?? 0))
      )
    })
    .map((entry) => entry.hit)
}

function wordMatches(
  index: MiniSearch<SearchableTemplate>,
  word: string,
): Set<string> {
  const ids = new Set(
    index.search(word, searchOptions('AND')).map((hit) => String(hit.id)),
  )
  const parts = tokenize(word).filter((token) => token !== word.toLowerCase())
  if (parts.length > 1) {
    for (const hit of index.search(parts.join(' '), searchOptions('AND')))
      ids.add(String(hit.id))
  }
  return ids
}

function everyWordHits(
  index: MiniSearch<SearchableTemplate>,
  query: string,
): SearchResult[] {
  const perWord = query
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => wordMatches(index, word))
  return index
    .search(query, searchOptions('OR'))
    .filter((hit) => perWord.every((ids) => ids.has(String(hit.id))))
}

export function searchTemplates(
  index: MiniSearch<SearchableTemplate>,
  query: string,
  { everyTerm = false }: { everyTerm?: boolean } = {},
): string[] {
  const trimmed = query.trim()
  if (!trimmed) return []

  const andThenOr = (q: string): SearchResult[] => {
    if (everyTerm) return rankByRelevanceThenUsage(everyWordHits(index, q))
    const and = index.search(q, searchOptions('AND'))
    const hits = and.length > 0 ? and : index.search(q, searchOptions('OR'))
    return rankByRelevanceThenUsage(hits)
  }

  const ordered: string[] = []
  const seen = new Set<string>()
  const collect = (hits: SearchResult[]) => {
    for (const hit of hits) {
      const id = String(hit.id)
      if (!seen.has(id)) {
        seen.add(id)
        ordered.push(id)
      }
    }
  }

  collect(andThenOr(trimmed))
  const expanded = expandQuery(trimmed)
  if (expanded) collect(andThenOr(expanded))

  return ordered
}
