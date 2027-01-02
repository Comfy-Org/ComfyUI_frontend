import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'

export function useDeploymentSelection() {
  const pick = useDeploymentPickStore()
  return {
    get ready() {
      return (
        pick.state.phase === 'ready' &&
        !pick.state.pickRequired &&
        !pick.listingRefused &&
        !pick.awaitingProjectListing &&
        pick.noPickReason === null
      )
    },
    get target() {
      return pick.pickedDeployment?.status === 'ready'
        ? pick.pickedDeployment.deployment_id
        : null
    },
    get source() {
      return pick.pickSource
    },
    get defaultId() {
      return pick.defaultDeploymentId
    },
    get releaseId() {
      return pick.pickedDeployment?.release_id
    },
  }
}
