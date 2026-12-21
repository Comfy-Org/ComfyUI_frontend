import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'

import type { ConsentCardError } from '@/workbench/extensions/agent/types/consentCardError'

export interface ConsentMiniCardProps {
  title: string
  paragraphs: string[]
  videoSources: { src: string; type: string }[]
  posterSrc: string
  docsUrl: string
  requiresSignIn: boolean
  accepting: boolean
  error: ConsentCardError | ''
}

interface ConsentMiniOffer {
  props: ConsentMiniCardProps
  closable: boolean
  onShown: () => void
  onAccept: () => void
  onReject: () => void
  onClose: () => void
}

/**
 * Holds the automatic consent offer when it shows as the corner card on the
 * canvas instead of the modal dialog. No scrim, and the panel stays closed
 * until the user accepts.
 */
export const useAgentConsentMiniStore = defineStore('agentConsentMini', () => {
  const offer = shallowRef<ConsentMiniOffer | null>(null)
  const isOpen = computed(() => offer.value !== null)

  function show(next: ConsentMiniOffer): void {
    offer.value = next
  }

  function update(
    props: Partial<ConsentMiniCardProps>,
    closable?: boolean,
  ): void {
    const current = offer.value
    if (!current) return
    offer.value = {
      ...current,
      props: { ...current.props, ...props },
      closable: closable ?? current.closable,
    }
  }

  /** Closes the card, telling the offer it was dismissed if it hadn't settled. */
  function close(): void {
    const current = offer.value
    if (!current) return
    offer.value = null
    current.onClose()
  }

  return { offer, isOpen, show, update, close }
})
