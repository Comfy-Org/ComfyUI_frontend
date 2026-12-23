import { describe, expect, it } from 'vitest'

import en from '@/locales/en/main.json'
import { MCP_ASSISTANTS } from '@/platform/mcpSettings/mcpAssistants'
import {
  getMcpSetupPlan,
  MCP_TARGETS,
} from '@/platform/mcpSettings/mcpSetupPlans'

function message(key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      en,
    )
}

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

  describe('disconnect line', () => {
    const cases = MCP_ASSISTANTS.flatMap(({ id }) =>
      MCP_TARGETS.map((targets) => [id, targets] as const),
    )

    it.each(cases)(
      '%s on %s points at a message whose names are all filled',
      (id, targets) => {
        const { disconnect } = getMcpSetupPlan(id, targets)
        if (id === 'chatgpt' && targets === 'local') {
          expect(disconnect).toBeUndefined()
          return
        }
        expect(disconnect).toBeDefined()
        const text = message(disconnect!.key)
        expect(typeof text).toBe('string')
        const names = [...(text as string).matchAll(/\{(\w+)\}/g)].map(
          (m) => m[1],
        )
        for (const name of names) expect(disconnect!.code[name]).toBeTruthy()
      },
    )

    it.each([
      ['claude', 'cloud', 'mcpSettings.disconnect.claude.cloud'],
      ['claudeCode', 'both', 'mcpSettings.disconnect.claudeCode.both'],
      ['cursor', 'local', 'mcpSettings.disconnect.cursor.local'],
      ['chatgpt', 'both', 'mcpSettings.disconnect.chatgpt'],
      ['other', 'cloud', 'mcpSettings.disconnect.other'],
    ] as const)('%s on %s uses %s', (id, targets, key) => {
      expect(getMcpSetupPlan(id, targets).disconnect?.key).toBe(key)
    })

    it('names the same servers the setup snippets create', () => {
      const { code } = getMcpSetupPlan('cursor', 'both').disconnect!
      const config = JSON.parse(
        getMcpSetupPlan('cursor', 'both').blocks[0].code,
      )
      expect(Object.keys(config.mcpServers).sort()).toEqual(
        [code.local, code.cloud].sort(),
      )
      const [command] = getMcpSetupPlan('claudeCode', 'local').blocks
      expect(command.code).toContain(`claude mcp add ${code.local}`)
      expect(code.command).toBe(`claude mcp remove ${code.local}`)
      const [plugin] = getMcpSetupPlan('claudeCode', 'cloud').blocks
      expect(plugin.code).toContain(`/plugin install ${code.cloud}@`)
    })
  })
})
