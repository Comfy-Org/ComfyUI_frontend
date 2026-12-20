import { defineStore } from 'pinia'

export const useCustomDeploymentOfferStore = defineStore(
  'customDeploymentOffer',
  () => {
    let offered = false

    function offerOnce(): boolean {
      if (offered) return false
      offered = true
      return true
    }

    function withdrawOffer(): void {
      offered = false
    }

    return { offerOnce, withdrawOffer }
  },
)
