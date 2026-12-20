import type { AgentMessage, AgentThreadSummary } from '@comfyorg/ingest-types'

import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'

import {
  agentThreadSummary,
  agentUserTranscript,
} from '@e2e/fixtures/data/agent/agentThreadList'

const OUTPUT_NODE_TYPE = 'GroupedHistoryOutput'

export const GROUPED_HISTORY_NODE_DEFS: Record<string, ComfyNodeDef> = {
  [OUTPUT_NODE_TYPE]: {
    name: OUTPUT_NODE_TYPE,
    display_name: 'Grouped History Output',
    description: '',
    category: 'testing',
    python_module: 'testing',
    output_node: true,
    input: { required: {} },
    output: [],
    output_is_list: [],
    output_name: [],
  },
}

export const GROUPED_HISTORY_WORKFLOWS = {
  portrait: {
    id: 'a1000000-0000-4000-8000-000000000001',
    name: 'Portrait upscaler',
  },
  product: {
    id: 'a1000000-0000-4000-8000-000000000002',
    name: 'Product photography',
  },
  logo: {
    id: 'a1000000-0000-4000-8000-000000000003',
    name: 'Logo animation',
  },
  music: {
    id: 'a1000000-0000-4000-8000-000000000004',
    name: 'Music video loop',
  },
  controlnet: {
    id: 'a1000000-0000-4000-8000-000000000005',
    name: 'ControlNet pose study',
  },
  lora: {
    id: 'a1000000-0000-4000-8000-000000000006',
    name: 'Flux LoRA trainer',
  },
  bgswap: {
    id: 'a1000000-0000-4000-8000-000000000007',
    name: 'Batch background swap',
  },
} as const

export const GROUPED_HISTORY_THREADS = {
  portraitCurrent: {
    id: 'b1000000-0000-4000-8000-000000000001',
    title: 'Adjust denoise on portrait',
    prompt: 'Lower denoise to keep skin texture crisp',
    workflowId: GROUPED_HISTORY_WORKFLOWS.portrait.id,
  },
  portraitOlder: {
    id: 'b1000000-0000-4000-8000-000000000002',
    title: 'Try 4x UltraSharp vs SwinIR',
    prompt: 'Compare 4x UltraSharp and SwinIR detail recovery',
    workflowId: GROUPED_HISTORY_WORKFLOWS.portrait.id,
  },
  productCurrent: {
    id: 'b1000000-0000-4000-8000-000000000003',
    title: 'Fix lighting on white bg',
    prompt: 'Balance key light on pure white studio backdrop',
    workflowId: GROUPED_HISTORY_WORKFLOWS.product.id,
  },
  productOlder: {
    id: 'b1000000-0000-4000-8000-000000000004',
    title: 'Try studio rim light',
    prompt: 'Add subtle back rim light for bottle edges',
    workflowId: GROUPED_HISTORY_WORKFLOWS.product.id,
  },
  logoCurrent: {
    id: 'b1000000-0000-4000-8000-000000000005',
    title: 'Add bounce easing',
    prompt: 'Add spring bounce easing to the logo intro',
    workflowId: GROUPED_HISTORY_WORKFLOWS.logo.id,
  },
  logoOlder: {
    id: 'b1000000-0000-4000-8000-000000000006',
    title: 'Export as 60fps loop',
    prompt: 'Set output framerate to 60fps seamless loop',
    workflowId: GROUPED_HISTORY_WORKFLOWS.logo.id,
  },
  musicCurrent: {
    id: 'b1000000-0000-4000-8000-000000000007',
    title: 'Sync beat cuts to 128bpm',
    prompt: 'Align transition keyframes to 128bpm beat grid',
    workflowId: GROUPED_HISTORY_WORKFLOWS.music.id,
  },
  controlnetRecent: {
    id: 'b1000000-0000-4000-8000-000000000008',
    title: 'Compare OpenPose vs Depth',
    prompt: 'Test OpenPose against Depth ControlNet strength',
    workflowId: GROUPED_HISTORY_WORKFLOWS.controlnet.id,
  },
  controlnetOlder: {
    id: 'b1000000-0000-4000-8000-000000000009',
    title: 'Fix hand anatomy',
    prompt: 'Tighten hand pose guidance weight',
    workflowId: GROUPED_HISTORY_WORKFLOWS.controlnet.id,
  },
  loraOnly: {
    id: 'b1000000-0000-4000-8000-000000000010',
    title: 'Train on 24 portraits',
    prompt: 'Configure rank 16 LoRA training on 24 portraits',
    workflowId: GROUPED_HISTORY_WORKFLOWS.lora.id,
  },
  bgswapOnly: {
    id: 'b1000000-0000-4000-8000-000000000011',
    title: 'Add feathered alpha mask',
    prompt: 'Feather the foreground alpha edge by 3 pixels',
    workflowId: GROUPED_HISTORY_WORKFLOWS.bgswap.id,
  },
  unassignedOnly: {
    id: 'b1000000-0000-4000-8000-000000000012',
    title: 'Quick sampler comparison',
    prompt: 'Compare Euler and DPM++ 2M Karras convergence',
    workflowId: '',
  },
} as const

