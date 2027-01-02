import type {
  AgentThreadListResponse,
  AgentThreadSummary,
} from '@comfyorg/ingest-types'
import { fetchRequests, respondToFetch } from '@comfyorg/test-utils/fetch'
import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import type { User } from 'firebase/auth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick, ref } from 'vue'

vi.mock(import('firebase/auth'))

import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

import { useToast } from '@/components/ui/toast/toastStore'
import { i18n } from '@/i18n'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTabActivityStore } from '@/platform/workflow/management/stores/workflowTabActivityStore'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import type { AgentErrorReport } from '@/platform/workflowErrors/askAgentPort'
import { useWorkspaceUI } from '@/platform/workspace/composables/useWorkspaceUI'
import { api } from '@/scripts/api'
import { useBrowserTabTitleStore } from '@/stores/browserTabTitleStore'
import { createMockLoadedWorkflow } from '@/utils/__tests__/litegraphTestUtils'
import { getFilenameDetails } from '@/utils/formatUtil'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'

import { destroyAgentPageSession } from './agentPageSession'
import AgentPanelRoot from './AgentPanelRoot.vue'
import { setupInlinePromptEditorDom } from './components/agent/composer/inlinePromptEditorTestSetup'
import { useAgentWorkflowChatFollow } from './composables/agent/useAgentWorkflowChatFollow'
import { createFakeAgentSocket } from './crdt/__fixtures__/agentSocket'
import type { AgentMessages } from './schemas/agentApiSchema'
import { zAgentMessages } from './schemas/agentApiSchema'
import { createAgentEventSource } from './services/agent/agentEventSource'
import { resolveAgentIdentity } from './services/agent/agentIdentity'
import type { AgentIdentityState } from './services/agent/agentIdentity'
import { registerWorkflowTabActivityTracker } from './services/agent/workflowTabActivityTracker'
import { useAgentChatHistoryStore } from './stores/agent/agentChatHistoryStore'
import { useAgentConsentStore } from './stores/agent/agentConsentStore'
import { useAgentConversationStore } from './stores/agent/agentConversationStore'
import { useAgentPanelStore } from './stores/agent/agentPanelStore'
import { useAgentWorkflowTabBindingStore } from './stores/agent/agentWorkflowTabBindingStore'

setupInlinePromptEditorDom()

vi.mock(import('@/scripts/api'))

vi.mock<unknown>(import('@/scripts/app'), () => {
  const graph = {
    nodes: [],
    _nodes: [],
    _nodes_by_id: {},
    subgraphs: new Map(),
    serialize: () => ({ version: 0.4, nodes: [] }),
  }
  return {
    app: {
      graph,
      rootGraph: graph,
      isGraphReady: false,
      canvas: undefined,
      ui: { autoQueueEnabled: false },
    },
  }
})

vi.mock<unknown>(import('./composables/agent/useAgentConsent'), () => ({
  useAgentConsent: () => ({
    withConsent: async (_trigger: unknown, onAccept: () => void) => onAccept(),
  }),
}))
vi.mock<unknown>(import('@/composables/canvas/useFocusNode'), () => ({
  useFocusNode: () => ({ focusNodeInstance: vi.fn() }),
}))
vi.mock<unknown>(
  import('@/platform/billing/subscription/composables/useAccountPreconditionDialog'),
  () => ({ useAccountPreconditionDialog: () => ({ open: vi.fn() }) }),
)
vi.mock(import('@/platform/distribution/types'), () => ({ isCloud: true }))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/platform/workflow/management/services/workflowService'))
vi.mock(import('@/platform/billing/composables/useBillingContext'), {
  spy: true,
})
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'), {
  spy: true,
})
vi.mock(import('@/platform/workspace/composables/useWorkspaceUI'), {
  spy: true,
})
vi.mock(import('./services/agent/agentEventSource'), { spy: true })
vi.mock(import('./services/agent/agentIdentity'), { spy: true })
vi.mock(import('./composables/agent/useAgentWorkflowChatFollow'), {
  spy: true,
})

const runningTab = 'workflows/current.json'
const otherTab = 'workflows/other.json'

let agentSocket: ReturnType<typeof createFakeAgentSocket>
let workflowStore: ReturnType<typeof useWorkflowStore>
let stopTracker: () => void
let transcripts: Partial<Record<string, AgentMessages>> = {}
let acks: { message_id: string; workflow_id?: string }[] = []

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function defaultSidebarFileResponse(route: string): Response | undefined {
  const match = /\/workflows\/([^/]+)\/sidebar-file$/.exec(route)
  if (!match) return
  const workflowId = decodeURIComponent(match[1])
  const path =
    useAgentWorkflowTabBindingStore().tabPathFor(workflowId) ??
    `workflows/${workflowId.replace(/^wf-/, '')}.json`
  return json(200, { path, modified: 1_793_000_000_000, size: 1 })
}

async function fetchApiWithDefaultSidebarFileResponse(
  route: string,
  options?: RequestInit,
): Promise<Response> {
  const response = await fetch(
    route.startsWith('/api') ? route : `/api${route}`,
    options,
  )
  const fallback = defaultSidebarFileResponse(route)
  if (!fallback || !response.ok) return response
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined)
  return typeof body === 'object' &&
    body !== null &&
    'path' in body &&
    typeof body.path === 'string'
    ? response
    : fallback
}

const threadMessagesUrl = /\/threads\/([^/]+)\/messages/

function threadTranscript(input: RequestInfo | URL): Response {
  const [, thread = ''] = threadMessagesUrl.exec(String(input)) ?? []
  return json(200, transcripts[thread] ?? [])
}

function agentThread(id: string, title: string): AgentThreadSummary {
  return {
    created_at: '2026-10-15T10:00:00Z',
    id,
    last_message_at: '2026-10-15T10:00:00Z',
    message_count: 0,
    preview: '',
    status: 'active',
    title,
    updated_at: '2026-10-15T10:00:00Z',
    workflow_id: '',
  }
}

const threadList = {
  threads: [
    agentThread('th-1', 'Running chat'),
    agentThread('th-2', 'Other chat'),
  ],
  pagination: { has_more: false, limit: 2, offset: 0, total: 2 },
} satisfies AgentThreadListResponse

function addTab(
  path: string,
  overrides: Partial<LoadedComfyWorkflow> = {},
): LoadedComfyWorkflow {
  const slash = path.lastIndexOf('/')
  const { filename, suffix } = getFilenameDetails(path.slice(slash + 1))
  const tab = createMockLoadedWorkflow({
    instanceId: path,
    path,
    directory: path.slice(0, slash),
    filename,
    suffix,
    isTemporary: false,
    isModified: false,
    activeState: null,
    ...overrides,
  })
  tab.load = vi.fn(async () => tab)
  tab.unload = vi.fn()
  tab.rename = vi.fn(async (newPath: string) => {
    const renamed = getFilenameDetails(
      newPath.slice(newPath.lastIndexOf('/') + 1),
    )
    Object.assign(tab, { path: newPath, ...renamed })
    return tab
  })
  workflowStore.attachWorkflow(tab, workflowStore.openWorkflows.length)
  workflowStore.openWorkflowsInBackground({ right: [tab.path] })
  return tab
}

function addBoundTab(path: string, workflowId: string): LoadedComfyWorkflow {
  const tab = addTab(path, {
    activeState: fromPartial<ComfyWorkflowJSON>({ id: workflowId }),
  })
  useAgentWorkflowTabBindingStore().bind(workflowId, tab.path)
  return tab
}

function renderPanel() {
  const active = workflowStore.activeWorkflow
  useAgentPanelStore().setWorkflowTarget(
    active ? fromPartial<ComfyWorkflow>(active) : null,
  )
  return render(AgentPanelRoot, { global: { plugins: [i18n] } })
}

async function send(text: string): Promise<void> {
  await userEvent.click(screen.getByRole('textbox'))
  await userEvent.paste(text)
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await screen.findByRole('button', { name: 'Stop' })
}

async function openChat(title: string, threadId: string): Promise<void> {
  await userEvent.click(
    screen.getByRole('button', {
      name: i18n.global.t('agent.showChatHistory'),
    }),
  )
  const recent = await screen.findByRole('region', {
    name: i18n.global.t('agent.historyRecent'),
  })
  await userEvent.click(
    await within(recent).findByRole('button', { name: title }),
  )
  await vi.waitFor(() =>
    expect(useAgentChatHistoryStore().activeId).toBe(threadId),
  )
}

function emitRunApproval(): void {
  agentSocket.receive('agent_ask', {
    thread_id: 'th-1',
    message_id: 'm-1',
    ask_id: 'm-1:call-1',
    kind: 'run_approval',
    prompt: 'Run it?',
    options: [
      { id: 'run', label: 'Run' },
      { id: 'cancel', label: 'Cancel' },
    ],
    min_selections: 1,
    max_selections: 1,
    allow_other: false,
  })
}

function emitAskUser(): void {
  agentSocket.receive('agent_ask', {
    thread_id: 'th-1',
    message_id: 'm-1',
    ask_id: 'm-1:call-2',
    kind: 'ask_user',
    prompt: 'Allow network access to github.com?',
    options: [
      { id: 'allow', label: 'Allow' },
      { id: 'deny', label: 'Deny' },
    ],
    min_selections: 1,
    max_selections: 1,
    allow_other: false,
  })
}

