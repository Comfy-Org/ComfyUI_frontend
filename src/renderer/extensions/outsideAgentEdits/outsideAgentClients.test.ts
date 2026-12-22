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
    'shows a nameless client (%s) as "AI assistant"',
    (name) => {
      expect(resolveOutsideClient(name)).toEqual({
        kind: 'generic',
        label: 'AI assistant',
        icon: 'icon-[lucide--plug]',
      })
    },
  )

  it.for([
    'Zed',
    'Comfy Support',
    'a'.repeat(80),
    'cursorless',
    'my-claude-helper',
  ])('never shows an unlisted name (%s), only "AI assistant"', (name) => {
    expect(resolveOutsideClient(name)).toEqual({
      kind: 'generic',
      label: 'AI assistant',
      icon: 'icon-[lucide--plug]',
    })
  })

  it('keeps the listed short name for a listed client without a logo', () => {
    expect(resolveOutsideClient('amp-cli')).toEqual({
      kind: 'known',
      label: 'Amp',
      icon: 'icon-[lucide--plug]',
    })
  })
})
