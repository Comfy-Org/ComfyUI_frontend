import { readFileSync, writeFileSync } from 'node:fs'

import { Index } from 'flexsearch'
import axios, { AxiosHeaders } from 'axios'
import { it, vi } from 'vitest'

import { createTermMatcher as handMatcher } from '@/base/common/termSearch'
import {
  createFlexTermMatchSearch as flexMatchSearch,
  createFlexTermMatcher as flexMatcher
} from '@/base/common/termSearchFlex'
import type { FlexFuzzyMode } from '@/base/common/termSearchFlex'
import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { useNodeFrequencyStore } from '@/stores/nodeFrequencyStore'
import { RankedSearch } from '@/utils/rankedSearch'

const OBJECT_INFO = process.env.OBJECT_INFO
const OUT = process.env.COMPARE_OUT ?? '/tmp/compare.json'

const queries = [
  'KSampler',
  'CheckpointLoaderSimple',
  'VAE Decode',
  'ksamplr',
  'chekpoint',
  'contrlnet',
  'upsacle',
  'laoder',
  'vae',
  'ckpt',
  'lora',
  'load image',
  'clip text',
  'save image',
  'loadimage',
  'acmeimage',
  'cliptextencode'
]

const keys = ['name', 'display_name', 'search_aliases'] as const

function fieldsOf(node: ComfyNodeDefImpl): string[] {
  return keys
    .flatMap((key) => node[key])
    .filter((value): value is string => typeof value === 'string')
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

function time(run: () => unknown, repeats: number): number {
  run()
  const samples = Array.from({ length: repeats }, () => {
    const start = process.hrtime.bigint()
    run()
    return Number(process.hrtime.bigint() - start) / 1e6
  })
  return median(samples)
}

type Search = (query: string) => ComfyNodeDefImpl[]

function rankedWithFlex(
  nodes: ComfyNodeDefImpl[],
  fuzzy: FlexFuzzyMode
): Search {
  const ranking = new RankedSearch(nodes, { keys, advancedScoring: true })
  const match = flexMatchSearch(nodes, fieldsOf, { fuzzy })
  return (query) =>
    match(query)
      .map(({ item, typo }) => ({
        item,
        scores: [
          Number(typo),
          ...ranking.calcAuxScores(query.toLocaleLowerCase(), item, 0)
        ]
      }))
      .sort((a, b) => ranking.compareAux(a.scores, b.scores))
      .map(({ item }) => item)
}

function pureFlex(nodes: ComfyNodeDefImpl[]): Search {
  const index = new Index({ tokenize: 'forward', encoder: 'LatinBalance' })
  nodes.forEach((node, id) => index.add(id, fieldsOf(node).join(' ')))
  return (query) =>
    index.search(query, { limit: nodes.length }).map((id) => nodes[Number(id)])
}

const variants: Record<string, (nodes: ComfyNodeDefImpl[]) => Search> = {
  current: (nodes) =>
    new RankedSearch(nodes, { keys, advancedScoring: true }).search,
  'flex tolerant + our ranking': (nodes) => rankedWithFlex(nodes, 'tolerant'),
  'flex LatinExtra + our ranking': (nodes) =>
    rankedWithFlex(nodes, 'LatinExtra'),
  'pure FlexSearch (forward, LatinBalance)': pureFlex
}

it.skipIf(!OBJECT_INFO)(
  'compares node search variants on a real object_info catalog',
  { timeout: 600_000 },
  async () => {
    vi.useRealTimers()
    vi.spyOn(axios, 'get').mockResolvedValue({
      data: JSON.parse(
        readFileSync('public/assets/sorted-custom-node-map.json', 'utf8')
      ),
      status: 200,
      statusText: 'OK',
      headers: {},
      config: { headers: new AxiosHeaders() }
    })
    await useNodeFrequencyStore().loadNodeFrequencies()
    const defs: Record<string, ComfyNodeDef> = JSON.parse(
      readFileSync(OBJECT_INFO!, 'utf8')
    )
    const nodes = Object.values(defs).map((def) => new ComfyNodeDefImpl(def))

    const report = Object.entries(variants).map(([name, build]) => {
      const buildMs = time(() => build(nodes), 5)
      const search = build(nodes)
      const results = queries.map((query) => {
        const found = search(query)
        return {
          query,
          count: found.length,
          top: found.slice(0, 8).map((node) => node.display_name),
          ms: time(() => search(query), 20)
        }
      })
      return { name, buildMs, results }
    })

    const fieldSets = nodes.map(fieldsOf)
    const matcherMs = {
      hand: time(() => {
        const match = handMatcher('contrlnet')
        fieldSets.forEach((fields) => match?.(fields))
      }, 5),
      flex: time(() => {
        const match = flexMatcher('contrlnet')
        fieldSets.forEach((fields) => match?.(fields))
      }, 3)
    }

    const cjkNames = ['加载图像', '保存图像', '画像を読み込む', 'Load Image']
    const cjkQueries = ['图像', '加载', '読み込む', '画像']
    const cjk = cjkQueries.map((query) => ({
      query,
      hand: cjkNames.filter((n) => handMatcher(query)?.([n])),
      flexAdapter: cjkNames.filter((n) => flexMatcher(query)?.([n])),
      pure: (() => {
        const index = new Index({
          tokenize: 'forward',
          encoder: 'LatinBalance'
        })
        cjkNames.forEach((n, id) => index.add(id, n))
        return index.search(query).map((id) => cjkNames[Number(id)])
      })(),
      pureCJK: (() => {
        const index = new Index({ tokenize: 'forward', encoder: 'CJK' })
        cjkNames.forEach((n, id) => index.add(id, n))
        return index.search(query).map((id) => cjkNames[Number(id)])
      })()
    }))

    writeFileSync(
      OUT,
      JSON.stringify(
        { nodeCount: nodes.length, report, matcherMs, cjk },
        null,
        2
      )
    )
  }
)