function workflowGraph(id: string): ComfyWorkflowJSON {
  return {
    id,
    last_node_id: 1,
    last_link_id: 0,
    nodes: [
      {
        id: 1,
        type: OUTPUT_NODE_TYPE,
        pos: [320, 200],
        size: [220, 60],
        flags: {},
        order: 0,
        mode: 0,
        inputs: [],
        outputs: [],
        properties: {},
      },
    ],
    links: [],
    groups: [],
    config: {},
    extra: {},
    version: 0.4,
  }
}

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

function isoAgo(nowMs: number, offsetMs: number): string {
  return new Date(nowMs - offsetMs).toISOString()
}

export function createGroupedChatHistoryData(nowMs = Date.now()): {
  workflows: Array<{ id: string; name: string; content: ComfyWorkflowJSON }>
  threads: AgentThreadSummary[]
  transcripts: Record<string, AgentMessage[]>
} {
  const workflows = Object.values(GROUPED_HISTORY_WORKFLOWS).map(
    ({ id, name }) => ({
      id,
      name,
      content: workflowGraph(id),
    }),
  )

  const threadOffsets: Array<{
    spec: (typeof GROUPED_HISTORY_THREADS)[keyof typeof GROUPED_HISTORY_THREADS]
    agoMs: number
  }> = [
    { spec: GROUPED_HISTORY_THREADS.portraitCurrent, agoMs: 1 * MINUTE_MS },
    { spec: GROUPED_HISTORY_THREADS.productCurrent, agoMs: 8 * MINUTE_MS },
    { spec: GROUPED_HISTORY_THREADS.logoCurrent, agoMs: 12 * MINUTE_MS },
    { spec: GROUPED_HISTORY_THREADS.musicCurrent, agoMs: 45 * MINUTE_MS },
    { spec: GROUPED_HISTORY_THREADS.portraitOlder, agoMs: 2 * HOUR_MS },
    { spec: GROUPED_HISTORY_THREADS.productOlder, agoMs: 6 * HOUR_MS },
    { spec: GROUPED_HISTORY_THREADS.logoOlder, agoMs: 1 * DAY_MS },
    { spec: GROUPED_HISTORY_THREADS.controlnetRecent, agoMs: 2 * DAY_MS },
    { spec: GROUPED_HISTORY_THREADS.controlnetOlder, agoMs: 3 * DAY_MS },
    { spec: GROUPED_HISTORY_THREADS.loraOnly, agoMs: 4 * DAY_MS },
    { spec: GROUPED_HISTORY_THREADS.bgswapOnly, agoMs: 5 * DAY_MS },
    { spec: GROUPED_HISTORY_THREADS.unassignedOnly, agoMs: 7 * DAY_MS },
  ]

  const threads: AgentThreadSummary[] = threadOffsets.map(({ spec, agoMs }) => {
    const at = isoAgo(nowMs, agoMs)
    return agentThreadSummary(spec.id, spec.title, {
      preview: spec.prompt,
      workflow_id: spec.workflowId,
      created_at: at,
      updated_at: at,
      last_message_at: at,
    })
  })

  const transcripts: Record<string, AgentMessage[]> = Object.fromEntries(
    Object.values(GROUPED_HISTORY_THREADS).map((spec) => [
      spec.id,
      agentUserTranscript(spec.id, spec.workflowId, spec.prompt),
    ]),
  )

  return { workflows, threads, transcripts }
}
