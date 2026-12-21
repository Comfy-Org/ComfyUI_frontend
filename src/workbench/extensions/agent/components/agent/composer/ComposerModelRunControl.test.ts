import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/vue'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { nextTick } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { i18n } from '@/i18n'
import { api } from '@/scripts/api'
import type { AgentModelFeatures } from '@/workbench/extensions/agent/schemas/agentModelFeaturesSchema'
import { useAgentModelSelectionStore } from '@/workbench/extensions/agent/stores/agent/agentModelSelectionStore'
import { useAgentRunModeStore } from '@/workbench/extensions/agent/stores/agent/agentRunModeStore'

import ComposerModelRunControl from './ComposerModelRunControl.vue'
import RunModePopover from './RunModePopover.vue'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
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
    headers: { 'Content-Type': 'application/json' },
  })
}

function dialFeatures(
  overrides: Partial<AgentModelFeatures> = {},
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
        send: { model_id: 'opus-5-5-v1', option_id: 'default' },
      },
      {
        id: 'fast',
        kind: 'option',
        label: 'Fast',
        description: '90% cheaper',
        send: { model_id: 'deepseek-v4.1-flash-v1', option_id: 'fast' },
      },
      {
        id: 'opus-5-5',
        kind: 'model',
        label: 'Claude Opus 5.5',
        send: { model_id: 'opus-5-5-v1', option_id: 'opus-5-5' },
      },
      {
        id: 'sonnet-5-5',
        kind: 'model',
        label: 'Claude Sonnet 5.5',
        send: { model_id: 'sonnet-5-5-v1', option_id: 'sonnet-5-5' },
      },
      {
        id: 'deepseek-flash',
        kind: 'model',
        label: 'DeepSeek v4.1 Flash',
        send: {
          model_id: 'deepseek-v4.1-flash-v1',
          option_id: 'deepseek-flash',
        },
      },
    ],
    ...overrides,
  }
}

function mountControl() {
  const rendered = render(ComposerModelRunControl, {
    global: { plugins: [i18n] },
  })
  onTestFinished(async () => {
    rendered.unmount()
    await nextTick()
  })
  return rendered
}

