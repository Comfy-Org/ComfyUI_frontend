import type {
  EditOp,
  ScenarioSetup,
  WidgetValue,
} from '@/prototypes/des1417/bridge'

import type { Live, Message, NodeRef, Reply, Step, StoryContext } from './types'

export const POSTER = 'Poster'
export const poster: ScenarioSetup = { open: [POSTER, 'Upscale 4x'] }

export const loadModel: NodeRef = { nodeId: 1, label: 'Load Diffusion Model' }
export const latent: NodeRef = { nodeId: 4, label: 'Empty Latent Image' }
export const lora: NodeRef = { nodeId: 5, label: 'Load LoRA' }
export const prompt: NodeRef = { nodeId: 6, label: 'Prompt' }
export const guidance: NodeRef = { nodeId: 7, label: 'FluxGuidance' }
export const firstSampler: NodeRef = { nodeId: 9, label: 'KSampler' }
export const secondSampler: NodeRef = { nodeId: 13, label: 'second KSampler' }
export const saveImage: NodeRef = { nodeId: 15, label: 'Save Image' }

/** A reply that only starts the steps after it. */
export const ask = (
  say: string,
  match: RegExp,
  { pastes = false } = {},
): Step => ({
  do: 'user',
  replies: [{ say, match, pastes }],
})
export const say = (...paragraphs: Message[number][]): Step => ({
  do: 'say',
  message: paragraphs,
})
export const read = (what: string, ms = 900): Step => ({
  do: 'tool',
  doing: `Reading ${what}`,
  done: `Read ${what}`,
  ms,
})
export const set = (
  nodeId: number,
  name: string,
  value: string | number,
): EditOp => ({ kind: 'setWidget', nodeId, name, value })

/** One request that makes its edits right away, as small edits do. */
export const change = (
  doing: string,
  done: Live<string>,
  ops: Live<EditOp[]>,
): Step[] => [
  { do: 'startEditing' },
  { do: 'edit', doing, done, ops },
  { do: 'doneEditing' },
]

export const valueOf = (
  { comfy }: StoryContext,
  { nodeId = 0 }: NodeRef,
  name: string,
): WidgetValue => comfy.widgetValue(POSTER, nodeId, name)

export const secondsSince = (startedAt: number): string => {
  const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000))
  return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`
}

export const howIsItGoing: Reply = {
  say: 'How’s it going?',
  match: /\b(how|going|progress|status|done|long)\b/i,
  next: [
    {
      do: 'say',
      message: ({ progress }) => {
        if (!progress) return [{ p: ['It is just finishing.'] }]
        const step = progress.step
          ? `, step ${progress.step} of ${progress.steps}`
          : ''
        return [
          {
            p: [
              'Still running. It is on ',
              { nodeId: Number(progress.nodeId), label: progress.nodeTitle },
              `${step}, ${secondsSince(progress.startedAt)} so far.`,
            ],
          },
        ]
      },
    },
  ],
}

/** Runs the scenario's workflow after a yes, and shows the new image. */
export const runAndShow = (alt: string): Step[] => [
  {
    do: 'run',
    whileRunning: [howIsItGoing],
    stopped: [{ p: ['The run was stopped, so there is no new image.'] }],
    refused: [
      {
        p: ['ComfyUI did not start the run, because the workflow has errors.'],
      },
    ],
  },
  {
    do: 'say',
    message: ({ run }) => {
      if (run?.outcome !== 'finished') return []
      const done = {
        p: [
          `Done in ${run.seconds} seconds. The new image is in `,
          saveImage,
          '.',
        ],
      }
      return run.image ? [done, { image: run.image, alt }] : [done]
    },
  },
]