function leaveTabSoTheTurnEndsInTheBackground(): void {
  workflowStore.activeWorkflow = addTab('workflows/elsewhere.json')
}

function emitDone(): void {
  agentSocket.receive('agent_message_done', {
    message_id: 'm-1',
    thread_id: 'th-1',
  })
}

function userRow(threadId: string, workflowId?: string) {
  return {
    id: `u-${threadId}`,
    thread_id: threadId,
    seq: 1,
    role: 'user',
    status: 'complete',
    turn_id: `turn-${threadId}`,
    content: { text: 'make it blue' },
    ...(workflowId === undefined ? {} : { workflow_id: workflowId }),
  }
}

function liveOtherThread(workflowId?: string): AgentMessages {
  return zAgentMessages.parse([
    userRow('th-2', workflowId),
    {
      id: 'm-2',
      thread_id: 'th-2',
      seq: 2,
      role: 'assistant',
      status: 'streaming',
      turn_id: 'turn-th-2',
      content: { text: '' },
    },
  ])
}

beforeEach(() => {
  vi.useRealTimers()
  vi.mocked(api.fetchApi).mockImplementation(
    fetchApiWithDefaultSidebarFileResponse,
  )
  api.socket = fromPartial<WebSocket>({ readyState: 1, send: vi.fn() })
  agentSocket = createFakeAgentSocket()
  vi.mocked(createAgentEventSource).mockReturnValue(agentSocket.socket)
  destroyAgentPageSession()
  vi.mocked(resolveAgentIdentity).mockReturnValue({
    state: ref<AgentIdentityState>({ status: 'resolved', userId: 'account-a' }),
    reset: vi.fn(),
    stop: () => {},
  })
  useAuthStore().currentUser = fromPartial<User>({ uid: 'account-a' })
  vi.spyOn(useAuthStore(), 'getUserAuthHeader').mockResolvedValue({
    Authorization: 'Bearer id-token',
  })
  localStorage.clear()
  localStorage.setItem(StorageKeys.agentOnboarded('account-a:personal'), 'true')
  transcripts = {}
  acks = []
  useCurrentUser().isLoggedIn = computed(() => true)
  useCurrentUser().resolvedUserInfo = computed(() => ({ id: 'account-a' }))
  Object.assign(useAgentConsentStore(), { accepted: true })
  vi.mocked(useWorkspaceUI).mockReturnValue(
    fromPartial({ workspaceRole: computed(() => 'owner' as const) }),
  )
  vi.mocked(useBillingContext).mockReturnValue(
    fromPartial({
      subscription: computed(() =>
        fromPartial({ hasFunds: true, agentHasFunds: true }),
      ),
      tier: computed(() => 'STANDARD' as const),
      type: computed(() => 'workspace' as const),
      billingStatus: computed(() => 'paid' as const),
      canAccessSubscriptionFeatures: computed(() => true),
      isInitialized: computed(() => true),
      subscriptionState: computed(() => 'active' as const),
      balance: computed(() => null),
      fetchStatus: vi.fn(async () => {}),
      fetchStatusFresh: vi.fn(async () => true),
    }),
  )
  vi.mocked(useBillingCapabilities).mockReturnValue(
    fromPartial({
      canTopUp: computed(() => true),
      canSubscribeSelfServe: computed(() => true),
      isReady: computed(() => true),
      hasResolvedCapabilities: computed(() => true),
      snapshotAuthoritative: computed(() => true),
    }),
  )
  workflowStore = useWorkflowStore()
  vi.mocked(workflowStore.syncWorkflows).mockResolvedValue(undefined)
  vi.mocked(useWorkflowService()).openWorkflow.mockImplementation(
    async (tab, options) => {
      workflowStore.activeWorkflow = await tab.load()
      if (options?.initiator === 'user') workflowStore.reportUserActivation(tab)
      return true
    },
  )
  vi.mocked(useWorkflowService()).closeWorkflow.mockImplementation(
    async (tab) => {
      await workflowStore.closeWorkflow(tab)
      return true
    },
  )
  vi.mocked(fetch).mockImplementation(async () => json(200, {}))
  respondToFetch(/\/assets/, () =>
    json(200, { assets: [], total: 0, has_more: false }),
  )
  respondToFetch(/\/agent\/threads/, () => json(200, threadList))
  respondToFetch(threadMessagesUrl, threadTranscript)
  respondToFetch({ method: 'POST', url: /\/messages/ }, () =>
    json(202, {
      thread_id: 'th-1',
      ...(acks.shift() ?? { message_id: 'm-1', workflow_id: 'wf-42' }),
    }),
  )
  respondToFetch(/\/asks\//, () => json(200, { status: 'answered' }))
  workflowStore.activeWorkflow = addBoundTab(runningTab, 'wf-42')
  stopTracker = registerWorkflowTabActivityTracker(ref(true))
})

afterEach(() => {
  stopTracker()
})

describe('AgentPanelRoot Ask agent about errors', () => {
  const errorContext: AgentErrorContext = {
    scope: 'card',
    count: 1,
    label: 'Execution failed',
    severity: 'error',
    problems: [{ category: 'execution_failure', message: 'boom' }],
  }

  function respondWithChats(
    threads: { id: string; title: string; workflowId: string }[],
  ): void {
    respondToFetch(/\/workflows(?:\?|$)/, () =>
      json(200, {
        data: [
          { id: 'wf-42', name: 'current' },
          { id: 'wf-other', name: 'other' },
        ],
        pagination: { offset: 0, limit: 100, total: 2, has_more: false },
      }),
    )
    respondToFetch(/\/agent\/threads(?:\?|$)/, () =>
      json(200, {
        ...threadList,
        threads: threads.map(({ id, title, workflowId }) => ({
          ...agentThread(id, title),
          workflow_id: workflowId,
        })),
        pagination: {
          has_more: false,
          limit: threads.length,
          offset: 0,
          total: threads.length,
        },
      }),
    )
  }

  it('opens the latest chat of the errored workflow before attaching the chip', async () => {
    const other = addBoundTab(otherTab, 'wf-other')
    respondWithChats([
      { id: 'th-1', title: 'Running chat', workflowId: 'wf-42' },
      { id: 'th-2', title: 'Other chat', workflowId: 'wf-other' },
    ])
    respondToFetch('/api/agent/threads/th-2/messages', () =>
      json(200, liveOtherThread('wf-other')),
    )
    renderPanel()
    await send('add an upscaler')

    await useWorkflowService().openWorkflow(other)
    useAgentPanelStore().pendingErrorContext = errorContext

    await vi.waitFor(() =>
      expect(useAgentChatHistoryStore().activeId).toBe('th-2'),
    )
    await vi.waitFor(() =>
      expect(useAgentComposerStore().errorContext).toEqual(errorContext),
    )
    expect(useAgentPanelStore().pendingErrorContext).toBeNull()
  })

  it('PD-01: attaches the chip to the new chat of the errored workflow and keeps a draft with the chat it was typed in', async () => {
    const other = addBoundTab(otherTab, 'wf-other')
    respondWithChats([
      { id: 'th-1', title: 'Running chat', workflowId: 'wf-42' },
    ])
    renderPanel()
    await send('add an upscaler')
    useAgentComposerStore().setText('keep this draft')

    await useWorkflowService().openWorkflow(other)
    const otherErrorContext = { ...errorContext, workflowPath: otherTab }
    useAgentPanelStore().pendingErrorContext = otherErrorContext

    await vi.waitFor(() =>
      expect(useAgentComposerStore().errorContext).toEqual(otherErrorContext),
    )
    expect(useAgentPanelStore().selectedWorkflow?.path).toBe(otherTab)
    expect(useAgentConversationStore().threadId).toBeNull()
    expect(useAgentComposerStore().draft).not.toContain('keep this draft')

    await openChat('Running chat', 'th-1')

    await vi.waitFor(() =>
      expect(useAgentComposerStore().draft).toBe('keep this draft'),
    )
    expect(useAgentComposerStore().errorContext).toBeNull()
  })

  it('attaches the diagnostic report when the handoff itself opens a new chat', async () => {
    vi.mocked(useAgentWorkflowChatFollow).mockImplementationOnce((deps) => ({
      ...useAgentWorkflowChatFollow(deps),
      followTab: async () => {},
    }))
    const other = addBoundTab(otherTab, 'wf-other')
    respondWithChats([
      { id: 'th-1', title: 'Running chat', workflowId: 'wf-42' },
    ])
    renderPanel()
    await useWorkflowService().openWorkflow(other)
    expect(useAgentPanelStore().selectedWorkflow?.path).toBe(runningTab)

    const otherErrorContext = { ...errorContext, workflowPath: otherTab }
    useAgentPanelStore().pendingErrorReport = async () => ({
      status: 'ready',
      text: '# ComfyUI Error Report',
    })
    useAgentPanelStore().pendingErrorContext = otherErrorContext

    await vi.waitFor(() =>
      expect(useAgentComposerStore().errorContext).toEqual(otherErrorContext),
    )
    expect(useAgentPanelStore().selectedWorkflow?.path).toBe(otherTab)
    expect(
      await screen.findByRole('group', {
        name: 'execution-failed-report.md',
      }),
    ).toBeInTheDocument()
  })

  function deferredReport() {
    let settle: (report: AgentErrorReport) => void = () => {}
    const promise = new Promise<AgentErrorReport>((done) => {
      settle = done
    })
    const resolve = (text: string) => settle({ status: 'ready', text })
    return { promise, resolve }
  }

  const unavailableNotice = () =>
    screen.queryByText(
      'The full error report could not be attached. The agent will get the error summary only.',
    )

  it('tells the user when a needed report could not be attached, and keeps the summary', async () => {
    respondWithChats([])
    renderPanel()
    useAgentPanelStore().pendingErrorReport = async () => ({
      status: 'unavailable',
    })
    useAgentPanelStore().pendingErrorContext = errorContext

    await vi.waitFor(() => expect(unavailableNotice()).toBeInTheDocument())
    expect(useAgentComposerStore().errorContext).toEqual(errorContext)
    expect(
      screen.queryByRole('group', { name: 'execution-failed-report.md' }),
    ).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'New chat' }))
    await vi.waitFor(() => expect(unavailableNotice()).not.toBeInTheDocument())
  })

  it('keeps the missing-report notice across a panel remount', async () => {
    respondWithChats([])
    const { unmount } = renderPanel()
    useAgentPanelStore().pendingErrorReport = async () => ({
      status: 'unavailable',
    })
    useAgentPanelStore().pendingErrorContext = errorContext
    await vi.waitFor(() => expect(unavailableNotice()).toBeInTheDocument())

    unmount()
    renderPanel()

    await vi.waitFor(() => expect(unavailableNotice()).toBeInTheDocument())
  })

  it('says nothing when the summary is all the agent needs', async () => {
    respondWithChats([])
    renderPanel()
    useAgentPanelStore().pendingErrorReport = async () => ({
      status: 'not_needed',
    })
    useAgentPanelStore().pendingErrorContext = errorContext

    await vi.waitFor(() =>
      expect(useAgentComposerStore().errorContext).toEqual(errorContext),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(unavailableNotice()).not.toBeInTheDocument()
  })

  it.for([
    {
      moved: 'the error chip is removed',
      leave: () => useAgentComposerStore().clearErrorContext(),
    },
    {
      moved: 'the draft is sent',
      leave: () => send('why did this fail?'),
    },
  ])('drops a delayed report after $moved', async ({ leave }) => {
    respondWithChats([])
    renderPanel()
    const stale = deferredReport()
    useAgentPanelStore().pendingErrorReport = () => stale.promise
    useAgentPanelStore().pendingErrorContext = errorContext
    await vi.waitFor(() =>
      expect(useAgentComposerStore().errorContext).toEqual(errorContext),
    )

    await leave()
    await new Promise((resolve) => setTimeout(resolve, 0))
    stale.resolve('# Stale report')
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(
      screen.queryByRole('group', { name: 'execution-failed-report.md' }),
    ).not.toBeInTheDocument()
    expect(unavailableNotice()).not.toBeInTheDocument()
  })

  it('says the report is missing when its upload is refused', async () => {
    respondWithChats([])
    respondToFetch('/api/upload/image', () => json(500, {}))
    renderPanel()
    useAgentPanelStore().pendingErrorReport = async () => ({
      status: 'ready',
      text: '# ComfyUI Error Report',
    })
    useAgentPanelStore().pendingErrorContext = errorContext

    await vi.waitFor(() => expect(unavailableNotice()).toBeInTheDocument())
  })

  it('says the report is missing when only an older same-named report is attached', async () => {
    respondWithChats([
      { id: 'th-1', title: 'Current chat', workflowId: 'wf-42' },
    ])
    renderPanel()
    const handOff = () => {
      useAgentPanelStore().pendingErrorReport = async () => ({
        status: 'ready',
        text: '# ComfyUI Error Report',
      })
      useAgentPanelStore().pendingErrorContext = {
        ...errorContext,
        workflowPath: runningTab,
      }
    }
    handOff()
    const report = () =>
      screen.queryByRole('group', { name: 'execution-failed-report.md' })
    await vi.waitFor(() => expect(report()).toBeInTheDocument())

    respondToFetch('/api/upload/image', () => json(500, {}))
    handOff()

    await vi.waitFor(() => expect(unavailableNotice()).toBeInTheDocument())
    expect(report()).toBeInTheDocument()
  })

  it('shows the missing-report notice only beside the error it belongs to', async () => {
    const running = workflowStore.activeWorkflow!
    const other = addBoundTab(otherTab, 'wf-other')
    respondWithChats([
      { id: 'th-1', title: 'Current chat', workflowId: 'wf-42' },
      { id: 'th-2', title: 'Other chat', workflowId: 'wf-other' },
    ])
    renderPanel()
    useAgentPanelStore().pendingErrorReport = async () => ({
      status: 'ready',
      text: '# ComfyUI Error Report',
    })
    useAgentPanelStore().pendingErrorContext = {
      ...errorContext,
      workflowPath: runningTab,
    }
    const report = () =>
      screen.queryByRole('group', { name: 'execution-failed-report.md' })
    await vi.waitFor(() => expect(report()).toBeInTheDocument())

    await useWorkflowService().openWorkflow(other, { initiator: 'user' })
    await vi.waitFor(() =>
      expect(useAgentChatHistoryStore().activeId).toBe('th-2'),
    )
    useAgentPanelStore().pendingErrorReport = async () => ({
      status: 'unavailable',
    })
    useAgentPanelStore().pendingErrorContext = {
      ...errorContext,
      workflowPath: otherTab,
    }
    await vi.waitFor(() => expect(unavailableNotice()).toBeInTheDocument())

    await useWorkflowService().openWorkflow(running, { initiator: 'user' })
    await vi.waitFor(() => expect(report()).toBeInTheDocument())
    expect(unavailableNotice()).not.toBeInTheDocument()

    await useWorkflowService().openWorkflow(other, { initiator: 'user' })
    await vi.waitFor(() => expect(unavailableNotice()).toBeInTheDocument())
  })

  it('attaches a delayed report to the chat that asked for it, not one started later', async () => {
    respondWithChats([])
    renderPanel()
    const stale = deferredReport()
    useAgentPanelStore().pendingErrorReport = () => stale.promise
    useAgentPanelStore().pendingErrorContext = errorContext
    await vi.waitFor(() =>
      expect(useAgentComposerStore().errorContext).toEqual(errorContext),
    )
    const report = () =>
      screen.queryByRole('group', { name: 'execution-failed-report.md' })

    await userEvent.click(screen.getByRole('button', { name: 'New chat' }))
    await vi.waitFor(() =>
      expect(useAgentComposerStore().errorContext).toBeNull(),
    )
    stale.resolve('# Stale report')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(report()).not.toBeInTheDocument()

    const current = deferredReport()
    useAgentPanelStore().pendingErrorReport = () => current.promise
    useAgentPanelStore().pendingErrorContext = errorContext
    await vi.waitFor(() =>
      expect(useAgentComposerStore().errorContext).toEqual(errorContext),
    )
    expect(report()).not.toBeInTheDocument()
    current.resolve('# Current report')

    await vi.waitFor(() => expect(report()).toBeInTheDocument())
  })

  it('does not attach diagnostics from a workflow that is no longer active', async () => {
    const other = addBoundTab(otherTab, 'wf-other')
    respondWithChats([
      { id: 'th-1', title: 'Running chat', workflowId: 'wf-42' },
    ])
    renderPanel()
    await send('add an upscaler')

    await useWorkflowService().openWorkflow(other)
    useAgentPanelStore().pendingErrorContext = {
      ...errorContext,
      workflowPath: runningTab,
    }

    await vi.waitFor(() =>
      expect(useToast().toasts.map((toast) => toast.title)).toContain(
        'The workflow with these errors is no longer open, so nothing was attached.',
      ),
    )
    expect(useAgentComposerStore().errorContext).toBeNull()
  })

  it('does not attach diagnostics that started with no open workflow once one is open', async () => {
    respondWithChats([
      { id: 'th-1', title: 'Running chat', workflowId: 'wf-42' },
    ])
    renderPanel()
    await send('add an upscaler')

    useAgentPanelStore().pendingErrorContext = {
      ...errorContext,
      workflowPath: null,
    }

    await vi.waitFor(() =>
      expect(useToast().toasts.map((toast) => toast.title)).toContain(
        'These errors did not come from the open workflow, so nothing was attached.',
      ),
    )
    expect(useAgentComposerStore().errorContext).toBeNull()
  })

  it('still attaches an in-flight request when a refused one arrives while it waits', async () => {
    const other = addBoundTab(otherTab, 'wf-other')
    respondWithChats([
      { id: 'th-1', title: 'Running chat', workflowId: 'wf-42' },
      { id: 'th-2', title: 'Other chat', workflowId: 'wf-other' },
    ])
    respondToFetch('/api/agent/threads/th-2/messages', () =>
      json(200, liveOtherThread('wf-other')),
    )
    renderPanel()
    await send('add an upscaler')

    await useWorkflowService().openWorkflow(other)
    const attached = { ...errorContext, workflowPath: otherTab }
    useAgentPanelStore().pendingErrorContext = attached
    await nextTick()
    useAgentPanelStore().pendingErrorContext = {
      ...errorContext,
      workflowPath: null,
    }

    await vi.waitFor(() =>
      expect(useAgentChatHistoryStore().activeId).toBe('th-2'),
    )
    await vi.waitFor(() =>
      expect(useAgentComposerStore().errorContext).toEqual(attached),
    )
  })

  it('moves to B with an empty composer and keeps the attached chip on A while A runs', async () => {
    const running = workflowStore.activeWorkflow!
    const other = addBoundTab(otherTab, 'wf-other')
    respondWithChats([
      { id: 'th-1', title: 'Running chat', workflowId: 'wf-42' },
    ])
    const postedToOther: {
      pathname: string
      body: { content?: string; workflow_id?: string }
    }[] = []
    respondToFetch({ method: 'POST', url: /\/messages/ }, (url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        content?: string
        workflow_id?: string
      }
      const pathname = new URL(
        url instanceof Request ? url.url : url,
        'http://localhost',
      ).pathname
      if (
        body.workflow_id === 'wf-other' &&
        pathname !== '/api/agent/threads/th-1/messages'
      ) {
        postedToOther.push({ pathname, body })
        return json(202, {
          thread_id: 'th-other-new',
          message_id: 'm-other-new',
          workflow_id: 'wf-other',
        })
      }
      return json(202, {
        thread_id: 'th-1',
        message_id: 'm-1',
        workflow_id: 'wf-42',
      })
    })
    renderPanel()
    await send('add an upscaler')
    useAgentPanelStore().pendingErrorContext = {
      ...errorContext,
      workflowPath: runningTab,
    }
    await vi.waitFor(() =>
      expect(useAgentComposerStore().errorContext).not.toBeNull(),
    )

    await useWorkflowService().openWorkflow(other, { initiator: 'user' })

    await vi.waitFor(() =>
      expect(useAgentPanelStore().selectedWorkflow?.path).toBe(otherTab),
    )
    expect(useAgentComposerStore().errorContext).toBeNull()
    expect(useAgentComposerStore().draft).toBe('')

    await send('fix other workflow')
    await vi.waitFor(() => expect(postedToOther).toHaveLength(1))
    expect(postedToOther[0].pathname).toMatch(
      /^\/api\/agent\/threads\/[^/]+\/messages$/,
    )
    expect(postedToOther[0].pathname).not.toBe(
      '/api/agent/threads/th-1/messages',
    )
    expect(postedToOther[0].body).toMatchObject({
      content: 'fix other workflow',
      workflow_id: 'wf-other',
    })

    await useWorkflowService().openWorkflow(running, { initiator: 'user' })
    await vi.waitFor(() =>
      expect(useAgentConversationStore().threadId).toBe('th-1'),
    )
    expect(useAgentPanelStore().selectedWorkflow?.path).toBe(runningTab)
    expect(useAgentComposerStore().errorContext?.workflowPath).toBe(runningTab)
  })

  it('PD-01: moves to B with an empty composer when idle, keeps the chip on A, and sends nothing of it to B', async () => {
    const running = workflowStore.activeWorkflow!
    const other = addBoundTab(otherTab, 'wf-other')
    respondWithChats([
      { id: 'th-1', title: 'Current chat', workflowId: 'wf-42' },
      { id: 'th-2', title: 'Other chat', workflowId: 'wf-other' },
    ])
    const postedToB: unknown[] = []
    respondToFetch('/api/agent/threads/th-2/messages', (_url, init) => {
      if (init?.method === 'POST') {
        postedToB.push(JSON.parse(String(init.body)))
        return json(202, {
          thread_id: 'th-2',
          message_id: 'm-2-new',
          workflow_id: 'wf-other',
        })
      }
      return json(
        200,
        zAgentMessages.parse([
          userRow('th-2', 'wf-other'),
          {
            id: 'm-2',
            thread_id: 'th-2',
            seq: 2,
            role: 'assistant',
            status: 'complete',
            turn_id: 'turn-th-2',
            content: { text: 'done' },
          },
        ]),
      )
    })
    renderPanel()
    useAgentPanelStore().pendingErrorContext = {
      ...errorContext,
      workflowPath: runningTab,
    }
    await vi.waitFor(() =>
      expect(useAgentComposerStore().errorContext).not.toBeNull(),
    )

    await useWorkflowService().openWorkflow(other, { initiator: 'user' })
    await vi.waitFor(() =>
      expect(useAgentChatHistoryStore().activeId).toBe('th-2'),
    )

    expect(workflowStore.activeWorkflow?.path).toBe(otherTab)
    expect(useAgentPanelStore().selectedWorkflow?.path).toBe(otherTab)
    expect(useAgentComposerStore().errorContext).toBeNull()
    expect(useAgentComposerStore().draft).toBe('')

    await send('hello on other')
    await vi.waitFor(() => expect(postedToB).toHaveLength(1))
    expect(postedToB[0]).toMatchObject({
      content: 'hello on other',
      workflow_id: 'wf-other',
    })

    await useWorkflowService().openWorkflow(running, { initiator: 'user' })
    await vi.waitFor(() =>
      expect(useAgentPanelStore().selectedWorkflow?.path).toBe(runningTab),
    )
    expect(useAgentComposerStore().errorContext?.workflowPath).toBe(runningTab)
  })

  it('stays on the tab chat it is already on and puts the chip in front of the draft, even while that chat has no workflow target', async () => {
    respondWithChats([
      { id: 'th-1', title: 'Running chat', workflowId: 'wf-42' },
    ])
    renderPanel()
    await send('add an upscaler')
    const threadId = useAgentConversationStore().threadId
    expect(threadId).not.toBeNull()
    useAgentComposerStore().setText('my notes')
    useAgentPanelStore().setWorkflowTarget(null)
    await nextTick()

    useAgentPanelStore().pendingErrorContext = {
      ...errorContext,
      workflowPath: runningTab,
    }

    await vi.waitFor(() =>
      expect(useAgentComposerStore().errorContext).toMatchObject({
        label: errorContext.label,
      }),
    )
    expect(useToast().toasts).toHaveLength(0)
    expect(useAgentConversationStore().threadId).toBe(threadId)
    expect(useAgentComposerStore().prompt.text).toBe(' my notes')
    expect(useAgentPanelStore().selectedWorkflow?.path).toBe(runningTab)
  })

  it('pre-fills the plural issues ask for several issues', async () => {
    renderPanel()
    await nextTick()

    useAgentPanelStore().pendingErrorContext = {
      ...errorContext,
      count: 2,
      entryPoint: 'workflow_issues',
    }

    await vi.waitFor(() =>
      expect(useAgentComposerStore().prompt.text).toBe(' Fix these issues.'),
    )
  })

  it('starts a new chat on the errored workflow when it has none', async () => {
    const other = addBoundTab(otherTab, 'wf-other')
    respondWithChats([
      { id: 'th-1', title: 'Running chat', workflowId: 'wf-42' },
    ])
    renderPanel()
    await send('add an upscaler')

    await useWorkflowService().openWorkflow(other)
    useAgentPanelStore().pendingErrorContext = errorContext

    await vi.waitFor(() =>
      expect(useAgentComposerStore().errorContext).toEqual(errorContext),
    )
    expect(useAgentConversationStore().threadId).toBeNull()
    expect(useAgentPanelStore().selectedWorkflow?.path).toBe(otherTab)
  })

  function deferFollowOf(workflowId: string): () => Promise<void> {
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let answered: Promise<Response> | undefined
    respondToFetch(
      new RegExp(`/agent/threads\\?workflow_id=${workflowId}`),
      () => {
        answered = held.then(() =>
          json(200, {
            ...threadList,
            threads: [
              { ...agentThread('th-2', 'Other chat'), workflow_id: workflowId },
            ],
            pagination: { has_more: false, limit: 1, offset: 0, total: 1 },
          }),
        )
        return answered
      },
      { times: 1 },
    )
    return async () => {
      release()
      await answered
      await new Promise((resolve) => setTimeout(resolve, 0))
      await nextTick()
    }
  }

  async function waitForFollowOf(workflowId: string): Promise<void> {
    await vi.waitFor(() =>
      expect(
        fetchRequests(new RegExp(`/agent/threads\\?workflow_id=${workflowId}`)),
      ).toHaveLength(1),
    )
  }

  it('attaches nothing when the user returns to the first tab while the follow is still loading', async () => {
    const running = workflowStore.activeWorkflow!
    const other = addBoundTab(otherTab, 'wf-other')
    respondWithChats([
      { id: 'th-1', title: 'Running chat', workflowId: 'wf-42' },
    ])
    const releaseFollow = deferFollowOf('wf-other')
    renderPanel()
    await send('add an upscaler')

    await useWorkflowService().openWorkflow(other)
    useAgentPanelStore().pendingErrorContext = {
      ...errorContext,
      workflowPath: otherTab,
    }
    await waitForFollowOf('wf-other')

    await useWorkflowService().openWorkflow(running)
    await releaseFollow()

    await vi.waitFor(() =>
      expect(useToast().toasts.map((toast) => toast.title)).toContain(
        'The workflow with these errors is no longer open, so nothing was attached.',
      ),
    )
    expect(useAgentComposerStore().errorContext).toBeNull()
  })

  it('keeps a fresh chat and its chip on the errored workflow when the user switches tabs afterwards', async () => {
    const running = workflowStore.activeWorkflow!
    const other = addBoundTab(otherTab, 'wf-other')
    respondWithChats([
      { id: 'th-1', title: 'Running chat', workflowId: 'wf-42' },
    ])
    renderPanel()
    await send('add an upscaler')

    await useWorkflowService().openWorkflow(other)
    useAgentPanelStore().pendingErrorContext = errorContext
    await vi.waitFor(() =>
      expect(useAgentComposerStore().errorContext).toEqual(errorContext),
    )
    expect(useAgentPanelStore().selectedWorkflow?.path).toBe(otherTab)

    await useWorkflowService().openWorkflow(running)
    await vi.waitFor(() =>
      expect(workflowStore.activeWorkflow?.path).toBe(runningTab),
    )
    await nextTick()

    expect(useAgentPanelStore().selectedWorkflow?.path).toBe(otherTab)
    expect(useAgentComposerStore().errorContext).toEqual(errorContext)
  })

  it('does not let an attachment left over from a closed panel replace a newer one', async () => {
    const other = addBoundTab(otherTab, 'wf-other')
    respondWithChats([
      { id: 'th-1', title: 'Running chat', workflowId: 'wf-42' },
      { id: 'th-2', title: 'Other chat', workflowId: 'wf-other' },
    ])
    respondToFetch('/api/agent/threads/th-2/messages', () =>
      json(200, liveOtherThread('wf-other')),
    )
    const releaseFollow = deferFollowOf('wf-other')
    const closed = renderPanel()
    await send('add an upscaler')

    await useWorkflowService().openWorkflow(other)
    useAgentPanelStore().pendingErrorContext = {
      ...errorContext,
      label: 'Obsolete failure',
    }
    await waitForFollowOf('wf-other')

    closed.unmount()
    renderPanel()
    useAgentPanelStore().pendingErrorContext = {
      ...errorContext,
      label: 'Newer failure',
    }
    await vi.waitFor(() =>
      expect(useAgentComposerStore().errorContext?.label).toBe('Newer failure'),
    )

    await releaseFollow()

    expect(useAgentComposerStore().errorContext?.label).toBe('Newer failure')
  })
})

