import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { ref, watch } from 'vue'

import Button from '@comfyorg/design-system/button/Button'
import '@/workbench/extensions/agent/agentPanel.css'
import type { AgentRunModeValue } from '@/workbench/extensions/agent/stores/agent/agentRunModeStore'

import {
  COMPOSER_MODEL_FIXTURE,
  DEFAULT_COMPOSER_MODEL_ID
} from './composerModelFixture'
import ComposerModelRunControl from './ComposerModelRunControl.vue'

const RUN_MODE_STORAGE_KEY = 'Comfy.Agent.RunModePreference'

function setStoredRunMode(mode: AgentRunModeValue): void {
  const value = JSON.stringify({ mode, credit_limit: null })
  localStorage.setItem(RUN_MODE_STORAGE_KEY, value)
  window.dispatchEvent(
    new StorageEvent('storage', { key: RUN_MODE_STORAGE_KEY, newValue: value })
  )
}

const meta: Meta<typeof ComposerModelRunControl> = {
  title: 'Agent/Composer/ComposerModelRunControl',
  component: ComposerModelRunControl,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  args: {
    modelId: DEFAULT_COMPOSER_MODEL_ID
  },
  argTypes: {
    modelId: {
      control: 'select',
      options: COMPOSER_MODEL_FIXTURE.map((model) => model.id)
    }
  },
  render: (args) => ({
    components: { Button, ComposerModelRunControl },
    setup() {
      const selectedModelId = ref(args.modelId ?? DEFAULT_COMPOSER_MODEL_ID)
      watch(
        () => args.modelId,
        (next) => {
          if (next) selectedModelId.value = next
        }
      )
      return { selectedModelId }
    },
    template: `
      <div class="agent-scope flex w-96 flex-col justify-end pt-96">
        <div class="flex items-center justify-between gap-2 rounded-lg border border-border/50 bg-secondary px-3 py-2">
          <Button type="button" variant="muted-textonly" size="icon" aria-label="Add to prompt">
            <i aria-hidden="true" class="icon-[lucide--plus]" />
          </Button>
          <div class="flex min-w-0 items-center gap-1">
            <ComposerModelRunControl v-model:model-id="selectedModelId" />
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
  beforeEach() {
    setStoredRunMode('ask_approval')
  }
}

export const MenuOpen: Story = {
  beforeEach() {
    setStoredRunMode('ask_approval')
  },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Default | Ask' }))
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible())
  }
}

export const LongModelAndAutoMode: Story = {
  args: {
    modelId: 'deepseek-v4.1-flash'
  },
  beforeEach() {
    setStoredRunMode('auto')
  }
}
