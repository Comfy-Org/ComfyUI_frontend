import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'

export const useErrorsTabRequestStore = defineStore('errorsTabRequest', () => {
  const focusedNodeId = ref<string | null>(null)
  const detailsRequest = shallowRef<readonly string[] | null>(null)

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
    focusedNodeId,
    detailsRequest,
    focusNode,
    clearFocusedNode,
    requestDetails,
    clearDetailsRequest,
    clearRequests,
  }
})
