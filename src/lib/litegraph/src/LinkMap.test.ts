import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import type { LLink } from '@comfyorg/graph-model/entityRegistry'
import {
  toOwningGraphId,
  toRootGraphId
} from '@comfyorg/graph-model/graphScopeId'
import { toLinkId } from '@comfyorg/graph-model/linkId'

import { LinkMap } from './LinkMap'

const scope = {
  rootGraphId: toRootGraphId('root'),
  owningGraphId: toOwningGraphId('root')
}

function createLinkMap() {
  const state = { revision: 0 }
  const link = fromPartial<LLink>({ id: toLinkId(1) })
  const links = vi.fn(() => [link])
  const find = vi.fn(() => link)
  const map = new LinkMap(
    () => scope,
    links,
    find,
    () => state.revision,
    vi.fn(),
    vi.fn()
  )
  return { state, link, links, find, map }
}

describe('LinkMap', () => {
  it('looks up a link by id after a write without rebuilding every link', () => {
    const { state, link, links, find, map } = createLinkMap()

    expect([...map.values()]).toEqual([link])
    state.revision++

    expect(map.get(toLinkId(1))).toBe(link)
    expect(find).toHaveBeenCalledWith(scope, toLinkId(1))
    expect(links).toHaveBeenCalledOnce()
  })

  it('reads from the built links while the revision is unchanged', () => {
    const { link, links, find, map } = createLinkMap()

    expect(map.size).toBe(1)

    expect(map.get(toLinkId(1))).toBe(link)
    expect(find).not.toHaveBeenCalled()
    expect(links).toHaveBeenCalledOnce()
  })
})