async function seedEnabledModels(
  features: AgentModelFeatures = dialFeatures(),
  threadId: string | null = null,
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
      jsonResponse(404, { error: 'not found' }),
    )
    telemetry.trackAgentRunModeChanged.mockClear()
  })

  it.for([
    {
      label: '404',
      mock: () =>
        fetchApi.mockResolvedValueOnce(
          jsonResponse(404, { error: 'not found' }),
        ),
    },
    {
      label: 'enabled: false without selections',
      mock: () =>
        fetchApi.mockResolvedValueOnce(jsonResponse(200, { enabled: false })),
    },
    {
      label: 'empty selections',
      mock: () =>
        fetchApi.mockResolvedValueOnce(
          jsonResponse(200, { enabled: true, selections: [] }),
        ),
    },
    {
      label: 'network failure',
      mock: () =>
        fetchApi.mockRejectedValueOnce(new TypeError('Failed to fetch')),
    },
    {
      label: '503 load error',
      mock: () =>
        fetchApi.mockResolvedValueOnce(
          jsonResponse(503, { error: 'temporarily unavailable' }),
        ),
    },
    {
      label: 'invalid features payload',
      mock: () =>
        fetchApi.mockResolvedValueOnce(
          jsonResponse(200, { enabled: 'not-a-boolean' }),
        ),
    },
  ])(
    'renders the original RunModePopover control and menu when model features fail or are unavailable ($label)',
    async ({ mock }) => {
      const user = userEvent.setup()
      mock()
      await useAgentModelSelectionStore().load(null)
      mountControl()

      const trigger = screen.getByRole('button', { name: 'Ask' })
      expect(trigger).toBeVisible()
      expect(trigger).toHaveClass('gap-1')
      expect(within(trigger).queryByText('|')).not.toBeInTheDocument()
      expect(
        within(trigger).getByTestId('run-mode-chevron'),
      ).toBeInTheDocument()
      expect(
        within(trigger).queryByTestId('model-run-chevron'),
      ).not.toBeInTheDocument()

      await user.hover(trigger)
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        'Ask for permission',
      )

      await user.click(trigger)
      const menu = await screen.findByRole('menu')
      expect(menu).toHaveClass('bg-background', 'w-80')
      expect(menu).toHaveAccessibleDescription(
        'Choose when the agent needs your consent',
      )
      expect(
        within(menu).queryByRole('group', { name: 'Model' }),
      ).not.toBeInTheDocument()
      expect(within(menu).queryByRole('menuitem', { name: 'Retry' })).toBeNull()
      expect(within(menu).queryByText(/Could not load/i)).toBeNull()
      expect(
        within(menu).getByRole('menuitemradio', {
          name: /Ask before a workflow runs/,
        }),
      ).toBeChecked()
      expect(
        within(menu).getByRole('menuitemradio', {
          name: /Auto-run without approval/,
        }),
      ).toBeVisible()
    },
  )

  it('matches RunModePopover trigger classes, variant, chevron, and menu classes identically when flag is off', async () => {
    const user = userEvent.setup()
    await useAgentModelSelectionStore().load(null)

    const baseline = render(RunModePopover, {
      global: { plugins: [i18n] },
    })
    const baselineTrigger = screen.getByRole('button', { name: 'Ask' })
    const baselineClass = baselineTrigger.className
    const baselineVariant = baselineTrigger.getAttribute('data-variant')
    const baselineChevronClass =
      within(baselineTrigger).getByTestId('run-mode-chevron').className
    await user.click(baselineTrigger)
    const baselineMenuClass = (await screen.findByRole('menu')).className
    baseline.unmount()
    await nextTick()

    mountControl()
    const flagOffTrigger = screen.getByRole('button', { name: 'Ask' })
    expect(flagOffTrigger.className).toBe(baselineClass)
    expect(flagOffTrigger.getAttribute('data-variant')).toBe(baselineVariant)
    expect(
      within(flagOffTrigger).getByTestId('run-mode-chevron').className,
    ).toBe(baselineChevronClass)
    await user.click(flagOffTrigger)
    expect((await screen.findByRole('menu')).className).toBe(baselineMenuClass)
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
      'DeepSeek v4.1 Flash',
    ])

    const defaultItem = within(modelGroup).getByRole('menuitemradio', {
      name: /Default/,
    })
    const fastItem = within(modelGroup).getByRole('menuitemradio', {
      name: /Fast/,
    })
    expect(defaultItem).toBeChecked()
    expect(fastItem).not.toBeChecked()
    expect(
      within(defaultItem).getByTestId('menu-item-indicator'),
    ).not.toHaveClass('invisible')
    expect(within(fastItem).getByTestId('menu-item-indicator')).toHaveClass(
      'invisible',
    )

    const runGroup = within(menu).getByRole('group', {
      name: 'Run permissions',
    })
    expect(
      within(runGroup)
        .getAllByRole('menuitemradio')
        .map((item) => item.textContent.trim()),
    ).toEqual([
      'Ask firstApprove each workflow run',
      'Auto-runRuns workflows without asking',
    ])
  })

  it('renders named groups from features.groups with ungrouped selections first and show_model subtitles', async () => {
    const user = userEvent.setup()
    await seedEnabledModels(
      dialFeatures({
        groups: [
          { id: 'recommended', label: 'Recommended' },
          { id: 'models', label: 'Models' },
        ],
        selections: [
          {
            id: 'default',
            kind: 'option',
            label: 'Default',
            show_model: true,
            model_label: 'Claude Opus 5.5',
            send: { model_id: 'opus-5-5-v1', option_id: 'default' },
          },
          {
            id: 'fast',
            kind: 'option',
            label: 'Fast',
            description: '90% cheaper',
            group: 'recommended',
            send: { model_id: 'deepseek-v4.1-flash-v1', option_id: 'fast' },
          },
          {
            id: 'sonnet-5-5',
            kind: 'model',
            label: 'Claude Sonnet 5.5',
            group: 'models',
            send: { model_id: 'sonnet-5-5-v1', option_id: 'sonnet-5-5' },
          },
        ],
      }),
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
      'Claude Sonnet 5.5',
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
        name: /DeepSeek v4\.1 Flash/,
      }),
    )

    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument(),
    )
    expect(
      screen.getByRole('button', { name: 'DeepSeek v4.1 Flash | Ask' }),
    ).toBeVisible()
    expect(modelStore.turnModelSelection).toEqual({
      model_id: 'deepseek-v4.1-flash-v1',
      option_id: 'deepseek-flash',
    })
    expect(fetchApi).toHaveBeenCalledWith(
      '/agent/model-preference',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({
          model_id: 'deepseek-v4.1-flash-v1',
          option_id: 'deepseek-flash',
        }),
      }),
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
      name: /Claude Sonnet 5\.5/,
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
      expect(screen.queryByRole('menu')).not.toBeInTheDocument(),
    )
    expect(screen.getByRole('button', { name: 'Fast | Ask' })).toBeVisible()
  })

  it('silently falls back to Default, closes the menu, and refreshes options when a model pick returns 422 model_unavailable', async () => {
    const user = userEvent.setup()
    const modelStore = await seedEnabledModels(
      dialFeatures({
        selected: { selection: 'sonnet-5-5', source: 'saved_default' },
      }),
    )
    fetchApi.mockImplementation(async (route, init) => {
      if (route === '/agent/model-preference' && init?.method === 'PUT') {
        return jsonResponse(422, {
          code: 'model_unavailable',
          error: 'the requested model is not available',
        })
      }
      if (typeof route === 'string' && route.startsWith('/agent/features')) {
        return jsonResponse(
          200,
          dialFeatures({
            selected: { selection: 'sonnet-5-5', source: 'saved_default' },
            selections: [
              {
                id: 'default',
                kind: 'option',
                label: 'Default',
                description: 'Recommended, high intelligence',
                send: { model_id: 'opus-5-5-v1', option_id: 'default' },
              },
              {
                id: 'sonnet-5-5',
                kind: 'model',
                label: 'Claude Sonnet 5.5',
                send: { model_id: 'sonnet-5-5-v1', option_id: 'sonnet-5-5' },
              },
            ],
          }),
        )
      }
      return jsonResponse(404, { error: 'not found' })
    })
    mountControl()

    await user.click(
      screen.getByRole('button', { name: 'Claude Sonnet 5.5 | Ask' }),
    )
    await user.click(await screen.findByRole('menuitemradio', { name: /Fast/ }))

    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument(),
    )
    expect(useToast().toasts).toEqual([])
    expect(screen.getByRole('button', { name: 'Default | Ask' })).toBeVisible()
    expect(modelStore.turnModelSelection).toBeUndefined()

    await user.click(screen.getByRole('button', { name: 'Default | Ask' }))
    const menu = await screen.findByRole('menu')
    expect(
      within(menu).queryByRole('menuitemradio', { name: /Fast/ }),
    ).not.toBeInTheDocument()
    expect(
      within(menu).getByRole('menuitemradio', { name: /Default/ }),
    ).toBeChecked()
  })

  it('shows a toast and collapses to run permissions when a model pick returns 422 model_selection_disabled', async () => {
    const user = userEvent.setup()
    await seedEnabledModels()
    fetchApi.mockImplementation(async (route, init) => {
      if (route === '/agent/model-preference' && init?.method === 'PUT') {
        return jsonResponse(422, {
          code: 'model_selection_disabled',
          error: 'model selection is not enabled for this caller',
        })
      }
      if (typeof route === 'string' && route.startsWith('/agent/features')) {
        return jsonResponse(200, {
          schema: 1,
          enabled: false,
          selections: [],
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
          title: i18n.global.t('agent.modelSelectionDisabled'),
        }),
      ),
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
          title: i18n.global.t('agent.modelSelectionDisabled'),
        }),
      ),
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
          title: i18n.global.t('agent.modelSaveFailed'),
        }),
      ),
    )
    expect(screen.getByRole('menu')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Default | Ask' })).toBeVisible()
  })

  it('hides the model section while loading and on 503, and quietly re-fetches when the menu opens after a failed load', async () => {
    const user = userEvent.setup()
    let resolveLoad!: (response: Response) => void
    fetchApi.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveLoad = resolve
      }),
    )
    const modelStore = useAgentModelSelectionStore()
    const loading = modelStore.load(null)
    mountControl()

    const trigger = screen.getByRole('button', { name: 'Ask' })
    expect(within(trigger).queryByText('|')).not.toBeInTheDocument()

    await user.click(trigger)
    const menu = await screen.findByRole('menu')
    expect(
      within(menu).queryByRole('group', { name: 'Model' }),
    ).not.toBeInTheDocument()
    expect(within(menu).queryByText(/Loading/i)).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('')
    expect(
      within(menu).getByRole('group', { name: 'Run permissions' }),
    ).toBeVisible()

    resolveLoad(jsonResponse(503, { error: 'temporarily unavailable' }))
    await loading

    expect(
      within(menu).queryByRole('group', { name: 'Model' }),
    ).not.toBeInTheDocument()
    expect(within(menu).queryByText(/Could not load/i)).not.toBeInTheDocument()
    expect(
      within(menu).queryByRole('menuitem', { name: 'Retry' }),
    ).not.toBeInTheDocument()
    expect(
      within(menu).getByRole('group', { name: 'Run permissions' }),
    ).toBeVisible()

    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument(),
    )

    fetchApi.mockResolvedValueOnce(jsonResponse(200, dialFeatures()))
    await user.click(screen.getByRole('button', { name: 'Ask' }))

    expect(
      await screen.findByRole('button', { name: 'Default | Ask' }),
    ).toBeVisible()
    expect(
      await screen.findByRole('menuitemradio', { name: /Default/ }),
    ).toBeChecked()
  })

  it('keeps the combined trigger mounted and disabled with the prior model label while switching threads', async () => {
    const user = userEvent.setup()
    const modelStore = await seedEnabledModels(
      dialFeatures({ selected: { selection: 'fast', source: 'thread' } }),
      'thread-a',
    )
    mountControl()

    let resolveSwitch!: (r: Response) => void
    fetchApi.mockReturnValueOnce(
      new Promise<Response>((r) => (resolveSwitch = r)),
    )

    const switching = modelStore.load('thread-b')
    await nextTick()

    const disabledTrigger = screen.getByRole('button', { name: 'Fast | Ask' })
    expect(disabledTrigger).toBeVisible()
    expect(disabledTrigger).toBeDisabled()
    await user.click(disabledTrigger)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    resolveSwitch(
      jsonResponse(
        200,
        dialFeatures({
          selected: { selection: 'sonnet-5-5', source: 'thread' },
        }),
      ),
    )
    await switching

    expect(
      await screen.findByRole('button', { name: 'Claude Sonnet 5.5 | Ask' }),
    ).toBeEnabled()
  })

  it('persists Auto-run and Ask first through the run-mode store while keeping the selected model', async () => {
    const user = userEvent.setup()
    await seedEnabledModels(
      dialFeatures({
        selected: { selection: 'deepseek-flash', source: 'thread' },
      }),
      'thread-1',
    )
    mountControl()
    const runModeStore = useAgentRunModeStore()

    await user.click(
      screen.getByRole('button', { name: 'DeepSeek v4.1 Flash | Ask' }),
    )
    await user.click(
      await screen.findByRole('menuitemradio', { name: /Auto-run/ }),
    )

    await waitFor(() => expect(runModeStore.mode).toBe('auto'))
    expect(
      await screen.findByRole('button', {
        name: 'DeepSeek v4.1 Flash | Auto',
      }),
    ).toBeVisible()
    expect(telemetry.trackAgentRunModeChanged).toHaveBeenCalledExactlyOnceWith({
      from: 'ask_approval',
      to: 'auto',
    })

    await user.click(
      screen.getByRole('button', { name: 'DeepSeek v4.1 Flash | Auto' }),
    )
    await user.click(
      await screen.findByRole('menuitemradio', { name: /Ask first/ }),
    )

    await waitFor(() => expect(runModeStore.mode).toBe('ask_approval'))
    expect(
      await screen.findByRole('button', {
        name: 'DeepSeek v4.1 Flash | Ask',
      }),
    ).toBeVisible()
    expect(telemetry.trackAgentRunModeChanged).toHaveBeenLastCalledWith({
      from: 'auto',
      to: 'ask_approval',
    })
  })

  it.for([
    ['ask_approval', 'Default | Ask'],
    ['auto', 'Default | Auto'],
    ['auto_limited', 'Default | Auto (limited)'],
  ] as const)(
    'always shows the Model and run permissions tooltip above the trigger for %s when models are enabled',
    async ([mode, triggerName]) => {
      const user = userEvent.setup()
      await useAgentRunModeStore().save(
        mode,
        mode === 'auto_limited' ? 450 : null,
      )
      await seedEnabledModels()
      mountControl()

      await user.hover(screen.getByRole('button', { name: triggerName }))
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        'Model and run permissions',
      )
      expect(screen.getByTestId('tooltip-content')).toHaveAttribute(
        'data-side',
        'top',
      )
    },
  )

  it.for([
    ['ask_approval', 'Ask', 'Ask for permission'],
    ['auto', 'Auto', 'Run workflow without permission'],
    ['auto_limited', 'Auto (limited)', 'Ask when credit limit is reached'],
  ] as const)(
    'uses the existing run-mode tooltip for %s when no models are shown',
    async ([mode, triggerName, tooltipCopy]) => {
      const user = userEvent.setup()
      await useAgentRunModeStore().save(
        mode,
        mode === 'auto_limited' ? 450 : null,
      )
      await useAgentModelSelectionStore().load(null)
      mountControl()

      await user.hover(screen.getByRole('button', { name: triggerName }))
      expect(await screen.findByRole('tooltip')).toHaveTextContent(tooltipCopy)
    },
  )
})
