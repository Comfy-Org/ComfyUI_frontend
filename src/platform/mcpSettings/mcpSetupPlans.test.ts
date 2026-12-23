import { describe, expect, it } from 'vitest'

import en from '@/locales/en/main.json'
import { MCP_ASSISTANTS } from '@/platform/mcpSettings/mcpAssistants'
import type { McpAssistantId } from '@/platform/mcpSettings/mcpAssistants'
import {
  CLAUDE_CODE_MCP_REMOVE,
  CLAUDE_CODE_PLUGIN_UNINSTALL,
  getMcpSetupPlan,
  MCP_TARGETS,
} from '@/platform/mcpSettings/mcpSetupPlans'
import type { McpTargets } from '@/platform/mcpSettings/mcpSetupPlans'

function message(key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      en,
    )
}

function codes(id: McpAssistantId, targets: McpTargets) {
  return getMcpSetupPlan(id, targets).steps.flatMap((s) =>
    s.code ? [s.code] : [],
  )
}

describe('getMcpSetupPlan', () => {
  it.each(['claude', 'other'] as const)(
    'adds %s to Comfy Cloud by its server address, inside a step',
    (id) => {
      const { steps } = getMcpSetupPlan(id, 'cloud')
      expect(codes(id, 'cloud')).toEqual([])
      expect(steps.filter((s) => s.address)).toHaveLength(1)
    },
  )

  it('gives every step text that exists', () => {
    for (const { id } of MCP_ASSISTANTS)
      for (const targets of MCP_TARGETS)
        for (const step of getMcpSetupPlan(id, targets).steps)
          expect(typeof message(step.key)).toBe('string')
  })

  it('gives Cursor on Comfy Cloud a config with a key placeholder, never a key', () => {
    const [config] = codes('cursor', 'cloud')
    expect(config.event).toBe('copy_config')
    expect(config.code).toContain('${env:COMFY_API_KEY}')
  })

  it('links the API key from inside the Cursor key step', () => {
    const step = getMcpSetupPlan('cursor', 'cloud').steps.find((s) => s.link)
    expect(step).toMatchObject({ link: { event: 'create_api_key' } })
  })

  it('labels which Claude steps on both are Local and which are Comfy Cloud', () => {
    const { steps } = getMcpSetupPlan('claude', 'both')
    expect(steps.map((s) => s.scope)).toEqual([
      'local',
      'local',
      'local',
      'cloud',
      'cloud',
      'cloud',
    ])
    expect(steps[1].code?.event).toBe('copy_config')
    expect(steps[4].address).toBe(true)
  })

  it('gives Claude Code on both a terminal command, then the plugin commands', () => {
    const { steps } = getMcpSetupPlan('claudeCode', 'both')
    expect(steps.map((s) => s.scope)).toEqual([
      'local',
      'cloud',
      'cloud',
      'cloud',
    ])
    expect(steps[0].code?.code).toContain('claude mcp add comfy-mcp')
    expect(steps[1].code?.code).toContain('/plugin install comfy-cloud')
  })

  it('leaves scope off when the list has only one kind of step', () => {
    for (const { id } of MCP_ASSISTANTS)
      for (const targets of ['local', 'cloud'] as const)
        for (const step of getMcpSetupPlan(id, targets).steps)
          expect(step.scope).toBeUndefined()
  })

  it('shares one Cursor config for both and names Comfy Cloud in its key step', () => {
    const { steps } = getMcpSetupPlan('cursor', 'both')
    expect(steps.every((s) => s.scope === undefined)).toBe(true)
    expect(steps[1].key).toBe('mcpSettings.step.cursorKeyBoth')
  })

  it.each([
    ['claude', 'cloud', true],
    ['claude', 'both', true],
    ['claude', 'local', false],
    ['chatgpt', 'cloud', true],
    ['chatgpt', 'both', true],
    ['chatgpt', 'local', false],
    ['cursor', 'cloud', false],
    ['claudeCode', 'cloud', false],
    ['other', 'cloud', false],
  ] as const)('%s on %s has an add button: %s', (id, targets, has) => {
    expect(!!getMcpSetupPlan(id, targets).action).toBe(has)
  })

  it('has no setup for ChatGPT on Local only', () => {
    expect(getMcpSetupPlan('chatgpt', 'local').steps).toEqual([])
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
      const config = JSON.parse(codes('cursor', 'both')[0].code)
      expect(Object.keys(config.mcpServers).sort()).toEqual([
        'comfy-cloud',
        'comfy-mcp',
      ])
      const [add] = codes('claudeCode', 'local')
      expect(add.code).toContain('claude mcp add comfy-mcp')
      expect(CLAUDE_CODE_MCP_REMOVE).toBe('claude mcp remove comfy-mcp')
      const [plugin] = codes('claudeCode', 'cloud')
      expect(plugin.code).toContain('/plugin install comfy-cloud@comfy-skills')
      expect(CLAUDE_CODE_PLUGIN_UNINSTALL).toBe(
        'claude plugin uninstall comfy-cloud@comfy-skills',
      )
    })
  })
})
