import { writeFileSync } from 'node:fs'

import type { IndexOptions } from 'flexsearch'
import { Index } from 'flexsearch'
import { it } from 'vitest'

import * as hand from './termSearch'
import * as flex from './termSearchFlex'
import type { FlexFuzzyMode } from './termSearchFlex'

const nodes = ['Load VAE', 'Load CLIP Vision', 'CLIP Loader', 'VAE Decode']
const searchRows = [
  {
    query: 'clip load',
    items: nodes,
    expected: ['Load CLIP Vision', 'CLIP Loader']
  },
  { query: 'VAE  dec', items: nodes, expected: ['VAE Decode'] },
  { query: 'clip vae', items: nodes, expected: [] },
  { query: '  ', items: nodes, expected: nodes },
  {
    query: 'decode',
    items: ['Decade Counter', 'VAE Decode'],
    expected: ['VAE Decode', 'Decade Counter']
  }
]
const matcherRows = [
  { query: 'Qwen35', fields: ['qwen_3.5_vl.safetensors'], matches: true },
  { query: 'qwen3.5', fields: ['qwen_3.5_vl.safetensors'], matches: true },
  { query: 'qwen3 VL', fields: ['qwen_3.5_vl.safetensors'], matches: true },
  { query: 'flux1dev', fields: ['flux1-dev-fp8.safetensors'], matches: true },
  {
    query: 'stablediffusion15',
    fields: ['sd_v15.safetensors', 'Stable Diffusion 1.5'],
    matches: true
  },
  { query: 'qwen25', fields: ['qwen_3.5_vl.safetensors'], matches: false },
  { query: 'fp8dev', fields: ['flux1-dev-fp8.safetensors'], matches: false },
  {
    query: 'safetensorsstable',
    fields: ['sd_v15.safetensors', 'Stable Diffusion 1.5'],
    matches: false
  },
  { query: '_', fields: ['qwen_3.5.safetensors'], matches: true },
  { query: '_', fields: ['flux1-dev.safetensors'], matches: false },
  { query: 'resume', fields: ['Résumé Builder'], matches: true },
  { query: 'contrlnet', fields: ['ControlNet Loader'], matches: true },
  { query: 'laoder', fields: ['CLIP Loader'], matches: true },
  { query: 'controlnte apply', fields: ['Apply ControlNet'], matches: true },
  { query: 'lod', fields: ['Load VAE'], matches: false },
  { query: 'upscale', fields: ['Scale Image'], matches: false },
  { query: 'image', fields: ['Mage Tool'], matches: false },
  { query: 'wan22', fields: ['wan21_t2v.safetensors'], matches: false }
]

interface Impl {
  search: (items: string[], query: string) => string[]
  matches: (fields: string[], query: string) => boolean
}

function pure(options: IndexOptions): Impl {
  const search = (items: string[], query: string) => {
    if (!query.trim()) return items
    const index = new Index(options)
    items.forEach((item, id) => index.add(id, item))
    return index.search(query, { limit: 1000 }).map((id) => items[Number(id)])
  }
  return {
    search,
    matches: (fields, query) => search([fields.join(' ')], query).length > 0
  }
}

function adapter(fuzzy: FlexFuzzyMode | 'none'): Impl {
  return {
    search: (items, query) =>
      flex.createFlexTermSearch(items, (item) => [item], { fuzzy })(query),
    matches: (fields, query) =>
      flex.createFlexTermMatcher(query, { fuzzy })?.(fields) ?? false
  }
}

const impls: Record<string, Impl> = {
  'hand-written': {
    search: (items, query) =>
      hand.createTermSearch(items, (item) => [item])(query),
    matches: (fields, query) => hand.createTermMatcher(query)?.(fields) ?? false
  },
  'pure strict Default': pure({}),
  'pure full Default': pure({ tokenize: 'full' }),
  'pure full Exact': pure({ tokenize: 'full', encoder: 'Exact' }),
  'pure forward LatinBalance': pure({
    tokenize: 'forward',
    encoder: 'LatinBalance'
  }),
  'pure forward LatinAdvanced': pure({
    tokenize: 'forward',
    encoder: 'LatinAdvanced'
  }),
  'pure forward LatinExtra': pure({
    tokenize: 'forward',
    encoder: 'LatinExtra'
  }),
  'pure tolerant Default': pure({ tokenize: 'tolerant' }),
  'adapter no fuzzy': adapter('none'),
  'adapter tolerant': adapter('tolerant'),
  'adapter LatinBalance': adapter('LatinBalance'),
  'adapter LatinAdvanced': adapter('LatinAdvanced'),
  'adapter LatinExtra': adapter('LatinExtra'),
  'adapter LatinSoundex': adapter('LatinSoundex')
}

it.skipIf(!process.env.SWEEP_OUT)(
  'sweeps FlexSearch configurations over the termSearch contract table',
  () => {
    const report = Object.entries(impls).map(([name, impl]) => {
      const rows = [
        ...searchRows.map((row) => {
          const actual = impl.search(row.items, row.query)
          return {
            row: `search "${row.query}"`,
            pass: JSON.stringify(actual) === JSON.stringify(row.expected),
            actual: JSON.stringify(actual)
          }
        }),
        ...matcherRows.map((row) => {
          const actual = impl.matches(row.fields, row.query)
          return {
            row: `"${row.query}" vs ${row.fields.join(', ')} → ${row.matches}`,
            pass: actual === row.matches,
            actual: String(actual)
          }
        })
      ]
      return {
        name,
        passed: rows.filter((r) => r.pass).length,
        total: rows.length,
        rows
      }
    })
    writeFileSync(process.env.SWEEP_OUT!, JSON.stringify(report, null, 2))
  }
)
