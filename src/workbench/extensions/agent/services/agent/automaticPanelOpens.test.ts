import { afterEach, describe, expect, it, vi } from 'vitest'

import { reportError } from '@comfyorg/telemetry/reportError'

import {
  automaticActivationVisitsComplete,
  claimAutomaticActivationVisit,
  endAutomaticActivationVisits,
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

  it('changes the marker on every close, including after a legacy close', () => {
    const storageKey = 'Comfy.AgentPanel.autoOpenEnded'
    localStorage.setItem(storageKey, 'true')

    endAutomaticActivationVisits()
    const firstClose = localStorage.getItem(storageKey)
    expect(firstClose).not.toBeNull()
    expect(firstClose).not.toBe('true')

    endAutomaticActivationVisits()
    expect(localStorage.getItem(storageKey)).not.toBe(firstClose)
    expect(automaticActivationVisitsComplete()).toBe(true)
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
      errorType: 'agent_panel_auto_open_end_not_saved',
    })
  })
})