describe('AgentPanelRoot tab activity across chats', () => {
  it('keeps A and B spinning independently after following their chats to C', async () => {
    const other = addBoundTab(otherTab, 'wf-other')
    const thirdTab = 'workflows/third.json'
    const third = addBoundTab(thirdTab, 'wf-third')
    respondToFetch(/\/workflows(?:\?|$)/, () =>
      json(200, {
        data: [
          { id: 'wf-42', name: 'current' },
          { id: 'wf-other', name: 'other' },
          { id: 'wf-third', name: 'third' },
        ],
        pagination: { offset: 0, limit: 100, total: 3, has_more: false },
      }),
    )
    respondToFetch(/\/agent\/threads(?:\?|$)/, () =>
      json(200, {
        ...threadList,
        threads: [
          { ...agentThread('th-1', 'Running chat'), workflow_id: 'wf-42' },
          { ...agentThread('th-2', 'Other chat'), workflow_id: 'wf-other' },
          { ...agentThread('th-3', 'Third chat'), workflow_id: 'wf-third' },
        ],
        pagination: { has_more: false, limit: 3, offset: 0, total: 3 },
      }),
    )
    let answerOther!: () => void
    const otherTranscript = new Promise<Response>((resolve) => {
      answerOther = () => resolve(json(200, liveOtherThread('wf-42')))
    })
    respondToFetch('/api/agent/threads/th-2/messages', () => otherTranscript)
    renderPanel()
    await send('add an upscaler')

    await useWorkflowService().openWorkflow(other, { initiator: 'user' })

    expect(screen.getByTestId('agent-panel-footer')).toHaveAttribute('inert')
    expect(
      await screen.findByRole('status', {
        name: i18n.global.t('agent.openingWorkflowChat', {
          workflowName: 'other',
        }),
      }),
    ).toBeVisible()
    expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([
      runningTab,
    ])
    expect(useAgentConversationStore().threadId).toBeNull()

    answerOther()
    await vi.waitFor(() =>
      expect(useAgentChatHistoryStore().activeId).toBe('th-2'),
    )

    expect(
      screen.queryByRole('status', {
        name: i18n.global.t('agent.openingWorkflowChat', {
          workflowName: 'other',
        }),
      }),
    ).toBeNull()
    expect(screen.getByTestId('agent-panel-footer')).not.toHaveAttribute(
      'inert',
    )
    expect(useAgentPanelStore().selectedWorkflow?.path).toBe(otherTab)
    expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([
      otherTab,
      runningTab,
    ])
    expect([...useWorkflowTabActivityStore().unseenModifiedPaths]).toEqual([])

    await useWorkflowService().openWorkflow(third, { initiator: 'user' })
    await vi.waitFor(() =>
      expect(useAgentChatHistoryStore().activeId).toBe('th-3'),
    )

    expect(useAgentPanelStore().selectedWorkflow?.path).toBe(thirdTab)
    expect(useAgentConversationStore().threadId).toBe('th-3')
    expect(useWorkflowTabActivityStore().editingPaths).toEqual(
      new Set([runningTab, otherTab]),
    )
    expect([...useWorkflowTabActivityStore().unseenModifiedPaths]).toEqual([])

    emitDone()
    await nextTick()

    expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([otherTab])
    expect([...useWorkflowTabActivityStore().unseenModifiedPaths]).toEqual([
      runningTab,
    ])
    expect(useAgentConversationStore().threadId).toBe('th-3')

    agentSocket.receive('agent_message_done', {
      message_id: 'm-2',
      thread_id: 'th-2',
    })
    await nextTick()

    expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([])
    expect(useWorkflowTabActivityStore().unseenModifiedPaths).toEqual(
      new Set([runningTab, otherTab]),
    )
    expect(useAgentPanelStore().selectedWorkflow?.path).toBe(thirdTab)
    expect(useAgentConversationStore().threadId).toBe('th-3')
  })

  it('keeps the spinner on the tab while its chat runs in the background', async () => {
    renderPanel()
    await send('add an upscaler')
    expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([
      runningTab,
    ])

    await openChat('Other chat', 'th-2')

    expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([
      runningTab,
    ])
    expect(
      useWorkflowTabActivityStore().unseenModifiedPaths.has(runningTab),
    ).toBe(false)
  })

  it.for([
    {
      chat: 'open',
      selectChat: () => {},
      frame: 'done',
      message: { message_id: 'm-1', thread_id: 'th-1' },
      modified: true,
    },
    {
      chat: 'open',
      selectChat: () => {},
      frame: 'malformed done',
      message: { message_id: 'm-1' },
      modified: false,
    },
    {
      chat: 'background',
      selectChat: () => openChat('Other chat', 'th-2'),
      frame: 'done',
      message: { message_id: 'm-1', thread_id: 'th-1' },
      modified: true,
    },
    {
      chat: 'background',
      selectChat: () => openChat('Other chat', 'th-2'),
      frame: 'malformed done',
      message: { message_id: 'm-1' },
      modified: false,
    },
  ])(
    'stops the spinner when the $chat chat gets a $frame frame',
    async ({ selectChat, message, modified }) => {
      renderPanel()
      await send('add an upscaler')
      await selectChat()
      expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([
        runningTab,
      ])

      leaveTabSoTheTurnEndsInTheBackground()
      agentSocket.receive('agent_message_done', message)
      await nextTick()

      expect(useWorkflowTabActivityStore().editingPaths.size).toBe(0)
      expect(
        useWorkflowTabActivityStore().unseenModifiedPaths.has(runningTab),
      ).toBe(modified)
    },
  )

  it('keeps the spinner on a reopened running chat until its turn ends', async () => {
    renderPanel()
    await send('add an upscaler')
    await openChat('Other chat', 'th-2')
    await openChat('Running chat', 'th-1')
    expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled()
    expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([
      runningTab,
    ])
    expect(
      useWorkflowTabActivityStore().unseenModifiedPaths.has(runningTab),
    ).toBe(false)

    leaveTabSoTheTurnEndsInTheBackground()
    emitDone()
    await nextTick()

    expect(useWorkflowTabActivityStore().editingPaths.size).toBe(0)
    expect(
      useWorkflowTabActivityStore().unseenModifiedPaths.has(runningTab),
    ).toBe(true)
  })

  it('keeps a background chat spinning across a panel remount and marks it when it completes', async () => {
    const { unmount } = renderPanel()
    await send('add an upscaler')
    await openChat('Other chat', 'th-2')

    unmount()
    renderPanel()
    await vi.waitFor(() =>
      expect(useAgentChatHistoryStore().activeId).toBe('th-2'),
    )

    expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([
      runningTab,
    ])

    leaveTabSoTheTurnEndsInTheBackground()
    emitDone()
    await nextTick()

    expect(useWorkflowTabActivityStore().editingPaths.size).toBe(0)
    expect(
      useWorkflowTabActivityStore().unseenModifiedPaths.has(runningTab),
    ).toBe(true)
  })

  it('moves the tab of the chat that asked for it when the user switches chats mid-open', async () => {
    addBoundTab(otherTab, 'wf-other')
    transcripts['th-2'] = liveOtherThread()
    renderPanel()
    await send('add an upscaler')
    let finishOpening!: () => void
    vi.mocked(useWorkflowService()).openWorkflow.mockImplementationOnce(
      (tab) =>
        new Promise((resolve) => {
          finishOpening = () => {
            workflowStore.activeWorkflow = tab as LoadedComfyWorkflow
            resolve(true)
          }
        }),
    )

    agentSocket.receive('agent_active_tab', {
      workflow_id: 'wf-other',
      thread_id: 'th-1',
    })
    await vi.waitFor(() =>
      expect(useWorkflowService().openWorkflow).toHaveBeenCalled(),
    )
    await openChat('Other chat', 'th-2')
    finishOpening()
    await vi.waitFor(() =>
      expect(useAgentWorkflowTabBindingStore().tabPathFor('wf-other')).toBe(
        otherTab,
      ),
    )
    await nextTick()
    expect(useWorkflowTabActivityStore().editingPaths.has(otherTab)).toBe(true)

    leaveTabSoTheTurnEndsInTheBackground()
    emitDone()
    await nextTick()

    expect(useWorkflowTabActivityStore().editingPaths.has(otherTab)).toBe(false)
    expect(
      useWorkflowTabActivityStore().unseenModifiedPaths.has(otherTab),
    ).toBe(true)
    expect(
      useWorkflowTabActivityStore().unseenModifiedPaths.has(runningTab),
    ).toBe(false)
  })

  it.for([
    {
      asked: 'while the chat is open',
      beforeAsk: () => {},
      afterAsk: () => {},
    },
    {
      asked: 'while the chat is in the background',
      beforeAsk: () => openChat('Other chat', 'th-2'),
      afterAsk: () => {},
    },
    {
      asked: 'and then the chat is stashed',
      beforeAsk: () => {},
      afterAsk: () => openChat('Other chat', 'th-2'),
    },
  ])(
    'marks the tab as needing approval when asked $asked',
    async ({ beforeAsk, afterAsk }) => {
      renderPanel()
      await send('add an upscaler')
      await beforeAsk()
      expect(useWorkflowTabActivityStore().awaitingApprovalPaths.size).toBe(0)

      emitRunApproval()
      await nextTick()
      await afterAsk()
      expect([...useWorkflowTabActivityStore().awaitingApprovalPaths]).toEqual([
        runningTab,
      ])

      agentSocket.receive('agent_ask_resolved', {
        thread_id: 'th-1',
        message_id: 'm-1',
        ask_id: 'm-1:call-1',
        status: 'answered',
        selected: ['run'],
      })
      await nextTick()

      expect(useWorkflowTabActivityStore().awaitingApprovalPaths.size).toBe(0)
      expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([
        runningTab,
      ])
    },
  )

  it('stops showing needs-approval once the user answers, before the server confirms', async () => {
    renderPanel()
    await send('add an upscaler')
    emitRunApproval()
    await nextTick()
    expect([...useWorkflowTabActivityStore().awaitingApprovalPaths]).toEqual([
      runningTab,
    ])

    await userEvent.click(await screen.findByRole('button', { name: 'Run' }))
    await vi.waitFor(() =>
      expect(fetchRequests({ method: 'POST', url: /\/asks\// })).toHaveLength(
        1,
      ),
    )
    await nextTick()

    expect(useWorkflowTabActivityStore().awaitingApprovalPaths.size).toBe(0)
    expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([
      runningTab,
    ])

    await openChat('Other chat', 'th-2')

    expect(useWorkflowTabActivityStore().awaitingApprovalPaths.size).toBe(0)
    expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([
      runningTab,
    ])
  })

  it('asks Desktop for the user while a run approval waits, and stops once it is answered', async () => {
    const setAttentionNeeded = vi.fn<(needed: boolean) => void>()
    vi.stubGlobal('__comfyDesktop2', { setAttentionNeeded })
    renderPanel()
    await send('add an upscaler')
    emitRunApproval()
    await nextTick()
    expect(setAttentionNeeded).toHaveBeenLastCalledWith(true)

    await userEvent.click(await screen.findByRole('button', { name: 'Run' }))

    await vi.waitFor(() =>
      expect(setAttentionNeeded).toHaveBeenLastCalledWith(false),
    )
  })

  it('marks a host-permission question as needing an answer page-wide until it is answered', async () => {
    renderPanel()
    await send('install the video nodes')

    emitAskUser()
    await nextTick()
    expect(useBrowserTabTitleStore().prefix).toBe('[Input needed] ')

    agentSocket.receive('agent_ask_resolved', {
      thread_id: 'th-1',
      message_id: 'm-1',
      ask_id: 'm-1:call-2',
      status: 'answered',
      selected: ['allow'],
    })
    await nextTick()
    expect(useBrowserTabTitleStore().prefix).toBe('')

    emitRunApproval()
    await nextTick()
    expect(useBrowserTabTitleStore().prefix).toBe('[Input needed] ')
  })

  it.for([
    { kind: 'run approval', emitAsk: emitRunApproval },
    { kind: 'question', emitAsk: emitAskUser },
  ])(
    'keeps the page-wide prefix after the panel closes while a $kind is pending, until it reopens',
    async ({ emitAsk }) => {
      const { unmount } = renderPanel()
      await send('add an upscaler')
      emitAsk()
      await nextTick()

      unmount()
      await nextTick()
      expect(useBrowserTabTitleStore().prefix).toBe('[Input needed] ')

      renderPanel()
      await vi.waitFor(() => expect(useBrowserTabTitleStore().prefix).toBe(''))
    },
  )

  async function holdAfterTwoAsks(): Promise<{
    start: number
    setNow: (at: number) => void
    unmount: () => void
  }> {
    const start = Date.now()
    let now = start
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const { unmount } = renderPanel()
    await send('add an upscaler')
    emitRunApproval()
    await nextTick()
    now = start + 14 * 60_000
    emitAskUser()
    await nextTick()
    return { start, setNow: (at) => (now = at), unmount }
  }

  it('times the held prefix from the newest pending ask when the first is answered', async () => {
    const { start, setNow, unmount } = await holdAfterTwoAsks()
    agentSocket.receive('agent_ask_resolved', {
      thread_id: 'th-1',
      message_id: 'm-1',
      ask_id: 'm-1:call-1',
      status: 'answered',
      selected: ['run'],
    })
    await nextTick()

    setNow(start + 16 * 60_000)
    unmount()
    await nextTick()

    expect(useBrowserTabTitleStore().prefix).toBe('[Input needed] ')
  })

  it('times the held prefix from the newest pending ask when both still wait', async () => {
    const { start, setNow, unmount } = await holdAfterTwoAsks()

    setNow(start + 16 * 60_000)
    unmount()
    await nextTick()

    expect(useBrowserTabTitleStore().prefix).toBe('[Input needed] ')
  })

  it('times the held prefix from when the ask first appeared after its chat is left and reopened', async () => {
    const start = Date.now()
    let now = start
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const { unmount } = renderPanel()
    await send('add an upscaler')
    emitRunApproval()
    await nextTick()

    await openChat('Other chat', 'th-2')
    now = start + 14 * 60_000
    await openChat('Running chat', 'th-1')
    expect(useBrowserTabTitleStore().prefix).toBe('[Input needed] ')

    now = start + 16 * 60_000
    unmount()
    await nextTick()

    expect(useBrowserTabTitleStore().prefix).toBe('')
  })

  it('clears the page-wide prefix on close when nothing waits for an answer', async () => {
    const { unmount } = renderPanel()
    await send('install the video nodes')
    emitAskUser()
    await nextTick()
    agentSocket.receive('agent_ask_resolved', {
      thread_id: 'th-1',
      message_id: 'm-1',
      ask_id: 'm-1:call-2',
      status: 'answered',
      selected: ['allow'],
    })
    await nextTick()

    unmount()
    await nextTick()

    expect(useBrowserTabTitleStore().prefix).toBe('')
  })

  it('re-translates the page-wide prefix when the locale changes while an answer is pending', async () => {
    const locale = i18n.global.locale.value
    i18n.global.mergeLocaleMessage('x-test', {
      g: { agentInputNeededShort: 'Answer needed' },
    })
    try {
      i18n.global.locale.value = 'en'
      renderPanel()
      await send('install the video nodes')

      emitAskUser()
      await nextTick()
      expect(useBrowserTabTitleStore().prefix).toBe('[Input needed] ')

      i18n.global.locale.value = 'x-test' as typeof locale
      await nextTick()
      expect(useBrowserTabTitleStore().prefix).toBe('[Answer needed] ')
    } finally {
      i18n.global.locale.value = locale
    }
  })

  it('keeps the page-wide approval flag when the asking turn has no open tab', async () => {
    const tab = workflowStore.activeWorkflow!
    renderPanel()
    await send('add an upscaler')
    await workflowStore.closeWorkflow(tab)
    await nextTick()

    emitRunApproval()
    await nextTick()

    expect(useWorkflowTabActivityStore().awaitingApprovalPaths.size).toBe(0)
    expect(useBrowserTabTitleStore().prefix).toBe('[Input needed] ')
  })

  it('follows the tab when it is renamed mid-turn', async () => {
    const tab = workflowStore.activeWorkflow!
    renderPanel()
    await send('add an upscaler')

    await workflowStore.renameWorkflow(tab, 'workflows/renamed.json')
    await nextTick()

    expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([
      'workflows/renamed.json',
    ])

    leaveTabSoTheTurnEndsInTheBackground()
    emitDone()
    await nextTick()

    expect(useWorkflowTabActivityStore().editingPaths.size).toBe(0)
    expect(
      useWorkflowTabActivityStore().unseenModifiedPaths.has(
        'workflows/renamed.json',
      ),
    ).toBe(true)
  })

  it('drops the spinner when the tab closes mid-turn, even for a new tab with the same name', async () => {
    addTab(otherTab)
    const tab = workflowStore.activeWorkflow!
    renderPanel()
    await send('add an upscaler')

    await workflowStore.closeWorkflow(tab)
    await nextTick()
    expect(useWorkflowTabActivityStore().editingPaths.size).toBe(0)

    addTab(runningTab, { instanceId: 'same-name-replacement' })
    await nextTick()
    expect(useWorkflowTabActivityStore().editingPaths.size).toBe(0)
  })

  it.for([
    { workflow: 'wf-other', spinning: [otherTab] },
    { workflow: undefined, spinning: [] },
  ])(
    'spins the tab of a running chat opened from history once its workflow ($workflow) is restored',
    async ({ workflow, spinning }) => {
      addBoundTab(otherTab, 'wf-other')
      transcripts['th-2'] = liveOtherThread(workflow)
      renderPanel()

      await openChat('Other chat', 'th-2')
      await vi.waitFor(() =>
        expect(useAgentConversationStore().activeTurnId).toBe('m-2'),
      )
      await nextTick()

      await vi.waitFor(() =>
        expect([...useWorkflowTabActivityStore().editingPaths]).toEqual(
          spinning,
        ),
      )
    },
  )

  it("keeps a guessed turn on its tab when a remount finds the chat's workflow already decided", async () => {
    addBoundTab(otherTab, 'wf-other')
    transcripts['th-1'] = zAgentMessages.parse([userRow('th-1', 'wf-other')])
    acks = [{ message_id: 'm-1' }]
    const { unmount } = renderPanel()
    await send('add an upscaler')
    expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([
      runningTab,
    ])

    unmount()
    renderPanel()
    await vi.waitFor(() =>
      expect(useAgentConversationStore().activeTurnId).toBe('m-1'),
    )
    await nextTick()

    expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([
      runningTab,
    ])
  })

  it('moves the tab of the turn named by agent_active_tab, not the latest one', async () => {
    addBoundTab(otherTab, 'wf-other')
    acks = [
      { message_id: 'm-1', workflow_id: 'wf-42' },
      { message_id: 'm-2', workflow_id: 'wf-42' },
    ]
    renderPanel()
    await send('first')
    emitDone()
    await screen.findByRole('button', { name: 'Send' })
    await send('second')

    agentSocket.receive('agent_active_tab', {
      workflow_id: 'wf-other',
      thread_id: 'th-1',
      message_id: 'm-1',
    })
    await vi.waitFor(() =>
      expect(workflowStore.activeWorkflow?.path).toBe(otherTab),
    )
    await nextTick()

    expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([
      runningTab,
    ])
  })

  it('marks a completed tab once after a remount and stops listening when unmounted', async () => {
    const first = renderPanel()
    await send('add an upscaler')
    first.unmount()
    renderPanel()
    await vi.waitFor(() =>
      expect(useAgentConversationStore().activeTurnId).toBe('m-1'),
    )
    const markModified = vi.spyOn(useWorkflowTabActivityStore(), 'markModified')

    leaveTabSoTheTurnEndsInTheBackground()
    emitDone()

    expect(markModified.mock.calls).toEqual([[runningTab]])
  })

  it("does not move a reopened chat's turn onto the workflow restored for that chat", async () => {
    const tab = workflowStore.activeWorkflow!
    addBoundTab(otherTab, 'wf-other')
    transcripts['th-1'] = zAgentMessages.parse([userRow('th-1', 'wf-other')])
    renderPanel()
    await send('add an upscaler')
    await workflowStore.closeWorkflow(tab)
    await openChat('Other chat', 'th-2')

    await openChat('Running chat', 'th-1')
    await vi.waitFor(() =>
      expect(useAgentPanelStore().selectedWorkflow?.path).toBe(otherTab),
    )
    await nextTick()

    expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled()
    expect([...useWorkflowTabActivityStore().editingPaths]).toEqual([])
  })

  it('shows tab statuses in Chat history and keeps closed unsaved tabs reachable under their workflow name', async () => {
    const other = addBoundTab(otherTab, 'wf-other')
    const unsaved = addTab('workflows/Scratch Draft.json', {
      isTemporary: true,
      activeState: fromPartial<ComfyWorkflowJSON>({ id: 'wf-scratch' }),
    })
    useAgentWorkflowTabBindingStore().bind('wf-scratch', unsaved.path)
    respondToFetch(/\/agent\/threads(?:\?|$)/, () =>
      json(200, {
        ...threadList,
        threads: [
          { ...agentThread('th-1', 'Running chat'), workflow_id: 'wf-42' },
          { ...agentThread('th-2', 'Other chat'), workflow_id: 'wf-other' },
          {
            ...agentThread('th-scratch', 'Scratch chat'),
            workflow_id: 'wf-scratch',
          },
        ],
        pagination: { has_more: false, limit: 3, offset: 0, total: 3 },
      }),
    )
    renderPanel()
    await nextTick()

    await workflowStore.closeWorkflow(unsaved)
    useWorkflowTabActivityStore().markModified(other.path)
    await send('add an upscaler')
    emitRunApproval()

    await userEvent.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.showChatHistory'),
      }),
    )

    const recent = within(
      await screen.findByRole('region', {
        name: i18n.global.t('agent.historyRecent'),
      }),
    )
    const runningRow = await recent.findByRole('button', {
      name: 'Running chat',
    })
    expect(
      within(runningRow).getByRole('img', {
        name: i18n.global.t('g.agentNeedsApproval'),
      }),
    ).toBeVisible()

    const otherRow = recent.getByRole('button', { name: 'Other chat' })
    expect(
      within(otherRow).getByRole('img', {
        name: i18n.global.t('g.agentFinishedUnseen'),
      }),
    ).toBeVisible()

    const workflows = within(
      screen.getByRole('region', { name: i18n.global.t('agent.workflows') }),
    )
    const scratchHeader = workflows.getByRole('button', {
      name: 'Scratch Draft',
    })
    expect(scratchHeader).toHaveAttribute('aria-expanded', 'true')
    expect(
      workflows.getByRole('button', { name: 'Scratch chat' }),
    ).toBeVisible()

    await userEvent.click(scratchHeader)
    expect(scratchHeader).toHaveAttribute('aria-expanded', 'false')
    expect(workflows.queryByRole('button', { name: 'Scratch chat' })).toBeNull()

    await userEvent.click(scratchHeader)
    expect(scratchHeader).toHaveAttribute('aria-expanded', 'true')
    expect(
      workflows.getByRole('button', { name: 'Scratch chat' }),
    ).toBeVisible()
  })

  it('retains a closed unsaved workflow name in Chat history after closing and reopening the panel', async () => {
    const unsaved = addTab('workflows/Scratch Draft.json', {
      isTemporary: true,
      activeState: fromPartial<ComfyWorkflowJSON>({ id: 'wf-scratch' }),
    })
    useAgentWorkflowTabBindingStore().bind('wf-scratch', unsaved.path)
    respondToFetch(/\/agent\/threads(?:\?|$)/, () =>
      json(200, {
        ...threadList,
        threads: [
          { ...agentThread('th-1', 'Running chat'), workflow_id: 'wf-42' },
          {
            ...agentThread('th-scratch', 'Scratch chat'),
            workflow_id: 'wf-scratch',
          },
        ],
        pagination: { has_more: false, limit: 2, offset: 0, total: 2 },
      }),
    )
    const { unmount } = renderPanel()
    await nextTick()

    await workflowStore.closeWorkflow(unsaved)
    await nextTick()

    unmount()
    renderPanel()
    await nextTick()

    await userEvent.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.showChatHistory'),
      }),
    )

    const recent = within(
      await screen.findByRole('region', {
        name: i18n.global.t('agent.historyRecent'),
      }),
    )
    const scratchRecentRow = await recent.findByRole('button', {
      name: 'Scratch chat',
    })
    expect(scratchRecentRow).toHaveTextContent('Scratch Draft')

    const workflows = within(
      screen.getByRole('region', { name: i18n.global.t('agent.workflows') }),
    )
    const scratchHeader = workflows.getByRole('button', {
      name: 'Scratch Draft',
    })
    expect(scratchHeader).toHaveAttribute('aria-expanded', 'true')
    expect(
      workflows.queryByRole('button', {
        name: i18n.global.t('agent.historyUntitledWorkflow'),
      }),
    ).toBeNull()
    expect(
      workflows.getByRole('button', { name: 'Scratch chat' }),
    ).toBeVisible()

    await userEvent.click(scratchHeader)
    expect(scratchHeader).toHaveAttribute('aria-expanded', 'false')
    expect(workflows.queryByRole('button', { name: 'Scratch chat' })).toBeNull()

    await userEvent.click(scratchHeader)
    expect(scratchHeader).toHaveAttribute('aria-expanded', 'true')
    expect(
      workflows.getByRole('button', { name: 'Scratch chat' }),
    ).toBeVisible()
  })

  it('keeps an active Recent rename on the moved workflow row when a delayed open-history refresh adds a newer 6th chat', async () => {
    const cached = [1, 2, 3, 4, 5].map((index) => {
      const stamp = new Date(
        Date.UTC(2026, 9, 15, 10, 5 - index, 0),
      ).toISOString()
      return {
        ...agentThread(`th-${index}`, `Cached chat ${index}`),
        created_at: stamp,
        updated_at: stamp,
        last_message_at: stamp,
        workflow_id: index === 5 ? 'wf-closed-target' : 'wf-42',
      }
    })
    const newestStamp = new Date(Date.UTC(2026, 9, 15, 10, 10, 0)).toISOString()
    const refreshed = [
      {
        ...agentThread('th-6', 'Newer chat 6'),
        created_at: newestStamp,
        updated_at: newestStamp,
        last_message_at: newestStamp,
        workflow_id: 'wf-42',
      },
      ...cached,
    ]

    let resolveDelayedRefresh!: (response: Response) => void
    const delayedRefresh = new Promise<Response>((resolve) => {
      resolveDelayedRefresh = resolve
    })
    let listRequests = 0
    respondToFetch(/\/agent\/threads(?:\?|$)/, () => {
      listRequests += 1
      if (listRequests === 1) {
        return json(200, {
          threads: cached,
          pagination: { has_more: false, limit: 5, offset: 0, total: 5 },
        })
      }
      return delayedRefresh
    })

    renderPanel()
    await vi.waitFor(() =>
      expect(useAgentChatHistoryStore().sessions).toHaveLength(5),
    )

    await userEvent.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.showChatHistory'),
      }),
    )

    const recent = within(
      await screen.findByRole('region', {
        name: i18n.global.t('agent.historyRecent'),
      }),
    )
    await userEvent.click(
      recent.getAllByRole('button', {
        name: i18n.global.t('agent.chatOptions'),
      })[4],
    )
    await userEvent.click(
      await screen.findByRole('menuitem', { name: i18n.global.t('g.rename') }),
    )
    const input = await screen.findByRole<HTMLInputElement>('textbox', {
      name: i18n.global.t('g.rename'),
    })
    await userEvent.clear(input)
    await userEvent.type(input, 'Draft across refresh')

    resolveDelayedRefresh(
      json(200, {
        threads: refreshed,
        pagination: { has_more: false, limit: 6, offset: 0, total: 6 },
      }),
    )

    const workflows = within(
      screen.getByRole('region', { name: i18n.global.t('agent.workflows') }),
    )
    const moved = await workflows.findByRole<HTMLInputElement>('textbox', {
      name: i18n.global.t('g.rename'),
    })
    expect(moved).toHaveFocus()
    expect(moved.value).toBe('Draft across refresh')
    expect(useAgentChatHistoryStore().titleFor('th-5')).toBeUndefined()

    await userEvent.type(moved, ' committed{Enter}')
    expect(useAgentChatHistoryStore().titleFor('th-5')).toBe(
      'Draft across refresh committed',
    )
  })

  it('keeps an active Recent rename on the moved workflow row when a failed delete fallback refresh adds a newer 6th chat', async () => {
    const cached = [1, 2, 3, 4, 5].map((index) => {
      const stamp = new Date(
        Date.UTC(2026, 9, 15, 10, 5 - index, 0),
      ).toISOString()
      return {
        ...agentThread(`th-${index}`, `Cached chat ${index}`),
        created_at: stamp,
        updated_at: stamp,
        last_message_at: stamp,
        workflow_id: index === 5 ? 'wf-closed-target' : 'wf-42',
      }
    })
    const newestStamp = new Date(Date.UTC(2026, 9, 15, 10, 10, 0)).toISOString()
    const refreshed = [
      {
        ...agentThread('th-6', 'Newer chat 6'),
        created_at: newestStamp,
        updated_at: newestStamp,
        last_message_at: newestStamp,
        workflow_id: 'wf-42',
      },
      ...cached,
    ]

    let rejectDelete!: () => void
    const delayedDelete = new Promise<Response>((resolve) => {
      rejectDelete = () => resolve(json(500, { detail: 'server error' }))
    })
    respondToFetch(
      { method: 'DELETE', url: /\/agent\/threads\/th-uncached/ },
      () => delayedDelete,
      { times: 1 },
    )

    let listRequests = 0
    respondToFetch(/\/agent\/threads(?:\?|$)/, () => {
      listRequests += 1
      const threads = listRequests <= 2 ? cached : refreshed
      return json(200, {
        threads,
        pagination: {
          has_more: false,
          limit: threads.length,
          offset: 0,
          total: threads.length,
        },
      })
    })

    renderPanel()
    await vi.waitFor(() =>
      expect(useAgentChatHistoryStore().sessions).toHaveLength(5),
    )

    await send('start uncached chat')
    await vi.waitFor(() =>
      expect(useAgentConversationStore().threadId).toBe('th-1'),
    )
    useAgentConversationStore().setThreadId('th-uncached')
    useAgentChatHistoryStore().setActive('th-uncached')
    await nextTick()

    await userEvent.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.chatOptions'),
      }),
    )
    await userEvent.click(
      await screen.findByRole('menuitem', { name: i18n.global.t('g.delete') }),
    )

    await userEvent.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.showChatHistory'),
      }),
    )
    await vi.waitFor(() => expect(listRequests).toBe(2))

    const recent = within(
      await screen.findByRole('region', {
        name: i18n.global.t('agent.historyRecent'),
      }),
    )
    await userEvent.click(
      recent.getAllByRole('button', {
        name: i18n.global.t('agent.chatOptions'),
      })[4],
    )
    await userEvent.click(
      await screen.findByRole('menuitem', { name: i18n.global.t('g.rename') }),
    )
    const input = await screen.findByRole<HTMLInputElement>('textbox', {
      name: i18n.global.t('g.rename'),
    })
    await userEvent.clear(input)
    await userEvent.type(input, 'Draft across delete fallback')

    rejectDelete()

    const workflows = within(
      screen.getByRole('region', { name: i18n.global.t('agent.workflows') }),
    )
    const moved = await workflows.findByRole<HTMLInputElement>('textbox', {
      name: i18n.global.t('g.rename'),
    })
    expect(moved).toHaveFocus()
    expect(moved.value).toBe('Draft across delete fallback')
    expect(useAgentChatHistoryStore().titleFor('th-5')).toBeUndefined()

    await userEvent.type(moved, ' kept{Enter}')
    expect(useAgentChatHistoryStore().titleFor('th-5')).toBe(
      'Draft across delete fallback kept',
    )
  })

  it('preserves special characters when disambiguating duplicate workflow names in Chat history', async () => {
    addBoundTab('workflows/first/A & B.json', 'wf-ab-1')
    addBoundTab('workflows/second/A & B.json', 'wf-ab-2')
    respondToFetch(/\/agent\/threads(?:\?|$)/, () =>
      json(200, {
        ...threadList,
        threads: [
          {
            ...agentThread('th-ab-1', 'First A & B chat'),
            created_at: '2026-10-15T10:02:00Z',
            updated_at: '2026-10-15T10:02:00Z',
            last_message_at: '2026-10-15T10:02:00Z',
            workflow_id: 'wf-ab-1',
          },
          {
            ...agentThread('th-ab-2', 'Second A & B chat'),
            created_at: '2026-10-15T10:01:00Z',
            updated_at: '2026-10-15T10:01:00Z',
            last_message_at: '2026-10-15T10:01:00Z',
            workflow_id: 'wf-ab-2',
          },
        ],
        pagination: { has_more: false, limit: 2, offset: 0, total: 2 },
      }),
    )

    renderPanel()
    await nextTick()

    await userEvent.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.showChatHistory'),
      }),
    )

    const recent = within(
      await screen.findByRole('region', {
        name: i18n.global.t('agent.historyRecent'),
      }),
    )
    const secondRecentRow = await recent.findByRole('button', {
      name: 'Second A & B chat',
    })
    expect(secondRecentRow).toHaveTextContent('A & B (2)')
    expect(secondRecentRow).not.toHaveTextContent('&amp;')

    const workflows = within(
      screen.getByRole('region', { name: i18n.global.t('agent.workflows') }),
    )
    expect(workflows.getByRole('button', { name: 'A & B' })).toBeVisible()
    expect(workflows.getByRole('button', { name: 'A & B (2)' })).toBeVisible()
    expect(screen.queryByText(/&amp;/)).toBeNull()
  })
})
