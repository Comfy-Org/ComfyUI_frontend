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
import type { ComponentProps } from 'vue-component-type-helpers'

import { useTelemetry } from '@comfyorg/telemetry'
import { i18n } from '@/i18n'
import { api } from '@/scripts/api'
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

function mountControl(
  props: ComponentProps<typeof ComposerModelRunControl> = {}
) {
  const rendered = render(ComposerModelRunControl, {
    props,
    global: { plugins: [i18n] }
  })
  onTestFinished(async () => {
    rendered.unmount()
    await nextTick()
  })
  return rendered
}

describe('ComposerModelRunControl', () => {
  beforeEach(() => {
    localStorage.clear()
    fetchApi.mockReset()
    fetchApi.mockImplementation(async () =>
      jsonResponse(404, { error: 'not found' })
    )
    telemetry.trackAgentRunModeChanged.mockClear()
  })

  it('renders a text trigger label with pipe separator and is not icon-only', () => {
    mountControl()

    const trigger = screen.getByRole('button', { name: 'Default | Ask' })
    expect(trigger).toBeVisible()
    expect(trigger).toHaveTextContent('Default | Ask')
    expect(within(trigger).getByText('Default')).toBeVisible()
    expect(within(trigger).getByText('|')).toBeVisible()
    expect(within(trigger).getByText('Ask')).toBeVisible()
    expect(within(trigger).getByTestId('model-run-chevron')).toBeInTheDocument()
  })

  it('shows both model and run-permissions groups with check-only selection when opened', async () => {
    const user = userEvent.setup()
    mountControl()

    await user.click(screen.getByRole('button', { name: 'Default | Ask' }))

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
    expect(defaultItem).not.toHaveClass('bg-muted', 'bg-secondary')

    const runGroup = within(menu).getByRole('group', {
      name: 'Run permissions'
    })
    const runItems = within(runGroup).getAllByRole('menuitemradio')
    expect(runItems.map((item) => item.textContent.trim())).toEqual([
      'Ask firstApprove each workflow run',
      'Auto-runRuns workflows without asking'
    ])
    expect(
      within(runGroup).queryByRole('menuitemradio', {
        name: /Auto-run with limits/
      })
    ).not.toBeInTheDocument()

    const askItem = within(runGroup).getByRole('menuitemradio', {
      name: /Ask first/
    })
    const autoItem = within(runGroup).getByRole('menuitemradio', {
      name: /Auto-run/
    })
    expect(askItem).toBeChecked()
    expect(autoItem).not.toBeChecked()
    expect(within(askItem).getByTestId('menu-item-indicator')).not.toHaveClass(
      'invisible'
    )
    expect(within(autoItem).getByTestId('menu-item-indicator')).toHaveClass(
      'invisible'
    )
    expect(askItem).not.toHaveClass('bg-muted', 'bg-secondary')
  })

  it('selecting a fixture model updates only the trigger and check without calling the backend or run-mode store', async () => {
    const user = userEvent.setup()
    mountControl()
    const store = useAgentRunModeStore()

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
    expect(store.mode).toBe('ask_approval')
    expect(fetchApi).not.toHaveBeenCalled()
    expect(telemetry.trackAgentRunModeChanged).not.toHaveBeenCalled()

    await user.click(
      screen.getByRole('button', { name: 'DeepSeek v4.1 Flash | Ask' })
    )
    expect(
      await screen.findByRole('menuitemradio', {
        name: /DeepSeek v4\.1 Flash/
      })
    ).toBeChecked()
    expect(
      screen.getByRole('menuitemradio', { name: /Default/ })
    ).not.toBeChecked()
  })

  it('persists Auto-run and Ask first through the run-mode store while keeping the selected fixture model', async () => {
    const user = userEvent.setup()
    mountControl({ modelId: 'deepseek-v4.1-flash' })
    const store = useAgentRunModeStore()

    await user.click(
      screen.getByRole('button', { name: 'DeepSeek v4.1 Flash | Ask' })
    )
    await user.click(
      await screen.findByRole('menuitemradio', { name: /Auto-run/ })
    )

    await waitFor(() => expect(store.mode).toBe('auto'))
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

    await waitFor(() => expect(store.mode).toBe('ask_approval'))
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
    'shows the trigger label and tooltip copy for %s',
    async ([mode, triggerName, tooltipCopy]) => {
      const user = userEvent.setup()
      await useAgentRunModeStore().save(
        mode,
        mode === 'auto_limited' ? 450 : null
      )
      mountControl()

      await user.hover(screen.getByRole('button', { name: triggerName }))
      expect(await screen.findByRole('tooltip')).toHaveTextContent(tooltipCopy)
    }
  )
})
