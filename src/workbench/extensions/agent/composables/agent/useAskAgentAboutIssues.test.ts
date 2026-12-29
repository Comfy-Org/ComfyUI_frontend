import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import { createMockLoadedWorkflow } from '@/utils/__tests__/litegraphTestUtils'
import type { useAgentConsent } from '@/workbench/extensions/agent/composables/agent/useAgentConsent'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import { useAskAgentAboutIssues } from './useAskAgentAboutIssues'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@comfyorg/telemetry/reportError'))

const consent = vi.hoisted(() => ({
  withConsent: vi.fn<ReturnType<typeof useAgentConsent>['withConsent']>(),
}))

vi.mock(
  import('@/workbench/extensions/agent/composables/agent/useAgentConsent'),
  () => ({
    useAgentConsent: () => ({
      accepted: computed(() => true),
      isChecking: computed(() => false),
      withConsent: consent.withConsent,
      resumeAcceptAfterReload: vi.fn(() => Promise.resolve()),
    }),
  }),
)

const CONTEXT: AgentErrorContext = {
  scope: 'card',
  count: 1,
  label: 'Missing media',
  severity: 'warning',
  problems: [{ category: 'missing_media', message: 'image missing' }],
}

describe('useAskAgentAboutIssues', () => {
  beforeEach(() => {
    consent.withConsent.mockImplementation(async (_trigger, onAccept) => {
      onAccept()
    })
  })

  it('opens the chat and attaches the context without sending', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT)

    expect(panel.isOpen).toBe(true)
    expect(panel.view).toEqual({ screen: 'chat' })
    expect(panel.pendingErrorContext).toMatchObject(CONTEXT)
  })

  it('routes an issues ask through the workflow issues entry point so it pre-fills', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT)

    expect(panel.pendingErrorContext).toMatchObject({
      ...CONTEXT,
      entryPoint: 'workflow_issues',
    })
  })

  it('leaves the skills screen so the attached context is visible', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    panel.open('topbar_button')
    panel.view = { screen: 'skills' }
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT)

    expect(panel.view).toEqual({ screen: 'chat' })
    expect(panel.pendingErrorContext).toMatchObject(CONTEXT)
  })

  it.for([
    { name: 'an issues ask', context: CONTEXT, source: 'error_context' },
    {
      name: 'an entry point ask',
      context: buildEntryPointContext('job_failure', {
        label: 'Failed job',
        problems: [{ message: 'boom' }],
      }),
      source: 'job_failure',
    },
  ])('logs $name as opened from its source', async ({ context, source }) => {
    const trackAgentPanelOpened = vi.fn()
    vi.mocked(useTelemetry).mockReturnValue(
      fromPartial({ trackAgentPanelOpened }),
    )
    const panel = useAgentPanelStore()
    panel.enabled = true
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(context)

    expect(trackAgentPanelOpened).toHaveBeenCalledWith({
      source,
      auth_state: 'signed_out',
    })
  })

  it('does nothing when the agent is unavailable', async () => {
    const panel = useAgentPanelStore()
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT)

    expect(consent.withConsent).not.toHaveBeenCalled()
    expect(panel.isOpen).toBe(false)
    expect(panel.pendingErrorContext).toBeNull()
  })

  it('asks for consent like the Agent button before opening a closed panel', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    let accept = () => {}
    consent.withConsent.mockImplementation(async (_trigger, onAccept) => {
      accept = onAccept
    })
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT)

    expect(consent.withConsent).toHaveBeenCalledWith(
      'button_click',
      expect.any(Function),
      { errorContext: expect.objectContaining(CONTEXT) },
    )
    expect(panel.isOpen).toBe(false)
    expect(panel.pendingErrorContext).toBeNull()

    accept()

    expect(panel.isOpen).toBe(true)
    expect(panel.pendingErrorContext).toMatchObject(CONTEXT)
  })

  it('leaves the panel closed and the composer empty when consent is declined', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    consent.withConsent.mockResolvedValue(undefined)
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT)

    expect(panel.isOpen).toBe(false)
    expect(panel.pendingErrorContext).toBeNull()
  })

  it('attaches directly when the panel is already open', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    panel.open('topbar_button')
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT)

    expect(consent.withConsent).not.toHaveBeenCalled()
    expect(panel.pendingErrorContext).toMatchObject(CONTEXT)
  })

  it('drops the request if the agent turns off while the card is up', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    consent.withConsent.mockImplementation(async (_trigger, onAccept) => {
      panel.enabled = false
      onAccept()
    })
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT)

    expect(panel.isOpen).toBe(false)
    expect(panel.pendingErrorContext).toBeNull()
  })

  it('hands the request to the panel when the tab changes during consent, so the panel can say why nothing attached', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    const workflowStore = useWorkflowStore()
    Object.defineProperty(workflowStore, 'activeWorkflow', {
      configurable: true,
      value: createMockLoadedWorkflow({ path: 'workflows/broken.json' }),
    })
    let accept = () => {}
    consent.withConsent.mockImplementation(async (_trigger, onAccept) => {
      accept = onAccept
    })
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT)
    Object.defineProperty(workflowStore, 'activeWorkflow', {
      configurable: true,
      value: createMockLoadedWorkflow({ path: 'workflows/other.json' }),
    })
    accept()

    expect(panel.isOpen).toBe(true)
    expect(panel.pendingErrorContext).toMatchObject({
      workflowPath: 'workflows/broken.json',
    })
  })

  it("runs the caller's preparation only after consent, then attaches in the tab it moved to", async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    const workflowStore = useWorkflowStore()
    Object.defineProperty(workflowStore, 'activeWorkflow', {
      configurable: true,
      value: createMockLoadedWorkflow({ path: 'workflows/current.json' }),
    })
    let accept = () => {}
    consent.withConsent.mockImplementation(async (_trigger, onAccept) => {
      accept = onAccept
    })
    const beforeAttach = vi.fn(async () => {
      Object.defineProperty(workflowStore, 'activeWorkflow', {
        configurable: true,
        value: createMockLoadedWorkflow({ path: 'workflows/job.json' }),
      })
      return true
    })
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT, { beforeAttach })
    expect(beforeAttach).not.toHaveBeenCalled()

    accept()
    await vi.waitFor(() =>
      expect(panel.pendingErrorContext?.workflowPath).toBe(
        'workflows/job.json',
      ),
    )
    expect(beforeAttach).toHaveBeenCalledOnce()
  })

  it("never runs the caller's preparation when consent is declined", async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    consent.withConsent.mockImplementation(async () => {})
    const beforeAttach = vi.fn(async () => true)
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT, { beforeAttach })

    expect(beforeAttach).not.toHaveBeenCalled()
    expect(panel.pendingErrorContext).toBeNull()
  })

  it("keeps a request that must move tabs first out of the sign-in reload, which can't move tabs", async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    consent.withConsent.mockImplementation(async () => {})
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT, { beforeAttach: async () => true })

    expect(consent.withConsent).toHaveBeenCalledWith(
      'button_click',
      expect.any(Function),
      { errorContext: undefined },
    )
  })

  it('reports a failure to attach after consent instead of dropping it', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    const failure = new Error('panel failed to open')
    vi.spyOn(panel, 'open').mockImplementation(() => {
      throw failure
    })
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT, { beforeAttach: async () => true })

    await vi.waitFor(() =>
      expect(reportError).toHaveBeenCalledWith(failure, {
        surface: 'agent',
        errorType: 'agent_ask_attach_failure',
      }),
    )
  })

  it("skips the caller's preparation when the agent turns off during consent", async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    consent.withConsent.mockImplementation(async (_trigger, onAccept) => {
      panel.enabled = false
      onAccept()
    })
    const beforeAttach = vi.fn(async () => true)
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT, { beforeAttach })

    expect(beforeAttach).not.toHaveBeenCalled()
  })

  it('reports a failure to attach into an open panel instead of rejecting', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    panel.open('topbar_button')
    const failure = new Error('could not switch tabs')
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT, {
      beforeAttach: async () => {
        throw failure
      },
    })

    expect(reportError).toHaveBeenCalledWith(failure, {
      surface: 'agent',
      errorType: 'agent_ask_attach_failure',
    })
  })

  it("attaches nothing when the caller's preparation fails", async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT, { beforeAttach: async () => false })

    expect(panel.pendingErrorContext).toBeNull()
  })

  it('carries the clicked workflow path with the request', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    Object.defineProperty(useWorkflowStore(), 'activeWorkflow', {
      configurable: true,
      value: createMockLoadedWorkflow({ path: 'workflows/broken.json' }),
    })
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT)

    expect(panel.pendingErrorContext?.workflowPath).toBe(
      'workflows/broken.json',
    )
  })

  it('states that no workflow was open rather than leaving the path out', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    Object.defineProperty(useWorkflowStore(), 'activeWorkflow', {
      configurable: true,
      value: null,
    })
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    await askAgentAboutIssues(CONTEXT)

    expect(panel.pendingErrorContext?.workflowPath).toBeNull()
  })

  it('never leaves later clicks dead when an earlier consent request stays pending', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    consent.withConsent.mockImplementationOnce(() => new Promise(() => {}))
    const { askAgentAboutIssues } = useAskAgentAboutIssues()

    void askAgentAboutIssues(CONTEXT)
    await askAgentAboutIssues(CONTEXT)

    expect(panel.pendingErrorContext).toMatchObject(CONTEXT)
  })
})
