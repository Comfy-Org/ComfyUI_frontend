import { describe, expect, it } from 'vitest'

import { resolveOutsideClient } from './outsideAgentClients'

describe('resolveOutsideClient', () => {
  it.for([
    ['claude-code', 'Claude Code'],
    ['Anthropic/ClaudeAI', 'Claude'],
    ['claude-ai', 'Claude'],
    ['Cursor', 'Cursor'],
    ['cursor-vscode', 'Cursor'],
    ['codex-mcp-client', 'Codex'],
    ['openai-mcp (Codex)', 'Codex'],
    ['openai-mcp/1.0.0', 'ChatGPT'],
    ['grok-cli', 'Grok'],
    ['copilot-cli', 'Copilot'],
    ['claude-code (via mcp-remote 0.1.2)', 'Claude Code'],
  ])('gives %s its own name', ([name, label]) => {
    expect(resolveOutsideClient(name)).toMatchObject({ kind: 'known', label })
  })

  it.for([undefined, null, '', '   ', 'mcp', 'mcp/1.0'])(
    'shows a nameless client (%s) as an AI assistant',
    (name) => {
      expect(resolveOutsideClient(name)).toEqual({
        kind: 'generic',
        label: 'AI assistant',
        icon: 'icon-[lucide--plug]',
      })
    },
  )

  it('shows an unknown client with the generic icon and its own name', () => {
    expect(resolveOutsideClient('Zed')).toEqual({
      kind: 'generic',
      label: 'Zed',
      icon: 'icon-[lucide--plug]',
    })
  })

  it('does not take a known logo from a lookalike name', () => {
    expect(resolveOutsideClient('cursorless')).toMatchObject({
      kind: 'generic',
    })
    expect(resolveOutsideClient('my-claude-helper')).toMatchObject({
      kind: 'generic',
    })
  })

  it('cuts a long unknown name', () => {
    const { label } = resolveOutsideClient('a'.repeat(80))
    expect(label).toHaveLength(24)
    expect(label.endsWith('…')).toBe(true)
  })
})
