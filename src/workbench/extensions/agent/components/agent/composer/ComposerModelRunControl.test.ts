import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/vue'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'
import { nextTick } from 'vue'

import { useTelemetry } from '@comfyorg/telemetry'
import { useToast } from '@/components/ui/toast/toastStore'
import { i18n } from '@/i18n'
import { api } from '@/scripts/api'
import type { AgentModelFeatures } from '@/workbench/extensions/agent/schemas/agentModelFeaturesSchema'
import { useAgentModelSelectionStore } from '@/workbench/extensions/agent/stores/agent/agentModelSelectionStore'
import { useAgentRunModeStore } from '@/workbench/extensions/agent/stores/agent/agentRunModeStore'

import ComposerModelRunControl from './ComposerModelRunControl.vue'

vi.mock(import('@/composables/auth/useCurrentUser'))
vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/workbench/extensions/agent/services/agent/agentAuth'))

const fetchApi = vi.mocked(api.fetchApi)
const telemetryProvider = useTelemetry()
assert.exists(telemetryProvider)
const telemetry = vi.mocked(telemetryProvider)

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

function dialFeatures(
  overrides: Partial<AgentModelFeatures> = {}
): AgentModelFeatures {
  return {
    schema: 1,
    max_age_s: 300,
    stale_max_s: 86400,
    target: 'cloud',
    enabled: true,
    default_selection: 'default',
    selections: [
      {
        id: 'default',
        kind: 'option',
        label: 'Default',
        description: 'Recommended, high intelligence',
        send: { model_id: 'opus-5-5-v1', option_id: 'default' }
      },
      {
        id: 'fast',
        kind: 'option',
        label: 'Fast',
        description: '90% cheaper',
        send: { model_id: 'deepseek-v4.1-flash-v1', option_id: 'fast' }
      },
      {
        id: 'opus-5-5',
        kind: 'model',
        label: 'Claude Opus 5.5',
        send: { model_id: 'opus-5-5-v1', option_id: 'opus-5-5' }
      },
      {
        id: 'sonnet-5-5',
        kind: 'model',
        label: 'Claude Sonnet 5.5',
        send: { model_id: 'sonnet-5-5-v1', option_id: 'sonnet-5-5' }
      },
      {
        id: 'deepseek-flash',
        kind: 'model',
        label: 'DeepSeek v4.1 Flash',
        send: {
          model_id: 'deepseek-v4.1-flash-v1',
          option_id: 'deepseek-flash'
        }
      }
    ],
    ...overrides
  }
}

function mountControl() {
  const rendered = render(ComposerModelRunControl, {
    global: { plugins: [i18n] }
  })
  onTestFinished(async () => {
    rendered.unmount()
    await nextTick()
  })
  return rendered
}

async function seedEnabledModels(
  features: AgentModelFeatures = dialFeatures(),
  threadId: string | null = null
) {
  fetchApi.mockImplementation(async (route, init) => {
    if (typeof route === 'string' && route.startsWith('/agent/features')) {
      return jsonResponse(200, features)
    }
    if (
      typeof route === 'string' &&
      (route === '/agent/model-preference' ||
        route.endsWith('/model-selection')) &&
      init?.method === 'PUT'
    ) {
      const body = JSON.parse(String(init.body)) as { option_id: string }
      return jsonResponse(200, { selection: body.option_id })
    }
    return jsonResponse(404, { error: 'not found' })
  })
  const modelStore = useAgentModelSelectionStore()
  await modelStore.load(threadId, { force: true })
  return modelStore
}

