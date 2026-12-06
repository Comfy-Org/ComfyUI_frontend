import axios from 'axios'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { z } from 'zod'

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

type NodeSearchCuration = z.infer<typeof zNodeSearchCuration>

function normalizeQuery(query: string): string {
  return query.trim().toLocaleLowerCase().replace(/\s+/g, ' ')
}

export const useNodeSearchCurationStore = defineStore(
  'nodeSearchCuration',
  () => {
    const curation = ref<NodeSearchCuration>({ nodes: {}, pins: [] })
    const isLoaded = ref(false)

    function setCuration(raw: unknown) {
      curation.value = zNodeSearchCuration.parse(raw)
    }

    async function loadNodeSearchCuration() {
      if (isLoaded.value) return
      try {
        const response = await axios.get('assets/node-search-curation.json')
        setCuration(response.data)
        isLoaded.value = true
      } catch (error) {
        console.error('Error loading node search curation:', error)
      }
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

    return {
      isLoaded,
      setCuration,
      loadNodeSearchCuration,
      getTierShift,
      getPinnedNodeNames
    }
  }
)
