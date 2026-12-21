import { describe, expect, it } from 'vitest'

import {
  explainCoreNodeCases,
  rankCoreNodeCases,
  searchCoreNodes,
} from '@/platform/searchRanking/nodeRankingCases'

describe('node search ranking for common queries over the core nodes', () => {
  it('lists the preferred node first for every case in nodeSearchRankingCases.json', () => {
    expect(rankCoreNodeCases().filter(({ rank }) => rank !== 1)).toEqual([])
  })

  it.runIf(process.env.NODE_SEARCH_RANKING_DEBUG)(
    'prints the scores and reasons behind the top results of every case',
    () => {
      process.stdout.write(`\n${explainCoreNodeCases()}\n`)
    },
  )

  it.for(['crop image', 'batch', 'resize image'])(
    '"%s" keeps deprecated nodes out of the top two',
    (query) => {
      expect(
        searchCoreNodes()(query)
          .slice(0, 2)
          .filter(({ display_name }) => display_name.includes('DEPRECATED')),
      ).toEqual([])
    },
  )
})
