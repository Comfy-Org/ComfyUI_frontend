import { defineStore } from 'pinia'
import { ref } from 'vue'
import { z } from 'zod'

import shippedCuration from './nodeSearchCuration.json' with { type: 'json' }

const MAX_TIER_SHIFT = 3

const zNodeSearchCuration = z.object({
  nodes: z
    .record(
      z.string(),
      z.object({
        tierShift: z.number().int().min(-MAX_TIER_SHIFT).max(MAX_TIER_SHIFT)
      })
    )
    .default({}),
  pins: z
    .array(
      z.object({
        query: z.string().min(1),
        nodes: z.array(z.string()).min(1)
      })
    )
    .default([])
})

function normalizeQuery(query: string): string {
  return query.trim().toLocaleLowerCase().replace(/\s+/g, ' ')
}

export const useNodeSearchCurationStore = defineStore(
  'nodeSearchCuration',
  () => {
    const curation = ref(zNodeSearchCuration.parse(shippedCuration))

    function setCuration(raw: unknown) {
      curation.value = zNodeSearchCuration.parse(raw)
    }

    function getTierShift(nodeName: string): number {
      return Object.hasOwn(curation.value.nodes, nodeName)
        ? curation.value.nodes[nodeName].tierShift
        : 0
    }

    function getPinnedNodeNames(query: string): string[] {
      const normalized = normalizeQuery(query)
      if (!normalized) return []
      return curation.value.pins
        .filter((pin) => normalizeQuery(pin.query) === normalized)
        .flatMap((pin) => pin.nodes)
    }

    return { setCuration, getTierShift, getPinnedNodeNames }
  }
)
