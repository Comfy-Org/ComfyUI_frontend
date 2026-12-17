import { describe, expect, it } from 'vitest'

import {
  rankCoreNodeCases,
  searchCoreNodes
} from '@/services/nodeSearchRanking'

describe('node search ranking for common queries over the core nodes', () => {
  it('lists the preferred node first for every case in nodeSearchRankingCases.json', () => {
    expect(rankCoreNodeCases().filter(({ rank }) => rank !== 1)).toEqual([])
  })

  it.for(['crop image', 'batch', 'resize image'])(
    '"%s" keeps deprecated nodes out of the top two',
    (query) => {
      expect(
        searchCoreNodes()(query)
          .slice(0, 2)
          .filter(({ display_name }) => display_name.includes('DEPRECATED'))
      ).toEqual([])
    }
  )
})
