import Button from '@comfyorg/design-system/button/Button'
import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { useIntervalFn } from '@vueuse/core'
import { defineComponent, onMounted, ref } from 'vue'

import type { TurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type {
  AssistantMessage,
  MessagePart,
} from '@/workbench/extensions/agent/services/agent/agentMessageParts'

import '@/workbench/extensions/agent/agentPanel.css'

import AgentMessage from './AgentMessage.vue'

const trace: MessagePart[] = [
  {
    type: 'thinking',
    text: 'Inspecting the graph',
    state: 'done',
    durationMs: 100,
  },
  {
    type: 'tool',
    callId: 'c1',
    name: 'load_skill',
    state: 'done',
    ok: true,
    durationMs: 40,
  },
  {
    type: 'tool',
    callId: 'c2',
    name: 'list_model_picks',
    state: 'done',
    ok: true,
    durationMs: 600,
  },
  {
    type: 'thinking',
    text: 'Picking a checkpoint that matches the prompt',
    state: 'done',
    durationMs: 400,
  },
  {
    type: 'tool',
    callId: 'c3',
    name: 'ls_nodes',
    state: 'done',
    ok: true,
    durationMs: 1600,
  },
]

function message(parts: MessagePart[], streaming: boolean): AssistantMessage {
  return {
    id: 'msg-0' as TurnId,
    role: 'assistant',
    parts,
    streaming,
    thinking: false,
  }
}

const meta: Meta<typeof AgentMessage> = {
  title: 'Agent/AgentMessage',
  component: AgentMessage,
  parameters: { layout: 'padded' },
  decorators: [
    () => ({
      template:
        '<div class="agent-scope bg-secondary w-100 p-4"><story /></div>',
    }),
  ],
}

export default meta
type Story = StoryObj<typeof meta>

export const StreamingTrace: Story = {
  name: 'DES-778 Every step open while the turn runs',
  args: {
    message: message(
      [
        ...trace,
        { type: 'tool', callId: 'c4', name: 'set_widget', state: 'streaming' },
      ],
      true,
    ),
  },
}

export const ComposingReply: Story = {
  name: 'DES-778 Between the last call and the first reply token',
  args: { message: message(trace, true) },
}

export const CompletedSummary: Story = {
  name: 'DES-778 Folded into one summary once the reply finishes',
  args: {
    message: message(
      [
        ...trace,
        { type: 'text', text: 'The workflow is ready.', state: 'done' },
      ],
      false,
    ),
  },
}

export const ThinkingOnly: Story = {
  name: 'DES-778 Thinking-only turn without tool calls',
  args: {
    message: message(
      [
        {
          type: 'thinking',
          text: 'Considering the request. I can answer without changing the graph.',
          state: 'done',
          durationMs: 1400,
        },
        { type: 'text', text: 'No graph edits are needed.', state: 'done' },
      ],
      false,
    ),
  },
}

export const FailedCall: Story = {
  name: 'DES-778 Failed call with an error reply',
  args: {
    message: message(
      [
        ...trace,
        {
          type: 'tool',
          callId: 'c5',
          name: 'set_widget',
          state: 'done',
          ok: false,
          durationMs: 200,
        },
        { type: 'text', text: 'I could not set that widget.', state: 'done' },
      ],
      false,
    ),
  },
}

export const Approval: Story = {
  args: {
    message: message(
      [{ type: 'runApproval', askId: 'approval', workflowName: 'Portrait' }],
      false,
    ),
  },
}

export const ApprovalPending: Story = {
  args: { ...Approval.args, answeringAskIds: new Set(['approval']) },
}

const deleteApproval: MessagePart = {
  type: 'deleteApproval',
  askId: 'delete',
  prompt: 'Delete the 2 nodes you added?',
  nodes: [
    { id: '12', name: 'Hero sampler' },
    { id: '13', name: 'VAEDecode' },
  ],
  hiddenNodeCount: 0,
}

export const DeleteApproval: Story = {
  args: { message: message([deleteApproval], false) },
}

export const DeleteApprovalPending: Story = {
  args: { ...DeleteApproval.args, answeringAskIds: new Set(['delete']) },
}

export const DeleteApprovalLongList: Story = {
  args: {
    message: message(
      [
        {
          ...deleteApproval,
          prompt: 'Delete the 80 nodes you added?',
          nodes: Array.from({ length: 50 }, (_, index) => ({
            id: String(index + 1),
            name: `KSampler ${index + 1}`,
          })),
          hiddenNodeCount: 30,
        },
      ],
      false,
    ),
  },
}

export const DeleteApprovalResolved: Story = {
  args: {
    message: message(
      [
        {
          ...deleteApproval,
          resolution: { status: 'answered', selected: ['keep'] },
        },
      ],
      false,
    ),
  },
}

export const ErrorNotice: Story = {
  args: {
    message: message(
      [{ type: 'notice', level: 'error', text: 'The workflow could not run.' }],
      false,
    ),
  },
}

const ArrivingTurn = defineComponent({
  components: { AgentMessage, Button },
  setup() {
    const parts = ref<MessagePart[]>([])

    const { pause, resume } = useIntervalFn(
      () => {
        if (parts.value.length >= trace.length) return pause()
        parts.value = trace.slice(0, parts.value.length + 1)
      },
      900,
      { immediate: false },
    )

    const replay = () => {
      pause()
      parts.value = []
      resume()
    }

    onMounted(replay)

    return { parts, replay, message }
  },
  template: `
    <div>
      <Button variant="secondary" size="sm" class="mb-3" @click="replay">
        Replay
      </Button>
      <AgentMessage :message="message(parts, true)" />
    </div>
  `,
})

export const StepsArriving: Story = {
  name: 'DES-1032 Each step fades in as it arrives',
  render: () => ({
    components: { ArrivingTurn },
    template: '<ArrivingTurn />',
  }),
}

export const LongRunningCommand: Story = {
  name: 'PM-2919 A long command shows its name and how long it has run',
  args: {
    message: message(
      [
        ...trace,
        {
          type: 'tool',
          callId: 'c4',
          name: 'bash',
          state: 'streaming',
          startedAtMs: Date.now() - 632_000,
          command: 'python train.py',
        },
      ],
      true,
    ),
  },
}

export const MissingOutputFile: Story = {
  name: 'PM-2224 Reply links an output file that was never written',
  args: {
    message: message(
      [
        {
          type: 'text',
          text: 'Here is your clip:\n\n![your video](/api/view?filename=missing_clip_00001_.mp4&type=output)',
          state: 'done',
        },
      ],
      false,
    ),
  },
}
