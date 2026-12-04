import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { i18n } from '@/i18n'
import {
  focusRequest,
  resetChats
} from '@/workbench/extensions/agent/proto/des1270'
import {
  askActor,
  holdLead,
  orchestrate,
  subtasksOf
} from '@/workbench/extensions/agent/proto/des1270Orchestra'

import CanvasAgentRoster from './CanvasAgentRoster.vue'

const NODES = [
  { id: '3', title: 'KSampler', type: 'KSampler' },
  { id: '8', title: 'VAE Decode', type: 'VAEDecode' },
  { id: '6', title: 'Prompt', type: 'CLIPTextEncode' }
]

describe('CanvasAgentRoster', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetChats()
  })

  it('lists the subagent that needs you first, counts them, and locates one on the canvas', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const lead = orchestrate('doc:a', 'Make it sharper', NODES)!
    holdLead(lead.id)
    askActor(subtasksOf(lead.id)[1].id)
    const { emitted } = render(CanvasAgentRoster, {
      props: { leadId: lead.id },
      global: { plugins: [i18n] }
    })

    const rows = within(screen.getByRole('list', { name: 'Subagents' }))
      .getAllByRole('listitem')
      .map((row) => row.textContent)
    expect(rows[0]).toContain('Milo · Swap upscaler')
    expect(rows[0]).toContain('Needs you')
    expect(screen.getByText('1 needs you · 2 working')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: "Show Ada's nodes" }))
    await user.click(screen.getByRole('button', { name: /Swap upscaler/ }))

    expect(focusRequest.value).toEqual(['3'])
    expect(emitted('select')).toEqual([[subtasksOf(lead.id)[0].id]])
  })
})
