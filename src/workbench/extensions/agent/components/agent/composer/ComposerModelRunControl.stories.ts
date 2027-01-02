import Button from '@comfyorg/design-system/button/Button'
import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { onMounted, onUnmounted } from 'vue'

import {
  getAccountStorageScope,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'
import { api } from '@/scripts/api'

import '@/workbench/extensions/agent/agentPanel.css'
import type {
  AgentModelFeatureSelection,
  AgentModelFeatures,
} from '@/workbench/extensions/agent/schemas/agentModelFeaturesSchema'
import { useAgentModelSelectionStore } from '@/workbench/extensions/agent/stores/agent/agentModelSelectionStore'
import type { AgentRunModeValue } from '@/workbench/extensions/agent/stores/agent/agentRunModeStore'

import ComposerModelRunControl from './ComposerModelRunControl.vue'

const RUN_MODE_STORAGE_KEY = StorageKeys.agentRunModePreference(
  getAccountStorageScope(),
)

type StoryMode =
  | 'enabled'
  | 'grouped'
  | 'long-auto'
  | 'loading'
  | 'switching-thread'
  | 'error'
  | 'unavailable'

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const DIAL_SELECTIONS: [
  AgentModelFeatureSelection,
  AgentModelFeatureSelection,
  AgentModelFeatureSelection,
  AgentModelFeatureSelection,
  AgentModelFeatureSelection,
] = [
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
    send: { model_id: 'deepseek-v4.1-flash-v1', option_id: 'deepseek-flash' },
  },
]

const DIAL_FEATURES: AgentModelFeatures = {
  max_age_s: 300,
  enabled: true,
  default_selection: 'default',
  selections: DIAL_SELECTIONS,
}

const GROUPED_FEATURES: AgentModelFeatures = {
  ...DIAL_FEATURES,
  groups: [
    { id: 'recommended', label: 'Recommended' },
    { id: 'models', label: 'Models' },
  ],
  selections: [
    {
      ...DIAL_SELECTIONS[0],
      group: 'recommended',
    },
    {
      ...DIAL_SELECTIONS[1],
      group: 'recommended',
    },
    {
      ...DIAL_SELECTIONS[2],
      group: 'models',
    },
    {
      ...DIAL_SELECTIONS[3],
      group: 'models',
    },
    {
      ...DIAL_SELECTIONS[4],
      group: 'models',
    },
  ],
}

function setStoredRunMode(mode: AgentRunModeValue): void {
  const value = JSON.stringify({ mode, credit_limit: null })
  localStorage.setItem(RUN_MODE_STORAGE_KEY, value)
  window.dispatchEvent(
    new StorageEvent('storage', { key: RUN_MODE_STORAGE_KEY, newValue: value }),
  )
}

function featuresResponseForMode(
  mode: StoryMode,
  nextErrorAttempt: () => number,
): Response | Promise<Response> {
  const responses: Record<StoryMode, () => Response | Promise<Response>> = {
    enabled: () => jsonResponse(200, DIAL_FEATURES),
    grouped: () => jsonResponse(200, GROUPED_FEATURES),
    'long-auto': () =>
      jsonResponse(200, {
        ...DIAL_FEATURES,
        selected: { selection: 'deepseek-flash', source: 'saved_default' },
      }),
    loading: () => new Promise<Response>(() => {}),
    'switching-thread': () =>
      nextErrorAttempt() === 1
        ? jsonResponse(200, {
            ...DIAL_FEATURES,
            selected: { selection: 'fast', source: 'thread' },
          })
        : new Promise<Response>(() => {}),
    error: () =>
      nextErrorAttempt() === 1
        ? jsonResponse(503, { error: 'temporarily unavailable' })
        : jsonResponse(200, DIAL_FEATURES),
    unavailable: () => jsonResponse(404, { error: 'not found' }),
  }
  return responses[mode]()
}

function isModelSelectionPutRoute(route: string): boolean {
  return (
    route === '/agent/model-preference' || route.endsWith('/model-selection')
  )
}

function handleStoryPut(
  route: string,
  method: string | undefined,
  body: unknown,
): Response | undefined {
  if (method !== 'PUT') return undefined
  const bodyText = String(body)
  if (isModelSelectionPutRoute(route)) {
    const parsed = JSON.parse(bodyText) as { option_id: string }
    return jsonResponse(200, { selection: parsed.option_id })
  }
  if (route === '/agent/run-mode') {
    return jsonResponse(200, JSON.parse(bodyText))
  }
  return undefined
}

function resolveStoryResponse(
  route: string,
  options: Parameters<typeof api.fetchApi>[1],
  mode: StoryMode,
  nextErrorAttempt: () => number,
): Promise<Response> | Response | undefined {
  if (route.startsWith('/agent/features')) {
    return featuresResponseForMode(mode, nextErrorAttempt)
  }
  if (!options) return undefined
  return handleStoryPut(route, options.method, options.body)
}

