import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'

/**
 * Requests other surfaces make of the errors tab: reveal it, focus one node's
 * errors, or open the details of specific error groups. GraphView answers each
 * reveal; the errors tab consumes and clears the other requests.
 */
export const useErrorsTabRequestStore = defineStore('errorsTabRequest', () => {
  const focusedNodeId = ref<string | null>(null)
  const detailsRequest = shallowRef<readonly string[] | null>(null)
  const revealRequests = ref(0)

  function requestReveal() {
    revealRequests.value++
  }

  function focusNode(graphNodeId: string) {
    focusedNodeId.value = graphNodeId
  }

  function clearFocusedNode() {
    focusedNodeId.value = null
  }

  function requestDetails(groupKeys: readonly string[]) {
    detailsRequest.value = [...groupKeys]
  }

  function clearDetailsRequest() {
    detailsRequest.value = null
  }

  function clearRequests() {
    clearFocusedNode()
    clearDetailsRequest()
  }

  return {
    revealRequests,
    requestReveal,
    focusedNodeId,
    detailsRequest,
    focusNode,
    clearFocusedNode,
    requestDetails,
    clearDetailsRequest,
    clearRequests
  }
})
