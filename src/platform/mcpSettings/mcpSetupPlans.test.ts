import { describe, expect, it } from 'vitest'

import en from '@/locales/en/main.json'
import { MCP_ASSISTANTS } from '@/platform/mcpSettings/mcpAssistants'
import {
  CLAUDE_CODE_MCP_REMOVE,
  CLAUDE_CODE_PLUGIN_UNINSTALL,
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

  describe('disconnect', () => {
    const cases = MCP_ASSISTANTS.flatMap(({ id }) =>
      MCP_TARGETS.map((targets) => [id, targets] as const),
    )

    it.each(cases)(
      '%s on %s has text whose names are all filled',
      (id, targets) => {
        const { disconnect } = getMcpSetupPlan(id, targets)
        if (id === 'chatgpt' && targets === 'local') {
          expect(disconnect).toBeUndefined()
          return
        }
        expect(disconnect).toBeDefined()
        expect(
          disconnect!.lines.length + disconnect!.blocks.length,
        ).toBeGreaterThan(0)
        for (const line of disconnect!.lines) {
          const text = message(line.key)
          expect(typeof text).toBe('string')
          const names = [...(text as string).matchAll(/\{(\w+)\}/g)].map(
            (m) => m[1],
          )
          for (const name of names) expect(line.code[name]).toBeTruthy()
        }
        for (const block of disconnect!.blocks) {
          expect(typeof message(block.labelKey!)).toBe('string')
          expect(block.event).toBe('copy_disconnect_command')
        }
      },
    )

    it.each([
      ['claude', 'cloud', ['claude.cloud']],
      ['claude', 'local', ['claude.local']],
      ['claude', 'both', ['claude.cloud', 'claude.local']],
      ['cursor', 'both', ['cursor.both']],
      ['chatgpt', 'cloud', ['chatgpt']],
      ['other', 'local', ['other']],
    ] as const)('%s on %s shows %j', (id, targets, keys) => {
      expect(
        getMcpSetupPlan(id, targets).disconnect?.lines.map((l) => l.key),
      ).toEqual(keys.map((k) => `mcpSettings.disconnect.${k}`))
    })

    it.each([
      ['local', [CLAUDE_CODE_MCP_REMOVE]],
      ['cloud', [CLAUDE_CODE_PLUGIN_UNINSTALL]],
      ['both', [CLAUDE_CODE_MCP_REMOVE, CLAUDE_CODE_PLUGIN_UNINSTALL]],
    ] as const)(
      'gives Claude Code on %s its terminal commands',
      (targets, codes) => {
        const { disconnect } = getMcpSetupPlan('claudeCode', targets)
        expect(disconnect?.lines).toEqual([])
        expect(disconnect?.blocks.map((b) => b.code)).toEqual(codes)
      },
    )

    it('removes the same servers the setup snippets create', () => {
      const config = JSON.parse(
        getMcpSetupPlan('cursor', 'both').blocks[0].code,
      )
      expect(Object.keys(config.mcpServers).sort()).toEqual([
        'comfy-cloud',
        'comfy-mcp',
      ])
      const [add] = getMcpSetupPlan('claudeCode', 'local').blocks
      expect(add.code).toContain('claude mcp add comfy-mcp')
      expect(CLAUDE_CODE_MCP_REMOVE).toBe('claude mcp remove comfy-mcp')
      const [plugin] = getMcpSetupPlan('claudeCode', 'cloud').blocks
      expect(plugin.code).toContain('/plugin install comfy-cloud@comfy-skills')
      expect(CLAUDE_CODE_PLUGIN_UNINSTALL).toBe(
        'claude plugin uninstall comfy-cloud@comfy-skills',
      )
    })
  })
})