function installStoryFetch(mode: StoryMode): () => void {
  const originalFetchApi = api.fetchApi.bind(api)
  let errorAttempts = 0
  const nextErrorAttempt = () => {
    errorAttempts += 1
    return errorAttempts
  }

  api.fetchApi = async (route, options) => {
    const mocked = resolveStoryResponse(route, options, mode, nextErrorAttempt)
    return mocked ?? (await originalFetchApi(route, options))
  }

  return () => {
    api.fetchApi = originalFetchApi
  }
}

interface StoryArgs {
  storyMode: StoryMode
}

const meta: Meta<StoryArgs> = {
  title: 'Agent/Composer/ComposerModelRunControl',
  component: ComposerModelRunControl,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  args: {
    storyMode: 'enabled',
  },
  argTypes: {
    storyMode: {
      control: 'select',
      options: [
        'enabled',
        'grouped',
        'long-auto',
        'loading',
        'switching-thread',
        'error',
        'unavailable',
      ],
    },
  },
  render: (args) => ({
    components: { Button, ComposerModelRunControl },
    setup() {
      const modelStore = useAgentModelSelectionStore()
      let restoreFetch: (() => void) | undefined

      onMounted(() => {
        restoreFetch = installStoryFetch(args.storyMode)
        modelStore.reset()
        if (args.storyMode === 'switching-thread') {
          void modelStore
            .load('thread-a', { force: true })
            .then(() => modelStore.load('thread-b'))
          return
        }
        void modelStore.load(null, { force: true })
      })

      onUnmounted(() => {
        modelStore.reset()
        restoreFetch?.()
      })

      return {}
    },
    template: `
      <div class="agent-scope flex w-96 flex-col justify-end pt-96">
        <div class="flex items-center justify-between gap-2 rounded-lg border border-border/50 bg-secondary px-3 py-2">
          <Button type="button" variant="muted-textonly" size="icon" aria-label="Add to prompt">
            <i aria-hidden="true" class="icon-[lucide--plus]" />
          </Button>
          <div class="flex min-w-0 items-center gap-1">
            <ComposerModelRunControl />
            <Button type="button" variant="inverted" size="icon" aria-label="Send">
              <i aria-hidden="true" class="icon-[lucide--arrow-up]" />
            </Button>
          </div>
        </div>
      </div>
    `,
  }),
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  args: { storyMode: 'enabled' },
  beforeEach() {
    setStoredRunMode('ask_approval')
  },
}

export const MenuOpen: Story = {
  args: { storyMode: 'enabled' },
  beforeEach() {
    setStoredRunMode('ask_approval')
  },
  play: async ({ canvas }) => {
    const trigger = await canvas.findByRole('button', { name: 'Default | Ask' })
    await userEvent.click(trigger)
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible())
  },
}

export const GroupedModels: Story = {
  args: { storyMode: 'grouped' },
  beforeEach() {
    setStoredRunMode('ask_approval')
  },
  play: async ({ canvas }) => {
    const trigger = await canvas.findByRole('button', { name: 'Default | Ask' })
    await userEvent.click(trigger)
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible())
  },
}

export const LongModelAndAutoMode: Story = {
  args: { storyMode: 'long-auto' },
  beforeEach() {
    setStoredRunMode('auto')
  },
}

export const LoadingModels: Story = {
  args: { storyMode: 'loading' },
  beforeEach() {
    setStoredRunMode('ask_approval')
  },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Ask' }))
    const menu = await waitFor(() => screen.getByRole('menu'))
    await expect(menu).toBeVisible()
    await expect(
      screen.getByText('Choose when the agent needs your consent'),
    ).toBeVisible()
    await expect(
      screen.queryByRole('group', { name: 'Model' }),
    ).not.toBeInTheDocument()
  },
}

export const SwitchingThreadModels: Story = {
  args: { storyMode: 'switching-thread' },
  beforeEach() {
    setStoredRunMode('ask_approval')
  },
  play: async ({ canvas }) => {
    const trigger = await canvas.findByRole('button', { name: 'Fast | Ask' })
    await expect(trigger).toBeVisible()
    await expect(trigger).toBeDisabled()
  },
}

export const LoadFailureQuietRetry: Story = {
  args: { storyMode: 'error' },
  beforeEach() {
    setStoredRunMode('ask_approval')
  },
  play: async ({ canvas }) => {
    const modelStore = useAgentModelSelectionStore()
    await waitFor(() => expect(modelStore.phase).toBe('error'))
    const trigger = await canvas.findByRole('button', { name: 'Ask' })
    await userEvent.click(trigger)
    await waitFor(() =>
      expect(screen.getByRole('group', { name: 'Model' })).toBeVisible(),
    )
    await expect(
      canvas.getByRole('button', { name: 'Default | Ask' }),
    ).toBeVisible()
  },
}

export const RunPermissionsOnly: Story = {
  args: { storyMode: 'unavailable' },
  beforeEach() {
    setStoredRunMode('ask_approval')
  },
}
