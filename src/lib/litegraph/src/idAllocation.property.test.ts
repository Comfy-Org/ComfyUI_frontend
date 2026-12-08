import * as fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'

import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toRerouteId } from '@comfyorg/graph-model/rerouteId'

import {
  AGENT_RESERVED_BIT,
  CRDT_DISJOINT_FLOOR,
  createLGraphState,
  mintGroupId,
  mintLinkId,
  mintNodeId,
  mintRerouteId
} from '@/lib/litegraph/src/idAllocation'

describe('idAllocation has no collision avoidance against a concurrent external mint', () => {
  it('keeps colliding by design in sequential mode across a run of independent same-baseline local mints', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: 1, max: 20 }),
        (lastObservedId, mintCount) => {
          const frontend = createLGraphState()
          frontend.lastNodeId = lastObservedId
          const agent = createLGraphState()
          agent.lastNodeId = lastObservedId

          const frontendIds = Array.from({ length: mintCount }, () =>
            Number(mintNodeId(frontend, 'sequential', new Set()))
          )
          const agentIds = Array.from({ length: mintCount }, () =>
            Number(mintNodeId(agent, 'sequential', new Set()))
          )

          return frontendIds.every((id, index) => id === agentIds[index])
        }
      )
    )
  })
})

describe("mintNodeId's 'crdt-disjoint' mode never collides with a simulated agent-style mint", () => {
  const comfyCliMintId = (): fc.Arbitrary<bigint> =>
    fc
      .bigInt({ min: 0n, max: (1n << 52n) - 1n })
      .map((random) => AGENT_RESERVED_BIT | random)

  it('never lands on an id a simulated agent mint claims', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000 }),
        comfyCliMintId(),
        (lastNodeIdUnreadByThisMode, agentId) => {
          const frontend = createLGraphState()
          frontend.lastNodeId = lastNodeIdUnreadByThisMode

          const frontendMintedId = BigInt(
            mintNodeId(frontend, 'crdt-disjoint', new Set())
          )

          return frontendMintedId !== agentId
        }
      )
    )
  })

  it('keeps every id in a run of local mints disjoint from a batch of agent-style mints', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.array(comfyCliMintId(), { minLength: 1, maxLength: 20 }),
        (mintCount, agentIds) => {
          const frontend = createLGraphState()
          const frontendIds = Array.from({ length: mintCount }, () =>
            BigInt(mintNodeId(frontend, 'crdt-disjoint', new Set()))
          )
          const agentIdSet = new Set(agentIds)
          return frontendIds.every((id) => !agentIdSet.has(id))
        }
      )
    )
  })

  it('every crdt-disjoint mint has bit 40 clear, bit 41 set, and is a safe integer', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 50 }), (mintCount) => {
        const frontend = createLGraphState()
        const ids = Array.from({ length: mintCount }, () =>
          BigInt(mintNodeId(frontend, 'crdt-disjoint', new Set()))
        )

        return ids.every(
          (id) =>
            Number.isSafeInteger(Number(id)) &&
            (id & AGENT_RESERVED_BIT) === 0n &&
            (id & CRDT_DISJOINT_FLOOR) !== 0n
        )
      })
    )
  })

  it('never repeats an id across a run of local crdt-disjoint mints', () => {
    const frontend = createLGraphState()
    vi.spyOn(Math, 'random').mockReturnValue(0.25)
    const first = mintNodeId(frontend, 'crdt-disjoint', new Set())
    const second = mintNodeId(
      frontend,
      'crdt-disjoint',
      new Set([Number(first)])
    )

    expect(second).not.toBe(first)
    expect(BigInt(second) & AGENT_RESERVED_BIT).toBe(0n)
    expect(BigInt(second) & CRDT_DISJOINT_FLOOR).not.toBe(0n)
  })
})

describe('sequential minting survives a counter raised into the reserved mint range', () => {
  const reservedRangeHighWaterMark = (): fc.Arbitrary<number> =>
    fc.integer({
      min: Number(AGENT_RESERVED_BIT),
      max: Number.MAX_SAFE_INTEGER - 2
    })

  const minters = [
    {
      name: 'node',
      mint: (lastId: number, reserved: ReadonlySet<number>) => {
        const state = createLGraphState()
        state.lastNodeId = lastId
        return Number(mintNodeId(state, 'sequential', reserved))
      }
    },
    {
      name: 'link',
      mint: (lastId: number, reserved: ReadonlySet<number>) => {
        const state = createLGraphState()
        state.lastLinkId = toLinkId(lastId)
        return Number(mintLinkId(state, reserved))
      }
    },
    {
      name: 'group',
      mint: (lastId: number, reserved: ReadonlySet<number>) => {
        const state = createLGraphState()
        state.lastGroupId = lastId
        return Number(mintGroupId(state, reserved))
      }
    },
    {
      name: 'reroute',
      mint: (lastId: number, reserved: ReadonlySet<number>) => {
        const state = createLGraphState()
        state.lastRerouteId = toRerouteId(lastId)
        return Number(mintRerouteId(state, reserved))
      }
    }
  ] as const

  it.for(minters)('mints the final safe $name id', ({ mint }) => {
    expect(mint(Number.MAX_SAFE_INTEGER - 1, new Set())).toBe(
      Number.MAX_SAFE_INTEGER
    )
  })

  it('mints a node ID above any reserved-range high-water mark', () => {
    const mint = minters[0].mint
    fc.assert(
      fc.property(reservedRangeHighWaterMark(), (lastId) => {
        expect(mint(lastId, new Set())).toBe(lastId + 1)
      })
    )
  })

  it('recovers the next node ID when the successor is reserved', () => {
    const mint = minters[0].mint
    fc.assert(
      fc.property(reservedRangeHighWaterMark(), (lastId) => {
        expect(mint(lastId, new Set([lastId + 1]))).toBe(lastId + 2)
      })
    )
  })
})
