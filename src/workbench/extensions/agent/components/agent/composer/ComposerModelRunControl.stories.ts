import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { onMounted, onUnmounted } from 'vue'

import Button from '@comfyorg/design-system/button/Button'
import { api } from '@/scripts/api'
import '@/workbench/extensions/agent/agentPanel.css'
import type { AgentModelFeatures } from '@/workbench/extensions/agent/schemas/agentModelFeaturesSchema'
import { useAgentModelSelectionStore } from '@/workbench/extensions/agent/stores/agent/agentModelSelectionStore'
import type { AgentRunModeValue } from '@/workbench/extensions/agent/stores/agent/agentRunModeStore'

import ComposerModelRunControl from './ComposerModelRunControl.vue'

const RUN_MODE_STORAGE_KEY = 'Comfy.Agent.RunModePreference'

type StoryMode =
  | 'enabled'
  | 'grouped'
  | 'long-auto'
  | 'loading'
  | 'error'
  | 'unavailable'

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

const DIAL_FEATURES: AgentModelFeatures = {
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
      send: { model_id: 'deepseek-v4.1-flash-v1', option_id: 'deepseek-flash' }
    }
  ]
}

const GROUPED_FEATURES: AgentModelFeatures = {
  ...DIAL_FEATURES,
  groups: [
    { id: 'recommended', label: 'Recommended' },
    { id: 'models', label: 'Models' }
  ],
  selections: [
    {
      ...DIAL_FEATURES.selections[0],
      group: 'recommended'
    },
    {
      ...DIAL_FEATURES.selections[1],
      group: 'recommended'
    },
    {
      ...DIAL_FEATURES.selections[2],
      group: 'models'
    },
    {
      ...DIAL_FEATURES.selections[3],
      group: 'models'
    },
    {
      ...DIAL_FEATURES.selections[4],
      group: 'models'
    }
  ]
}

function setStoredRunMode(mode: AgentRunModeValue): void {
  const value = JSON.stringify({ mode, credit_limit: null })
  localStorage.setItem(RUN_MODE_STORAGE_KEY, value)
  window.dispatchEvent(
    new StorageEvent('storage', { key: RUN_MODE_STORAGE_KEY, newValue: value })
  )
}

function installStoryFetch(mode: StoryMode): () => void {
  const originalFetchApi = api.fetchApi.bind(api)
  let errorAttempts = 0

  api.fetchApi = async (route, options) => {
    if (route.startsWith('/agent/features')) {
      if (mode === 'loading') {
        return new Promise<Response>(() => {})
      }
      if (mode === 'error') {
        errorAttempts += 1
        return errorAttempts === 1
          ? jsonResponse(503, { error: 'temporarily unavailable' })
          : jsonResponse(200, DIAL_FEATURES)
      }
      if (mode === 'unavailable') {
        return jsonResponse(404, { error: 'not found' })
      }
      if (mode === 'grouped') {
        return jsonResponse(200, GROUPED_FEATURES)
      }
      if (mode === 'long-auto') {
        return jsonResponse(200, {
          ...DIAL_FEATURES,
          selected: { selection: 'deepseek-flash', source: 'saved_default' }
        })
      }
      return jsonResponse(200, DIAL_FEATURES)
    }

    if (
      (route === '/agent/model-preference' ||
        route.endsWith('/model-selection')) &&
      options?.method === 'PUT'
    ) {
      const body = JSON.parse(String(options.body)) as { option_id: string }
      return jsonResponse(200, { selection: body.option_id })
    }

    if (route === '/agent/run-mode' && options?.method === 'PUT') {
      return jsonResponse(200, JSON.parse(String(options.body)))
    }

    return originalFetchApi(route, options)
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
    storyMode: 'enabled'
  },
  argTypes: {
    storyMode: {
      control: 'select',
      options: [
        'enabled',
        'grouped',
        'long-auto',
        'loading',
        'error',
        'unavailable'
      ]
    }
  },
  render: (args) => ({
    components: { Button, ComposerModelRunControl },
    setup() {
      const modelStore = useAgentModelSelectionStore()
      let restoreFetch: (() => void) | undefined

      onMounted(() => {
        restoreFetch = installStoryFetch(args.storyMode)
        modelStore.reset()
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
    `
  })
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  args: { storyMode: 'enabled' },
  beforeEach() {
    setStoredRunMode('ask_approval')
  }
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
  }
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
  }
}

export const LongModelAndAutoMode: Story = {
  args: { storyMode: 'long-auto' },
  beforeEach() {
    setStoredRunMode('auto')
  }
}

export const LoadingModels: Story = {
  args: { storyMode: 'loading' },
  beforeEach() {
    setStoredRunMode('ask_approval')
  },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Ask' }))
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible())
  }
}

export const LoadErrorRetry: Story = {
  args: { storyMode: 'error' },
  beforeEach() {
    setStoredRunMode('ask_approval')
  },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Ask' }))
    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Retry' })).toBeVisible()
    )
  }
}

export const RunPermissionsOnly: Story = {
  args: { storyMode: 'unavailable' },
  beforeEach() {
    setStoredRunMode('ask_approval')
  }
}
