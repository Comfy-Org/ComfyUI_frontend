import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, defineComponent, nextTick, ref } from 'vue'
import type { PropType } from 'vue'

import { WORKSPACE_INSET_RIGHT } from '@/composables/useWorkspaceInset'
import { i18n } from '@/i18n'
import type { SubscriptionInfo } from '@/platform/billing/composables/types'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { setStorageAccountSubject } from '@/platform/workflow/persistence/base/storageKeys'
import { api } from '@/scripts/api'
import { initializeApiKeyTeamWorkspace } from '@/workbench/extensions/agent/__tests__/apiKeyTeamWorkspace'
import { useProactiveGreetingAssignment } from '@/workbench/extensions/agent/composables/agent/useProactiveGreetingAssignment'
import type { TurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentRunModeStore } from '@/workbench/extensions/agent/stores/agent/agentRunModeStore'
import type { AgentGreetingAssignment } from '@/workbench/extensions/agent/types/proactiveGreeting'

import DockedAgentPanel from './DockedAgentPanel.vue'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('firebase/auth'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/platform/billing/composables/useBillingContext'))
const billingContext = useBillingContext()
vi.mock(import('@/platform/auth/agentAuth'))
vi.mock(
  import('@/workbench/extensions/agent/composables/agent/useProactiveGreetingAssignment'),
)

const fetchApi = vi.hoisted(() =>
  vi.fn<(route: string, init?: RequestInit) => Promise<Response>>(),
)
beforeEach(() => {
  vi.mocked(useProactiveGreetingAssignment).mockReturnValue(
    computed(() => undefined),
  )
  vi.spyOn(api, 'fetchApi').mockImplementation(fetchApi)
})

async function flushPromises() {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const rootLiveness = vi.hoisted(() => ({
  live: 0,
  maxLive: 0,
  setupFailures: 0,
}))

vi.mock(import('@/workbench/extensions/agent/AgentPanelRoot.vue'), async () => {
  const { defineComponent, h, onMounted, onUnmounted } = await import('vue')
  const { useAgentPanelRenderStore } =
    await import('@/workbench/extensions/agent/stores/agent/agentPanelRenderStore')
  return {
    __esModule: true,
    default: defineComponent({
      name: 'AgentPanelRoot',
      props: {
        proactiveAssignment: Object as PropType<AgentGreetingAssignment>,
      },
      setup(props) {
        if (rootLiveness.setupFailures > 0) {
          rootLiveness.setupFailures--
          throw new Error('panel root setup failed')
        }
        rootLiveness.live++
        rootLiveness.maxLive = Math.max(rootLiveness.maxLive, rootLiveness.live)
        onUnmounted(() => {
          rootLiveness.live--
        })
        const renderStore = useAgentPanelRenderStore()
        onMounted(() => renderStore.reach('drawn'))
        return () =>
          h('div', { 'data-testid': 'agent-panel-root-stub' }, [
            h('span', props.proactiveAssignment?.variant ?? 'unassigned'),
            h(
              'button',
              {
                onClick: () => {
                  throw new Error('panel action failed')
                },
              },
              'Fail action',
            ),
          ])
      },
    }),
  }
})

function openPanel() {
  const store = useAgentPanelStore()
  store.enabled = true
  store.consentAccepted = true
  store.isOpen = true
  return store
}

function renderPanel(props?: {
  hasOpaqueNeighbor?: boolean
  dockSide?: 'left' | 'right'
}) {
  return render(DockedAgentPanel, {
    props,
    global: { plugins: [i18n] },
  })
}

describe('DockedAgentPanel', () => {
  it('passes current assignment to the mounted root and removes it when disabled', async () => {
    const assignment = ref<AgentGreetingAssignment | undefined>({
      userId: 'user-a',
      workspaceId: 'workspace-a',
      variant: 'C',
    })
    vi.mocked(useProactiveGreetingAssignment).mockReturnValue(
      computed(() => assignment.value),
    )
    openPanel()
    renderPanel()
    expect(await screen.findByText('C')).toBeVisible()
    assignment.value = undefined
    expect(await screen.findByText('unassigned')).toBeVisible()
  })

  beforeEach(() => {
    window.innerWidth = 1024
    localStorage.clear()
    fetchApi.mockReset()
    fetchApi.mockResolvedValue(jsonResponse(404, { error: 'not found' }))
    vi.mocked(reportError).mockClear()
    rootLiveness.live = 0
    rootLiveness.maxLive = 0
    rootLiveness.setupFailures = 0
    vi.mocked(useBillingContext).mockReturnValue({
      ...billingContext,
      subscription: computed(() =>
        fromPartial<SubscriptionInfo>({
          hasFunds: false,
          agentHasFunds: false,
        }),
      ),
    })
  })

  it('docks the panel at the store width when enabled and open', async () => {
    const store = openPanel()
    renderPanel()

    const container = screen.getByTestId('docked-agent-panel')
    expect(container.style.width).toBe(`${store.width}px`)
    expect(container).toHaveClass('docked-agent-panel')
    expect(
      await screen.findByTestId('agent-panel-root-stub', undefined, {
        timeout: 5000,
      }),
    ).toBeTruthy()
  })

  it('keeps the panel usable as an overlay when the dock cannot fit', async () => {
    const store = openPanel()
    renderPanel()

    const root = await screen.findByTestId('agent-panel-root-stub')
    window.innerWidth = 400
    window.dispatchEvent(new Event('resize'))
    await nextTick()

    const container = screen.getByTestId('docked-agent-panel')
    expect(store.isVisible).toBe(true)
    expect(container.style.width).toBe('400px')
    expect(
      document.documentElement.style.getPropertyValue(WORKSPACE_INSET_RIGHT),
    ).toBe('0px')
    expect(screen.getByTestId('agent-panel-root-stub')).toBe(root)
    expect(rootLiveness.maxLive).toBe(1)
  })

  it('restores the server run mode when the panel initializes', async () => {
    fetchApi.mockResolvedValueOnce(
      jsonResponse(200, { mode: 'auto_limited', credit_limit: 25 }),
    )
    openPanel()
    renderPanel()

    const runMode = useAgentRunModeStore()
    await vi.waitFor(() => expect(runMode.mode).toBe('auto_limited'))
    expect(runMode.creditLimit).toBe(25)
    expect(fetchApi).toHaveBeenCalledWith(
      '/agent/run-mode',
      expect.objectContaining({ method: 'GET' }),
    )
  })

  it('shows the server run mode when the workspace resolves during the first load', async () => {
    let completeFirstLoad!: (response: Response) => void
    fetchApi
      .mockReturnValueOnce(
        new Promise((resolve) => {
          completeFirstLoad = resolve
        }),
      )
      .mockImplementation(async () =>
        jsonResponse(200, { mode: 'auto', credit_limit: null }),
      )
    openPanel()
    renderPanel()
    await vi.waitFor(() => expect(fetchApi).toHaveBeenCalledOnce())

    await initializeApiKeyTeamWorkspace('ws-team', 'user-1')
    const runMode = useAgentRunModeStore()
    await vi.waitFor(() => expect(runMode.mode).toBe('auto'))
    completeFirstLoad(
      jsonResponse(200, { mode: 'auto_limited', credit_limit: 25 }),
    )
    await flushPromises()

    expect(runMode.mode).toBe('auto')
    expect(runMode.creditLimit).toBeNull()
  })

  it('reloads the run mode after the account bounces away and back in one tick', async () => {
    setStorageAccountSubject('user-1')
    onTestFinished(() => setStorageAccountSubject(undefined))
    let completeFirstLoad!: (response: Response) => void
    fetchApi
      .mockReturnValueOnce(
        new Promise((resolve) => {
          completeFirstLoad = resolve
        }),
      )
      .mockImplementation(async () =>
        jsonResponse(200, { mode: 'auto', credit_limit: null }),
      )
    openPanel()
    renderPanel()
    await vi.waitFor(() => expect(fetchApi).toHaveBeenCalledOnce())

    setStorageAccountSubject('user-2')
    setStorageAccountSubject('user-1')
    const runMode = useAgentRunModeStore()
    await vi.waitFor(() => expect(runMode.mode).toBe('auto'))
    completeFirstLoad(
      jsonResponse(200, { mode: 'auto_limited', credit_limit: 25 }),
    )
    await flushPromises()

    expect(runMode.mode).toBe('auto')
    expect(runMode.creditLimit).toBeNull()
  })

  it('reports non-404 run mode load failures', async () => {
    fetchApi.mockResolvedValueOnce(jsonResponse(500, { error: 'failed' }))
    openPanel()
    renderPanel()

    await vi.waitFor(() =>
      expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
        surface: 'agent',
        errorType: 'agent_run_mode_load_failure',
      }),
    )
  })

  it('publishes its width for portaled overlays only while docked', async () => {
    const store = openPanel()
    renderPanel()

    expect(
      document.documentElement.style.getPropertyValue(WORKSPACE_INSET_RIGHT),
    ).toBe(`${store.width}px`)

    store.isOpen = false
    await nextTick()

    expect(
      document.documentElement.style.getPropertyValue(WORKSPACE_INSET_RIGHT),
    ).toBe('0px')
  })

  it('does not mount the Agent root until the panel opens', async () => {
    const store = openPanel()
    store.isOpen = false
    renderPanel()

    expect(screen.queryByTestId('docked-agent-panel')).toBeNull()
    expect(screen.queryByTestId('agent-panel-root-stub')).toBeNull()

    store.isOpen = true
    await nextTick()

    expect(await screen.findByTestId('agent-panel-root-stub')).toBeTruthy()
  })

  it('replaces a panel root that throws while mounting with a reported, retryable error', async () => {
    rootLiveness.setupFailures = 1
    openPanel()
    renderPanel()

    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(screen.getByText('The agent panel failed to load.')).toBeVisible()
    expect(screen.queryByTestId('agent-panel-root-stub')).toBeNull()
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'panel root setup failed' }),
      { surface: 'agent', errorType: 'failure_mounting_agent_panel' },
    )

    await userEvent.click(retry)

    expect(await screen.findByTestId('agent-panel-root-stub')).toBeVisible()
    expect(screen.queryByText('The agent panel failed to load.')).toBeNull()
  })

  it('leaves errors raised after the panel root has drawn to the app handler', async () => {
    const errorHandler = vi.fn()
    openPanel()
    render(DockedAgentPanel, {
      global: { plugins: [i18n], config: { errorHandler } },
    })
    await screen.findByTestId('agent-panel-root-stub')

    await userEvent.click(screen.getByRole('button', { name: 'Fail action' }))

    expect(errorHandler).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'panel action failed' }),
      expect.anything(),
      expect.anything(),
    )
    expect(screen.getByTestId('agent-panel-root-stub')).toBeVisible()
    expect(reportError).not.toHaveBeenCalled()
  })

  it('renders nothing while the feature is disabled', () => {
    const store = openPanel()
    store.enabled = false
    renderPanel()

    expect(screen.queryByTestId('docked-agent-panel')).toBeNull()
  })

  it('resizes via pointer drag on the handle, clamped to the width bounds', async () => {
    // Wide enough that the upper bound is the panel max, not the viewport.
    // Restored below: leaving it set makes every later test in this file
    // depend on execution order.
    const realInnerWidth = window.innerWidth
    onTestFinished(() => {
      window.innerWidth = realInnerWidth
    })
    window.innerWidth = 1920
    const store = openPanel()
    const user = userEvent.setup()
    renderPanel()

    const handle = screen.getByTestId('agent-panel-resize-handle')
    handle.setPointerCapture = () => {}

    await user.pointer({
      keys: '[MouseLeft>]',
      target: handle,
      coords: { x: 800, y: 10 },
    })
    await user.pointer({ coords: { x: 750, y: 10 } })
    expect(store.width).toBe(470)

    await user.pointer({ coords: { x: -2000, y: 10 } })
    expect(store.width).toBe(960)

    await user.pointer({ coords: { x: 3000, y: 10 } })
    expect(store.width).toBe(420)

    await fireEvent(handle, new Event('lostpointercapture'))
    await user.pointer({ coords: { x: 800, y: 10 } })
    expect(store.width).toBe(420)
  })

  it('places the resize handle on the right edge and widens rightward when docked on the left', async () => {
    const realInnerWidth = window.innerWidth
    onTestFinished(() => {
      window.innerWidth = realInnerWidth
    })
    window.innerWidth = 1920
    const store = openPanel()
    const user = userEvent.setup()
    renderPanel({ dockSide: 'left' })

    const panel = screen.getByTestId('docked-agent-panel')
    const handle = screen.getByTestId('agent-panel-resize-handle')
    expect(panel).toHaveAttribute('data-dock-side', 'left')
    expect(handle).toHaveAttribute('data-handle-side', 'right')
    expect(handle).toHaveClass('right-0')

    handle.setPointerCapture = () => {}
    await user.pointer({
      keys: '[MouseLeft>]',
      target: handle,
      coords: { x: 600, y: 10 },
    })
    await user.pointer({ coords: { x: 660, y: 10 } })
    expect(store.width).toBe(480)

    await user.pointer({ coords: { x: 2000, y: 10 } })
    expect(store.width).toBe(960)

    await user.pointer({ coords: { x: 0, y: 10 } })
    expect(store.width).toBe(420)
  })

  it.for([
    { dockSide: 'right', dragToX: 0 },
    { dockSide: 'left', dragToX: 1440 },
  ] as const)(
    'caps pointer drag below the overlay threshold when docked on the $dockSide so the resize handle survives close and reopen',
    async ({ dockSide, dragToX }) => {
      const realInnerWidth = window.innerWidth
      onTestFinished(() => {
        window.innerWidth = realInnerWidth
      })
      window.innerWidth = 1440
      const store = openPanel()
      store.setReservedWorkspaceWidth(610)
      const user = userEvent.setup()
      renderPanel({ dockSide })

      const handle = screen.getByTestId('agent-panel-resize-handle')
      handle.setPointerCapture = () => {}

      await user.pointer({
        keys: '[MouseLeft>]',
        target: handle,
        coords: { x: 700, y: 10 },
      })
      await user.pointer({
        coords: { x: dragToX, y: 10 },
      })

      expect(store.width).toBe(670)
      expect(store.isOverlay).toBe(false)
      expect(screen.getByTestId('agent-panel-resize-handle')).toBeVisible()

      await user.pointer({ keys: '[/MouseLeft]' })

      store.close('topbar_button')
      await nextTick()
      store.open('topbar_button')
      await nextTick()

      expect(store.isOverlay).toBe(false)
      expect(store.width).toBe(670)
      expect(screen.getByTestId('agent-panel-resize-handle')).toBeVisible()
    },
  )

  it('keeps displayed width and drag limit aligned when properties opens after widening agent', async () => {
    const realInnerWidth = window.innerWidth
    onTestFinished(() => {
      window.innerWidth = realInnerWidth
    })
    window.innerWidth = 1440
    const store = openPanel()
    store.setReservedWorkspaceWidth(369)
    store.setWidth(800)
    const user = userEvent.setup()
    renderPanel({ dockSide: 'right' })

    expect(store.width).toBe(800)

    store.setReservedWorkspaceWidth(610)
    await nextTick()
    expect(store.width).toBe(670)
    expect(store.isOverlay).toBe(false)

    const handle = screen.getByTestId('agent-panel-resize-handle')
    handle.setPointerCapture = () => {}

    await user.pointer({
      keys: '[MouseLeft>]',
      target: handle,
      coords: { x: 700, y: 10 },
    })
    await user.pointer({ coords: { x: 699, y: 10 } })
    await user.pointer({ keys: '[/MouseLeft]' })

    expect(store.width).toBe(670)

    store.setReservedWorkspaceWidth(369)
    await nextTick()
    expect(store.width).toBe(800)

    store.setReservedWorkspaceWidth(610)
    await nextTick()
    expect(store.width).toBe(670)

    await user.pointer({
      keys: '[MouseLeft>]',
      target: handle,
      coords: { x: 700, y: 10 },
    })
    await user.pointer({ coords: { x: 720, y: 10 } })
    await user.pointer({ keys: '[/MouseLeft]' })

    expect(store.width).toBe(650)
  })

  it('stops a drag at the canvas floor at 700px when no outer side panel is open', async () => {
    const realInnerWidth = window.innerWidth
    onTestFinished(() => {
      window.innerWidth = realInnerWidth
    })
    window.innerWidth = 700
    const store = openPanel()
    store.setReservedWorkspaceWidth(56)
    const user = userEvent.setup()
    renderPanel()

    const handle = screen.getByTestId('agent-panel-resize-handle')
    handle.setPointerCapture = () => {}

    await user.pointer({
      keys: '[MouseLeft>]',
      target: handle,
      coords: { x: 280, y: 10 },
    })
    await user.pointer({ coords: { x: 0, y: 10 } })

    expect(store.isOverlay).toBe(false)
    expect(store.width).toBe(700 - 56 - 160)
    expect(screen.getByTestId('docked-agent-panel')).not.toHaveClass('fixed')
    expect(
      document.documentElement.style.getPropertyValue(WORKSPACE_INSET_RIGHT),
    ).toBe(`${700 - 56 - 160}px`)
  })

  it('anchors overlay to the left and publishes zero right workspace inset when docked on the left', async () => {
    const store = openPanel()
    const { rerender } = renderPanel({ dockSide: 'left' })

    expect(
      document.documentElement.style.getPropertyValue(WORKSPACE_INSET_RIGHT),
    ).toBe('0px')

    await rerender({ dockSide: 'right' })
    expect(
      document.documentElement.style.getPropertyValue(WORKSPACE_INSET_RIGHT),
    ).toBe(`${store.width}px`)

    await rerender({ dockSide: 'left' })
    window.innerWidth = 400
    window.dispatchEvent(new Event('resize'))
    await nextTick()

    const panel = screen.getByTestId('docked-agent-panel')
    expect(panel).toHaveClass('left-0')
    expect(panel).not.toHaveClass('right-0')
    expect(
      document.documentElement.style.getPropertyValue(WORKSPACE_INSET_RIGHT),
    ).toBe('0px')
  })

  it.for(['pointerup', 'pointercancel'] as const)(
    'stops resizing on document %s',
    async (terminationEvent) => {
      window.innerWidth = 1920
      const store = openPanel()
      const user = userEvent.setup()
      renderPanel()

      const handle = screen.getByTestId('agent-panel-resize-handle')
      handle.setPointerCapture = () => {}
      await user.pointer({
        keys: '[MouseLeft>]',
        target: handle,
        coords: { x: 800, y: 10 },
      })
      await user.pointer({ coords: { x: 750, y: 10 } })
      expect(store.width).toBe(470)

      await fireEvent(document, new PointerEvent(terminationEvent))
      await user.pointer({ coords: { x: 700, y: 10 } })

      expect(store.width).toBe(470)
    },
  )

  it('settles to one live root and the live turn survives both mode switches through rehydration', async () => {
    openPanel()
    const linearMode = ref(false)
    const GraphHost = defineComponent({
      components: { DockedAgentPanel },
      setup: () => ({ linearMode }),
      template: `<div v-show="!linearMode"><DockedAgentPanel v-if="!linearMode" /></div>`,
    })
    const DualHostHarness = defineComponent({
      components: { GraphHost, DockedAgentPanel },
      setup: () => ({ linearMode }),
      template: `
        <GraphHost />
        <DockedAgentPanel v-if="linearMode" />
      `,
    })

    render(DualHostHarness, { global: { plugins: [i18n] } })
    await screen.findByTestId('agent-panel-root-stub')
    expect(screen.getAllByTestId('docked-agent-panel')).toHaveLength(1)

    const conversation = useAgentConversationStore()
    conversation.setThreadId('th-1')
    conversation.startTurn('turn-live' as TurnId)
    expect(conversation.activeTurnId).toBe('turn-live')

    linearMode.value = true
    await nextTick()
    await vi.waitFor(() => expect(rootLiveness.live).toBe(1))
    expect(rootLiveness.maxLive).toBe(1)
    expect(rootLiveness.live).toBe(1)
    expect(screen.getAllByTestId('docked-agent-panel')).toHaveLength(1)
    await vi.waitFor(() => expect(conversation.activeTurnId).toBe('turn-live'))
    await Promise.resolve()
    expect(conversation.activeTurnId).toBe('turn-live')

    linearMode.value = false
    await nextTick()
    await vi.waitFor(() => expect(rootLiveness.live).toBe(1))
    expect(rootLiveness.live).toBe(1)
    expect(screen.getAllByTestId('docked-agent-panel')).toHaveLength(1)
    await vi.waitFor(() => expect(conversation.activeTurnId).toBe('turn-live'))
    await Promise.resolve()
    expect(conversation.activeTurnId).toBe('turn-live')
  })
})
