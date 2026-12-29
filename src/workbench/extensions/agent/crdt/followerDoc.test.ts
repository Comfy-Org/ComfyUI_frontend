import { describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import { FollowerDoc } from './followerDoc'

describe('FollowerDoc.applyRemoteUpdate', () => {
  it('applies a valid host update', () => {
    const host = new Y.Doc()
    host.getMap('nodes').set('1', { type: 'LoadImage' })
    const update = Y.encodeStateAsUpdate(host)
    const follower = new FollowerDoc()
    const onUpdate = vi.fn()
    follower.addEventListener('update', onUpdate)

    follower.applyRemoteUpdate(update)

    expect(follower.doc.getMap('nodes').toJSON()).toEqual({
      '1': { type: 'LoadImage' },
    })
    expect(follower.updatesApplied).toBe(1)
    expect(onUpdate).toHaveBeenCalledOnce()
  })

  it('throws for a truncated update without dispatching an event or incrementing updatesApplied', () => {
    const follower = new FollowerDoc()
    const onUpdate = vi.fn()
    follower.addEventListener('update', onUpdate)

    expect(() => follower.applyRemoteUpdate(Uint8Array.of(0))).toThrow(
      'Unexpected end of array',
    )

    expect(onUpdate).not.toHaveBeenCalled()
    expect(follower.updatesApplied).toBe(0)
  })
})

describe('FollowerDoc.claimLatestDeletions', () => {
  function deletedItemId(follower: FollowerDoc, key: string) {
    const item = follower.doc.getMap('nodes')._map.get(key)
    expect(item?.deleted).toBe(true)
    return item!.id
  }

  // The host sends `encodeStateAsUpdate(doc, before)`, which carries every
  // deletion the document ever made, not only the batch's own.
  it('claims only what the latest update newly deleted', () => {
    const host = new Y.Doc()
    const nodes = host.getMap('nodes')
    nodes.set('peer', 1)
    nodes.set('own', 2)
    const follower = new FollowerDoc()
    follower.applyRemoteUpdate(Y.encodeStateAsUpdate(host))

    let before = Y.encodeStateVector(host)
    nodes.delete('peer')
    follower.applyRemoteUpdate(Y.encodeStateAsUpdate(host, before))

    before = Y.encodeStateVector(host)
    nodes.delete('own')
    follower.applyRemoteUpdate(Y.encodeStateAsUpdate(host, before))
    follower.claimLatestDeletions()

    const own = follower.ownDeletions
    expect(Y.isDeleted(own, deletedItemId(follower, 'own'))).toBe(true)
    expect(Y.isDeleted(own, deletedItemId(follower, 'peer'))).toBe(false)
  })

  it('claims nothing until asked', () => {
    const host = new Y.Doc()
    host.getMap('nodes').set('1', 1)
    const follower = new FollowerDoc()
    follower.applyRemoteUpdate(Y.encodeStateAsUpdate(host))
    const before = Y.encodeStateVector(host)
    host.getMap('nodes').delete('1')
    follower.applyRemoteUpdate(Y.encodeStateAsUpdate(host, before))

    expect(
      Y.isDeleted(follower.ownDeletions, deletedItemId(follower, '1')),
    ).toBe(false)
  })
})
