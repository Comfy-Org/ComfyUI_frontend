import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type {
  DesktopHostAuthBridge,
  DesktopHostAuthState,
} from '@/platform/auth/desktopHost/desktopHostAuthBridge'
import {
  startDesktopHostSession,
  stopDesktopHostSession,
} from '@/platform/auth/desktopHost/desktopHostSession'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import { agentPartnerNodeToken } from './agentPartnerNodeToken'

vi.mock(import('@/composables/useFeatureFlags'))

const signedIn: DesktopHostAuthState = {
  status: 'signed_in',
  userId: 'host-a',
  workspaceId: 'ws-a',
}

async function startHostSession(
  state: DesktopHostAuthState,
  getPartnerNodeToken?: DesktopHostAuthBridge['getPartnerNodeToken'],
) {
  await startDesktopHostSession(
    fromPartial<DesktopHostAuthBridge>({
      getPartnerNodeToken,
      getState: async () => state,
      getWorkspaceToken: async () => 'host-oauth-token',
      onChanged: () => () => {},
    }),
  )
}

beforeEach(() => {
  vi.mocked(useFeatureFlags().flags).partnerNodeTokenEnabled = true
})

afterEach(() => {
  stopDesktopHostSession()
})

describe('agentPartnerNodeToken', () => {
  it("returns Desktop's token for the session workspace", async () => {
    const getPartnerNodeToken = vi.fn(async () => 'desktop-partner-node-token')
    await startHostSession(signedIn, getPartnerNodeToken)

    await expect(agentPartnerNodeToken()).resolves.toBe(
      'desktop-partner-node-token',
    )
    expect(getPartnerNodeToken).toHaveBeenCalledExactlyOnceWith('ws-a')
  })

  it("asks for the tab's active workspace over the session's", async () => {
    const getPartnerNodeToken = vi.fn(async () => 'team-token')
    await startHostSession(signedIn, getPartnerNodeToken)
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-team' })

    await expect(agentPartnerNodeToken()).resolves.toBe('team-token')
    expect(getPartnerNodeToken).toHaveBeenCalledExactlyOnceWith('ws-team')
  })

  it('returns nothing with the flag off', async () => {
    vi.mocked(useFeatureFlags().flags).partnerNodeTokenEnabled = false
    const getPartnerNodeToken = vi.fn(async () => 'desktop-partner-node-token')
    await startHostSession(signedIn, getPartnerNodeToken)

    await expect(agentPartnerNodeToken()).resolves.toBeUndefined()
    expect(getPartnerNodeToken).not.toHaveBeenCalled()
  })

  it('returns nothing without a Desktop session', async () => {
    await expect(agentPartnerNodeToken()).resolves.toBeUndefined()
  })

  it('stops waiting for Desktop when the request is aborted, before the timeout', async () => {
    await startHostSession(signedIn, () => new Promise<string | null>(() => {}))
    vi.useFakeTimers()
    try {
      const controller = new AbortController()
      let settled = false
      const token = agentPartnerNodeToken(controller.signal).finally(() => {
        settled = true
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(settled).toBe(false)

      controller.abort()
      await vi.advanceTimersByTimeAsync(0)

      expect(settled).toBe(true)
      await expect(token).resolves.toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not ask Desktop for an already aborted request', async () => {
    const getPartnerNodeToken = vi.fn(async () => 'desktop-partner-node-token')
    await startHostSession(signedIn, getPartnerNodeToken)

    await expect(
      agentPartnerNodeToken(AbortSignal.abort()),
    ).resolves.toBeUndefined()
    expect(getPartnerNodeToken).not.toHaveBeenCalled()
  })

  it.for([
    { name: 'Desktop has no token', read: async () => null },
    {
      name: 'Desktop fails to read it',
      read: async (): Promise<string | null> => {
        throw new Error('bridge gone')
      },
    },
    { name: 'the Desktop build cannot mint', read: undefined },
    {
      name: 'Desktop does not answer in time',
      read: () => new Promise<string | null>(() => {}),
    },
  ])('returns nothing when $name', async ({ read }) => {
    await startHostSession(signedIn, read)
    vi.useFakeTimers()
    try {
      const token = agentPartnerNodeToken()
      await vi.advanceTimersByTimeAsync(2_000)
      await expect(token).resolves.toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })
})
