import { afterEach, describe, expect, it, vi } from 'vitest'

import { reportError } from '@comfyorg/telemetry/reportError'

import {
  automaticActivationVisitsComplete,
  endAutomaticActivationVisits
} from './automaticPanelOpens'

vi.mock(import('@comfyorg/telemetry/reportError'))

describe('endAutomaticActivationVisits', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('ends the automatic opens', () => {
    localStorage.setItem('Comfy.AgentPanel.activationVisits', '1')

    expect(endAutomaticActivationVisits()).toBe(true)
    expect(automaticActivationVisitsComplete()).toBe(true)
  })

  it('reports once and returns false when the answer cannot be saved', () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('denied')
    })

    expect(endAutomaticActivationVisits()).toBe(false)
    expect(endAutomaticActivationVisits()).toBe(false)
    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'agent_panel_auto_open_end_not_saved'
    })
  })
})
