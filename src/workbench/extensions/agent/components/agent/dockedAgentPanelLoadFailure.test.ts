import { render, screen } from '@testing-library/vue'
import { createI18n } from 'vue-i18n'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { reportError } from '@comfyorg/telemetry/reportError'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import DockedAgentPanel from './DockedAgentPanel.vue'

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@/workbench/extensions/agent/AgentPanelRoot.vue'), () => {
  throw new Error('agent panel chunk failed to load')
})

describe('DockedAgentPanel chunk-load failure', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(reportError).mockClear()
  })

  it('reports the failure and shows the error state when the chunk cannot load', async () => {
    const store = useAgentPanelStore()
    store.enabled = true
    store.consentAccepted = true
    store.isOpen = true
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: enMessages }
    })
    const silenceRethrownLoaderErrorThatReachesAppHandlerByDesign = () => {}
    render(DockedAgentPanel, {
      global: {
        plugins: [i18n],
        config: {
          errorHandler: silenceRethrownLoaderErrorThatReachesAppHandlerByDesign
        }
      }
    })

    await screen.findByText('The agent panel failed to load.')
    screen.getByRole('complementary', { name: 'Comfy Agent' })
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'agent_panel_load_failure'
    })
  })
})
