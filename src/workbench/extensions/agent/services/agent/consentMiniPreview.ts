import { i18n } from '@/i18n'
import { AGENT_DOCS_URL } from '@/workbench/extensions/agent/agentDocs'
import {
  CONSENT_POSTER_SRC,
  CONSENT_VIDEO_SOURCES,
} from '@/workbench/extensions/agent/composables/agent/useAgentConsent'
import { useAgentConsentMiniStore } from '@/workbench/extensions/agent/stores/agent/agentConsentMiniStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

const PREVIEW_FLAG = 'agentConsentMini'
const ACCEPT_DELAY_MS = 600

/**
 * Dev only: shows the corner consent card on demand without touching the
 * saved consent. Open with `?agentConsentMini` in the URL, or call
 * `window.showAgentConsentMini()` from the console.
 */
export function showConsentMiniPreview(): void {
  const miniStore = useAgentConsentMiniStore()
  const panelStore = useAgentPanelStore()
  const { t } = i18n.global
  miniStore.close()
  let settled = false
  miniStore.show({
    props: {
      title: t('agent.consent.title'),
      paragraphs: [t('agent.consent.body1'), t('agent.consent.body2')],
      videoSources: CONSENT_VIDEO_SOURCES,
      posterSrc: CONSENT_POSTER_SRC,
      docsUrl: AGENT_DOCS_URL,
      requiresSignIn: false,
      accepting: false,
      error: '',
    },
    closable: true,
    onShown: () => {},
    onAccept: () => {
      if (settled) return
      miniStore.update({ accepting: true }, false)
      setTimeout(() => {
        settled = true
        miniStore.close()
        panelStore.open('automatic_consent')
      }, ACCEPT_DELAY_MS)
    },
    onReject: () => {
      settled = true
      miniStore.close()
    },
    onClose: () => {
      settled = true
    },
  })
}

export function registerConsentMiniPreview(): void {
  Object.assign(window, { showAgentConsentMini: showConsentMiniPreview })
  if (new URLSearchParams(window.location.search).has(PREVIEW_FLAG))
    setTimeout(showConsentMiniPreview, 1500)
}
