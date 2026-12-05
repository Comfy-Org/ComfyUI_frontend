import { afterEach, describe, expect, it, vi } from 'vitest'

import { reportError } from '@comfyorg/telemetry/reportError'

import {
  automaticActivationVisitsComplete,
  claimAutomaticActivationVisit,
  endAutomaticActivationVisits
} from './automaticPanelOpens'

vi.mock(import('@comfyorg/telemetry/reportError'))

describe('endAutomaticActivationVisits', () => {
  afterEach(() => {
    localStorage.clear()
  })

  it('ends the automatic opens', () => {
    localStorage.setItem('Comfy.AgentPanel.activationVisits', '1')

    endAutomaticActivationVisits()

    expect(automaticActivationVisitsComplete()).toBe(true)
    expect(claimAutomaticActivationVisit()).toBe(false)
    expect(localStorage.getItem('Comfy.AgentPanel.activationVisits')).toBe('1')
  })

  it('reports the storage error once when the answer cannot be saved', () => {
    const denied = new DOMException('denied', 'SecurityError')
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw denied
    })

    endAutomaticActivationVisits()
    endAutomaticActivationVisits()

    expect(reportError).toHaveBeenCalledExactlyOnceWith(denied, {
      surface: 'agent',
      errorType: 'agent_panel_auto_open_end_not_saved'
    })
  })
})
