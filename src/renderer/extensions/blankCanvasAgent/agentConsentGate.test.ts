import { describe, expect, it, vi } from 'vitest'

import { runWithAgentConsent } from './agentConsentGate'

describe('runWithAgentConsent', () => {
  it('runs straight away for a user who already consented', async () => {
    const onAccept = vi.fn()
    const withConsent = vi.fn()

    await runWithAgentConsent(
      { enabled: true, accepted: true, withConsent },
      onAccept
    )

    expect(onAccept).toHaveBeenCalledOnce()
    expect(withConsent).not.toHaveBeenCalled()
  })

  it('runs after the user accepts the consent dialog', async () => {
    const onAccept = vi.fn()

    await runWithAgentConsent(
      {
        enabled: true,
        accepted: false,
        withConsent: async (accept) => accept()
      },
      onAccept
    )

    expect(onAccept).toHaveBeenCalledOnce()
  })

  it('does nothing when the user declines', async () => {
    const onAccept = vi.fn()

    await runWithAgentConsent(
      { enabled: true, accepted: false, withConsent: async () => {} },
      onAccept
    )

    expect(onAccept).not.toHaveBeenCalled()
  })

  it('does nothing while the agent is off', async () => {
    const onAccept = vi.fn()
    const withConsent = vi.fn()

    await runWithAgentConsent(
      { enabled: false, accepted: true, withConsent },
      onAccept
    )

    expect(onAccept).not.toHaveBeenCalled()
    expect(withConsent).not.toHaveBeenCalled()
  })
})