describe('ComposerModelRunControl', () => {
  beforeEach(() => {
    localStorage.clear()
    useToast().dismissAll()
    fetchApi.mockReset()
    fetchApi.mockImplementation(async () =>
      jsonResponse(404, { error: 'not found' })
    )
    telemetry.trackAgentRunModeChanged.mockClear()
  })

  it('falls back to run-permissions-only when model features are unavailable (404)', async () => {
    const user = userEvent.setup()
    await useAgentModelSelectionStore().load(null)
    mountControl()

    const trigger = screen.getByRole('button', { name: 'Ask' })
    expect(trigger).toBeVisible()
    expect(within(trigger).queryByText('|')).not.toBeInTheDocument()

    await user.click(trigger)
    const menu = await screen.findByRole('menu')
    expect(
      within(menu).queryByRole('group', { name: 'Model' })
    ).not.toBeInTheDocument()
    expect(
      within(menu).getByRole('group', { name: 'Run permissions' })
    ).toBeVisible()
  })

  it('renders a combined text trigger and both Model and Run permissions groups when features are enabled', async () => {
    const user = userEvent.setup()
    await seedEnabledModels()
    mountControl()

    const trigger = screen.getByRole('button', { name: 'Default | Ask' })
    expect(trigger).toBeVisible()
    expect(within(trigger).getByText('Default')).toBeVisible()
    expect(within(trigger).getByText('|')).toBeVisible()
    expect(within(trigger).getByText('Ask')).toBeVisible()
    expect(within(trigger).getByTestId('model-run-chevron')).toBeInTheDocument()

    await user.click(trigger)
    const menu = await screen.findByRole('menu')
    expect(menu).toHaveClass('bg-background')
    expect(menu).not.toHaveClass('bg-secondary')
    expect(within(menu).queryAllByRole('button')).toHaveLength(0)

    const modelGroup = within(menu).getByRole('group', { name: 'Model' })
    const modelItems = within(modelGroup).getAllByRole('menuitemradio')
    expect(modelItems.map((item) => item.textContent.trim())).toEqual([
      'DefaultRecommended, high intelligence',
      'Fast90% cheaper',
      'Claude Opus 5.5',
      'Claude Sonnet 5.5',
      'DeepSeek v4.1 Flash'
    ])

    const defaultItem = within(modelGroup).getByRole('menuitemradio', {
      name: /Default/
    })
    const fastItem = within(modelGroup).getByRole('menuitemradio', {
      name: /Fast/
    })
    expect(defaultItem).toBeChecked()
    expect(fastItem).not.toBeChecked()
    expect(
      within(defaultItem).getByTestId('menu-item-indicator')
    ).not.toHaveClass('invisible')
    expect(within(fastItem).getByTestId('menu-item-indicator')).toHaveClass(
      'invisible'
    )

    const runGroup = within(menu).getByRole('group', {
      name: 'Run permissions'
    })
    expect(
      within(runGroup)
        .getAllByRole('menuitemradio')
        .map((item) => item.textContent.trim())
    ).toEqual([
      'Ask firstApprove each workflow run',
      'Auto-runRuns workflows without asking'
    ])
  })

  it('renders named groups from features.groups with ungrouped selections first and show_model subtitles', async () => {
    const user = userEvent.setup()
    await seedEnabledModels(
      dialFeatures({
        groups: [
          { id: 'recommended', label: 'Recommended' },
          { id: 'models', label: 'Models' }
        ],
        selections: [
          {
            id: 'default',
            kind: 'option',
            label: 'Default',
            show_model: true,
            model_label: 'Claude Opus 5.5',
            send: { model_id: 'opus-5-5-v1', option_id: 'default' }
          },
          {
            id: 'fast',
            kind: 'option',
            label: 'Fast',
            description: '90% cheaper',
            group: 'recommended',
            send: { model_id: 'deepseek-v4.1-flash-v1', option_id: 'fast' }
          },
          {
            id: 'sonnet-5-5',
            kind: 'model',
            label: 'Claude Sonnet 5.5',
            group: 'models',
            send: { model_id: 'sonnet-5-5-v1', option_id: 'sonnet-5-5' }
          }
        ]
      })
    )
    mountControl()

    await user.click(screen.getByRole('button', { name: 'Default | Ask' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByText('Model')).toBeVisible()
    expect(within(menu).getByText('Recommended')).toBeVisible()
    expect(within(menu).getByText('Models')).toBeVisible()

    const radioTexts = within(menu)
      .getAllByRole('menuitemradio')
      .slice(0, 3)
      .map((item) => item.textContent.trim())
    expect(radioTexts).toEqual([
      'DefaultClaude Opus 5.5',
      'Fast90% cheaper',
      'Claude Sonnet 5.5'
    ])
  })

  it('persists a model pick via PUT /agent/model-preference and updates trigger and turnModelSelection without calling run-mode', async () => {
    const user = userEvent.setup()
    const modelStore = await seedEnabledModels()
    fetchApi.mockClear()
    mountControl()
    const runModeStore = useAgentRunModeStore()

    await user.click(screen.getByRole('button', { name: 'Default | Ask' }))
    await user.click(
      await screen.findByRole('menuitemradio', {
        name: /DeepSeek v4\.1 Flash/
      })
    )

    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    )
    expect(
      screen.getByRole('button', { name: 'DeepSeek v4.1 Flash | Ask' })
    ).toBeVisible()
    expect(modelStore.turnModelSelection).toEqual({
      model_id: 'deepseek-v4.1-flash-v1',
      option_id: 'deepseek-flash'
    })
    expect(fetchApi).toHaveBeenCalledWith(
      '/agent/model-preference',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({
          model_id: 'deepseek-v4.1-flash-v1',
          option_id: 'deepseek-flash'
        })
      })
    )
    expect(runModeStore.mode).toBe('ask_approval')
    expect(telemetry.trackAgentRunModeChanged).not.toHaveBeenCalled()
  })

  it('blocks concurrent model picks with busy feedback while a model save is in flight', async () => {
    const user = userEvent.setup()
    await seedEnabledModels()
    let resolvePut!: (response: Response) => void
    fetchApi.mockImplementation(async (route, init) => {
      if (route === '/agent/model-preference' && init?.method === 'PUT') {
        return new Promise<Response>((resolve) => {
          resolvePut = resolve
        })
      }
      return jsonResponse(404, { error: 'not found' })
    })
    fetchApi.mockClear()
    mountControl()

    await user.click(screen.getByRole('button', { name: 'Default | Ask' }))
    const fast = await screen.findByRole('menuitemradio', { name: /Fast/ })
    const sonnet = screen.getByRole('menuitemradio', {
      name: /Claude Sonnet 5\.5/
    })
    await user.click(fast)

    expect(screen.getByRole('status')).toHaveTextContent('Saving')
    expect(fast).toHaveAttribute('aria-busy', 'true')
    expect(fast).toHaveAttribute('aria-disabled', 'true')
    expect(sonnet).toHaveAttribute('aria-disabled', 'true')
    await user.click(sonnet)
    expect(fetchApi).toHaveBeenCalledTimes(1)

    resolvePut(jsonResponse(200, { selection: 'fast' }))
    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    )
    expect(screen.getByRole('button', { name: 'Fast | Ask' })).toBeVisible()
  })

  it('shows a toast and refreshes options when a model pick returns 422 model_unavailable', async () => {
    const user = userEvent.setup()
    await seedEnabledModels()
    fetchApi.mockImplementation(async (route, init) => {
      if (route === '/agent/model-preference' && init?.method === 'PUT') {
        return jsonResponse(422, {
          code: 'model_unavailable',
          error: 'the requested model is not available'
        })
      }
      if (typeof route === 'string' && route.startsWith('/agent/features')) {
        return jsonResponse(
          200,
          dialFeatures({
            selections: [
              {
                id: 'default',
                kind: 'option',
                label: 'Default',
                description: 'Recommended, high intelligence',
                send: { model_id: 'opus-5-5-v1', option_id: 'default' }
              }
            ]
          })
        )
      }
      return jsonResponse(404, { error: 'not found' })
    })
    mountControl()

    await user.click(screen.getByRole('button', { name: 'Default | Ask' }))
    await user.click(await screen.findByRole('menuitemradio', { name: /Fast/ }))

    await waitFor(() =>
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({
          kind: 'error',
          title: i18n.global.t('agent.modelUnavailable')
        })
      )
    )
    expect(screen.getByRole('menu')).toBeVisible()
    expect(
      screen.queryByRole('menuitemradio', { name: /Fast/ })
    ).not.toBeInTheDocument()
  })

  it('shows a toast and collapses to run permissions when a model pick returns 422 model_selection_disabled', async () => {
    const user = userEvent.setup()
    await seedEnabledModels()
    fetchApi.mockImplementation(async (route, init) => {
      if (route === '/agent/model-preference' && init?.method === 'PUT') {
        return jsonResponse(422, {
          code: 'model_selection_disabled',
          error: 'model selection is not enabled for this caller'
        })
      }
      if (typeof route === 'string' && route.startsWith('/agent/features')) {
        return jsonResponse(200, {
          schema: 1,
          enabled: false,
          selections: []
        })
      }
      return jsonResponse(404, { error: 'not found' })
    })
    mountControl()

    await user.click(screen.getByRole('button', { name: 'Default | Ask' }))
    await user.click(await screen.findByRole('menuitemradio', { name: /Fast/ }))

    await waitFor(() =>
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({
          kind: 'error',
          title: i18n.global.t('agent.modelSelectionDisabled')
        })
      )
    )
    expect(screen.getByRole('button', { name: 'Ask' })).toBeVisible()
  })

  it('shows a toast and collapses to run permissions when a model pick returns 404 not_supported', async () => {
    const user = userEvent.setup()
    await seedEnabledModels()
    fetchApi.mockImplementation(async (route, init) => {
      if (route === '/agent/model-preference' && init?.method === 'PUT') {
        return jsonResponse(404, { error: 'not found' })
      }
      return jsonResponse(404, { error: 'not found' })
    })
    mountControl()

    await user.click(screen.getByRole('button', { name: 'Default | Ask' }))
    await user.click(await screen.findByRole('menuitemradio', { name: /Fast/ }))

    await waitFor(() =>
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({
          kind: 'error',
          title: i18n.global.t('agent.modelSelectionDisabled')
        })
      )
    )
    expect(screen.getByRole('button', { name: 'Ask' })).toBeVisible()
  })

  it('shows a generic error toast and keeps the prior model when save fails with 500', async () => {
    const user = userEvent.setup()
    await seedEnabledModels()
    fetchApi.mockImplementation(async (route, init) => {
      if (route === '/agent/model-preference' && init?.method === 'PUT') {
        return jsonResponse(500, { error: 'internal error' })
      }
      return jsonResponse(404, { error: 'not found' })
    })
    mountControl()

    await user.click(screen.getByRole('button', { name: 'Default | Ask' }))
    await user.click(await screen.findByRole('menuitemradio', { name: /Fast/ }))

    await waitFor(() =>
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({
          kind: 'error',
          title: i18n.global.t('agent.modelSaveFailed')
        })
      )
    )
    expect(screen.getByRole('menu')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Default | Ask' })).toBeVisible()
  })

  it('shows a loading state while features are loading and a retryable error state on 503', async () => {
    const user = userEvent.setup()
    let resolveLoad!: (response: Response) => void
    fetchApi.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveLoad = resolve
      })
    )
    const modelStore = useAgentModelSelectionStore()
    const loading = modelStore.load(null)
    mountControl()

    await user.click(screen.getByRole('button', { name: 'Ask' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByText('Loading models...')).toBeVisible()
    expect(screen.getByRole('status')).toHaveTextContent('Loading models...')

    resolveLoad(jsonResponse(503, { error: 'temporarily unavailable' }))
    await loading

    expect(await within(menu).findByText('Could not load models')).toBeVisible()
    const retryItem = within(menu).getByRole('menuitem', { name: 'Retry' })
    expect(retryItem).toBeVisible()

    fetchApi.mockResolvedValueOnce(jsonResponse(200, dialFeatures()))
    await user.click(retryItem)

    expect(
      await screen.findByRole('button', { name: 'Default | Ask' })
    ).toBeVisible()
    expect(screen.getByRole('menuitemradio', { name: /Default/ })).toBeChecked()
  })

  it('persists Auto-run and Ask first through the run-mode store while keeping the selected model', async () => {
    const user = userEvent.setup()
    await seedEnabledModels(
      dialFeatures({
        selected: { selection: 'deepseek-flash', source: 'thread' }
      }),
      'thread-1'
    )
    mountControl()
    const runModeStore = useAgentRunModeStore()

    await user.click(
      screen.getByRole('button', { name: 'DeepSeek v4.1 Flash | Ask' })
    )
    await user.click(
      await screen.findByRole('menuitemradio', { name: /Auto-run/ })
    )

    await waitFor(() => expect(runModeStore.mode).toBe('auto'))
    expect(
      await screen.findByRole('button', {
        name: 'DeepSeek v4.1 Flash | Auto'
      })
    ).toBeVisible()
    expect(telemetry.trackAgentRunModeChanged).toHaveBeenCalledExactlyOnceWith({
      from: 'ask_approval',
      to: 'auto'
    })

    await user.click(
      screen.getByRole('button', { name: 'DeepSeek v4.1 Flash | Auto' })
    )
    await user.click(
      await screen.findByRole('menuitemradio', { name: /Ask first/ })
    )

    await waitFor(() => expect(runModeStore.mode).toBe('ask_approval'))
    expect(
      await screen.findByRole('button', {
        name: 'DeepSeek v4.1 Flash | Ask'
      })
    ).toBeVisible()
    expect(telemetry.trackAgentRunModeChanged).toHaveBeenLastCalledWith({
      from: 'auto',
      to: 'ask_approval'
    })
  })

  it.for([
    ['ask_approval', 'Default | Ask', 'Change model · Ask for permission'],
    [
      'auto',
      'Default | Auto',
      'Change model · Run workflow without permission'
    ],
    [
      'auto_limited',
      'Default | Auto (limited)',
      'Change model · Ask when credit limit is reached'
    ]
  ] as const)(
    'shows the combined trigger label and tooltip copy for %s when models are enabled',
    async ([mode, triggerName, tooltipCopy]) => {
      const user = userEvent.setup()
      await useAgentRunModeStore().save(
        mode,
        mode === 'auto_limited' ? 450 : null
      )
      await seedEnabledModels()
      mountControl()

      await user.hover(screen.getByRole('button', { name: triggerName }))
      expect(await screen.findByRole('tooltip')).toHaveTextContent(tooltipCopy)
    }
  )
})
