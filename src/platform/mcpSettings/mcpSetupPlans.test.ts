import { describe, expect, it } from 'vitest'

import { getMcpSetupPlan } from '@/platform/mcpSettings/mcpSetupPlans'

describe('getMcpSetupPlan', () => {
  it.each(['claude', 'chatgpt', 'other'] as const)(
    'adds %s to Comfy Cloud by its server address alone',
    (id) => {
      const plan = getMcpSetupPlan(id, 'cloud')
      expect(plan.blocks).toEqual([])
      expect(plan.address).toEqual({})
    },
  )

  it('gives Cursor on Comfy Cloud a config with a key placeholder, never a key', () => {
    const plan = getMcpSetupPlan('cursor', 'cloud')
    expect(plan.blocks).toHaveLength(1)
    expect(plan.blocks[0].event).toBe('copy_config')
    expect(plan.blocks[0].code).toContain('${env:COMFY_API_KEY}')
  })

  it('links the API key from inside the Cursor key step', () => {
    const step = getMcpSetupPlan('cursor', 'cloud').steps.find(
      (s) => typeof s !== 'string',
    )
    expect(step).toMatchObject({ link: { event: 'create_api_key' } })
  })

  it('puts the local config first and the Cloud address after it for Claude on both', () => {
    const plan = getMcpSetupPlan('claude', 'both')
    expect(plan.blocks.map((b) => b.event)).toEqual(['copy_config'])
    expect(plan.address).toBeDefined()
  })

  it('gives Claude Code on both a terminal command, then the plugin commands', () => {
    const plan = getMcpSetupPlan('claudeCode', 'both')
    expect(plan.blocks).toHaveLength(2)
    expect(plan.blocks[1].code).toContain('/plugin install comfy-cloud')
  })

  it('has no setup for ChatGPT on Local only', () => {
    const plan = getMcpSetupPlan('chatgpt', 'local')
    expect(plan.blocks).toEqual([])
    expect(plan.steps).toEqual([])
    expect(plan.address).toBeUndefined()
  })
})
