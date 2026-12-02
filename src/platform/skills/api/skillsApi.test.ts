import { describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'

import {
  isLoopbackOnlyRefusal,
  listSkillPacks,
  skillPacksReporting,
  SkillPacksApiError
} from './skillsApi'

vi.mock(import('@/scripts/api'))

describe('skill pack error responses', () => {
  it('keeps the loopback-only refusal code and keeps it out of Sentry', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      Response.json(
        {
          error: "The agent only answers ComfyUI's own page on this computer.",
          code: 'agent_loopback_only'
        },
        { status: 403 }
      )
    )

    const error = await listSkillPacks().catch((e: unknown) => e)
    expect(error).toMatchObject({ status: 403, code: 'agent_loopback_only' })
    expect(isLoopbackOnlyRefusal(error)).toBe(true)
    expect(skillPacksReporting(error)).toEqual({ sentryMode: 'never' })
  })

  it('still reports other 403s to Sentry', () => {
    const error = new SkillPacksApiError('Forbidden', 403)
    expect(isLoopbackOnlyRefusal(error)).toBe(false)
    expect(skillPacksReporting(error)).toEqual({})
  })

  it('preserves plain-text proxy failure messages', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      new Response('Upstream service unavailable', { status: 502 })
    )

    await expect(listSkillPacks()).rejects.toMatchObject({
      name: 'SkillPacksApiError',
      status: 502,
      message: 'Upstream service unavailable'
    })
  })

  it.for([
    {
      status: 400,
      body: { error: 'Instructions are required' },
      message: 'Instructions are required'
    },
    {
      status: 409,
      body: { error: 'Total size exceeds the configured budget' },
      message: 'Total size exceeds the configured budget'
    },
    {
      status: 404,
      body: { code: 'NOT_FOUND', message: 'Skills are unavailable' },
      message: 'Skills are unavailable'
    },
    {
      status: 404,
      body: { error: 'NOT_FOUND', message: 'Skills are unavailable' },
      message: 'Skills are unavailable'
    }
  ])('preserves HTTP $status and the corrective message', async (testCase) => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      Response.json(testCase.body, { status: testCase.status })
    )

    await expect(listSkillPacks()).rejects.toMatchObject({
      name: 'SkillPacksApiError',
      status: testCase.status,
      message: testCase.message
    })
  })
})
