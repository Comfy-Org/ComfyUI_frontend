import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { onBeforeUnmount, provide } from 'vue'

import { toTurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type { MessagePart } from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import type { ConversationEntry } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { AGENT_TURN_COMPARE_PAIRS } from '@/workbench/extensions/agent/composables/agent/useBoundComparePairs'
import type { ComparePair } from '@/workbench/extensions/agent/types/comparePair'
import '@/workbench/extensions/agent/agentPanel.css'

import AgentPanel from '@/workbench/extensions/agent/components/agent/AgentPanel.vue'
/* One CC0 photo; provenance in __fixtures__/compare/SOURCE.md. */
import upscaleAfter from './__fixtures__/compare/alhambra-after.jpg'
import upscaleBefore from './__fixtures__/compare/alhambra-before-quarter.jpg'
import { installStoryViewRoute } from './compareStoryViewRoute'

const INPUT = 'alhambra_courtyard.jpg'
const UPSCALED = 'alhambra_upscaled_00001_.png'
const GENERATED = 'courtyard_t2i_00001_.png'

const upscalePair: ComparePair = {
  v: 1,
  kind: 'upscale',
  before: { filename: INPUT, subfolder: '', type: 'input' },
  after: { node_id: '9', filename: UPSCALED, subfolder: '', type: 'output' },
  align: 'exact',
  job_id: 'story-job',
  job_started_at: '2026-12-04T10:00:00Z'
}

function viewUrl(filename: string): string {
  return `/api/view?filename=${filename}&subfolder=&type=output`
}

function tool(callId: string, name: string, durationMs: number): MessagePart {
  return { type: 'tool', callId, name, state: 'done', ok: true, durationMs }
}

function conversation(
  prompt: string,
  reply: string,
  image: { alt: string; filename: string }
): ConversationEntry[] {
  return [
    { id: toTurnId('user-1'), role: 'user', text: prompt },
    {
      id: toTurnId('assistant-1'),
      role: 'assistant',
      streaming: false,
      thinking: false,
      parts: [
        tool('c1', 'run', 1200),
        tool('c2', 'wait_for_job', 14_000),
        {
          type: 'text',
          state: 'done',
          text: `${reply}\n\n![${image.alt}](${viewUrl(image.filename)})`
        }
      ]
    }
  ]
}

const meta: Meta<typeof AgentPanel> = {
  title: 'Agent/Compare in chat',
  component: AgentPanel,
  parameters: { layout: 'fullscreen' },
  args: {
    historyGroups: { current: [], today: [], yesterday: [], earlier: [] },
    userName: 'Comfy user',
    activeTab: { path: 'workflows/upscale.json', name: 'upscale' }
  },
  decorators: [
    (_story, context) => ({
      setup() {
        const pairs = (context.parameters.comparePairs ?? []) as ComparePair[]
        provide(AGENT_TURN_COMPARE_PAIRS, pairs)
        onBeforeUnmount(
          installStoryViewRoute(
            {
              [INPUT]: upscaleBefore,
              [UPSCALED]: upscaleAfter,
              [GENERATED]: upscaleAfter
            },
            'Fri, 04 Dec 2026 09:00:00 GMT'
          )
        )
      },
      template:
        '<div class="agent-scope bg-secondary h-screen w-[420px]"><story /></div>'
    })
  ]
}

export default meta
type Story = StoryObj<typeof meta>

export const UpscaleReplyShowsSlider: Story = {
  name: 'Upscale reply shows a before/after slider',
  parameters: {
    comparePairs: [upscalePair],
    docs: {
      description: {
        story:
          'The turn declares one compare pair for its output, so the reply image renders as a slider. After is a real photo (CC0, Alhambra) at native resolution; Before is the same photo downscaled 4×, a stand-in for the low-resolution input.'
      }
    }
  },
  args: {
    entries: conversation(
      'Upscale this photo 4x',
      'Done. I ran the 4× SeedVR2 upscaler on your photo. Drag the divider to compare, or open the inspector to zoom.',
      { alt: 'Upscaled photo', filename: UPSCALED }
    )
  }
}

export const TextToImageReplyStaysPlain: Story = {
  name: 'Text-to-image reply stays a plain tile',
  parameters: {
    comparePairs: [],
    docs: {
      description: {
        story:
          'A text-to-image run has no input image, so the backend declares no pair and the reply image renders exactly as before.'
      }
    }
  },
  args: {
    entries: conversation(
      'Generate a photo of a Moorish courtyard with a reflecting pool',
      'Here is your image.',
      { alt: 'Generated image', filename: GENERATED }
    )
  }
}
