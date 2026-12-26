import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LocationQuery } from 'vue-router'

import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import { useAgentPromptUrlLoader } from './useAgentPromptUrlLoader'

const preservedQueryMocks = vi.hoisted(() => ({
  clearPreservedQuery: vi.fn(),
  hydratePreservedQuery: vi.fn(),
  mergePreservedQueryIntoQuery: vi.fn(),
}))
vi.mock(
  import('@/platform/navigation/preservedQueryManager'),
  () => preservedQueryMocks,
)

const openAgentPanel = vi.hoisted(() => ({
  open: vi.fn(async (_prompt?: unknown) => true),
  source: undefined as string | undefined,
}))
vi.mock(
  import('@/workbench/extensions/agent/composables/agent/useOpenAgentPanel'),
  () => ({
    useOpenAgentPanel: ((source: string) => {
      openAgentPanel.source = source
      return { open: openAgentPanel.open }
    }) as never,
  }),
)

const mockRouteQuery = vi.hoisted<{ value: LocationQuery }>(() => ({
  value: {},
}))
const mockRouterReplace = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock<unknown>(import('vue-router'), () => ({
  useRoute: () => ({ query: mockRouteQuery.value }),
  useRouter: () => ({ replace: mockRouterReplace }),
}))

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('useAgentPromptUrlLoader', () => {
  let panel: ReturnType<typeof useAgentPanelStore>

  beforeEach(() => {
    panel = useAgentPanelStore()
    panel.enabled = false
    panel.gateSettled = false
    mockRouteQuery.value = {}
    preservedQueryMocks.mergePreservedQueryIntoQuery.mockReturnValue(null)
  })

  it('leaves the URL and the panel alone when no agent_prompt param is present', async () => {
    await useAgentPromptUrlLoader().loadAgentPromptFromUrl()

    expect(mockRouterReplace).not.toHaveBeenCalled()
    expect(openAgentPanel.open).not.toHaveBeenCalled()
  })

  it('strips the param, keeps the rest, and opens the panel with the words to send once the gate settles', async () => {
    panel.enabled = true
    mockRouteQuery.value = { agent_prompt: '  make a cat video  ', other: 'x' }

    await useAgentPromptUrlLoader().loadAgentPromptFromUrl()

    expect(mockRouterReplace).toHaveBeenCalledWith({ query: { other: 'x' } })
    expect(preservedQueryMocks.clearPreservedQuery).toHaveBeenCalledWith(
      'agent_prompt',
    )
    expect(openAgentPanel.open).not.toHaveBeenCalled()

    panel.gateSettled = true
    await settled()

    expect(openAgentPanel.source).toBe('deep_link')
    expect(openAgentPanel.open).toHaveBeenCalledExactlyOnceWith(
      'make a cat video',
    )
  })

  it('reads the prompt stashed across the sign-in redirect', async () => {
    panel.enabled = true
    panel.gateSettled = true
    preservedQueryMocks.mergePreservedQueryIntoQuery.mockReturnValue({
      agent_prompt: 'upscale my photo',
    })

    await useAgentPromptUrlLoader().loadAgentPromptFromUrl()
    await settled()

    expect(preservedQueryMocks.hydratePreservedQuery).toHaveBeenCalledWith(
      'agent_prompt',
    )
    expect(openAgentPanel.open).toHaveBeenCalledExactlyOnceWith(
      'upscale my photo',
    )
  })

  it('cuts a long prompt to the limit without splitting a character', async () => {
    panel.enabled = true
    panel.gateSettled = true
    mockRouteQuery.value = { agent_prompt: `${'a'.repeat(1999)}😀tail` }

    await useAgentPromptUrlLoader().loadAgentPromptFromUrl()
    await settled()

    expect(openAgentPanel.open).toHaveBeenCalledExactlyOnceWith(
      'a'.repeat(1999),
    )
  })

  it.for([
    ['blank', '   '],
    ['repeated', ['one', 'two']],
    ['valueless', null],
  ])('strips a %s prompt without opening the panel', async ([_name, value]) => {
    panel.enabled = true
    panel.gateSettled = true
    mockRouteQuery.value = { agent_prompt: value }

    await useAgentPromptUrlLoader().loadAgentPromptFromUrl()
    await settled()

    expect(mockRouterReplace).toHaveBeenCalledWith({ query: {} })
    expect(openAgentPanel.open).not.toHaveBeenCalled()
  })

  it('does not open the panel when the agent is unavailable to this account', async () => {
    panel.gateSettled = true
    mockRouteQuery.value = { agent_prompt: 'make a cat video' }

    await useAgentPromptUrlLoader().loadAgentPromptFromUrl()
    await settled()

    expect(mockRouterReplace).toHaveBeenCalledWith({ query: {} })
    expect(openAgentPanel.open).not.toHaveBeenCalled()
  })
})
