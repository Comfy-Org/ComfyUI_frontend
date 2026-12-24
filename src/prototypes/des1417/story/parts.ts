import type {
  EditOp,
  ScenarioSetup,
  WidgetValue,
} from '@/prototypes/des1417/bridge'

import type {
  Inline,
  Live,
  Message,
  NodeRef,
  Reply,
  Step,
  StoryContext,
} from './types'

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
/** Asks with the assistant's own yes or no box. */
export const askYesNo = (
  prompt: { status: string; question: string },
  yes: Omit<Reply, 'answers'>,
  ifNot: Step[],
  others: Reply[] = [],
): Step => ({
  do: 'user',
  prompt: { kind: 'yesNo', ...prompt },
  replies: [
    { ...yes, answers: 'yes' },
    {
      say: 'Not now',
      match: /\b(no|not|later|skip)\b/i,
      answers: 'no',
      next: ifNot,
    },
    ...others,
  ],
})
const RUN_WORDS = /\b(yes|yep|sure|ok|okay|run|go)\b/i
/** The steps after it only play once the person agrees to a run. */
export const askToRun = (
  status: string,
  ifNot: string,
  others: Reply[] = [],
): Step =>
  askYesNo(
    { status, question: 'Run it now?' },
    { say: 'Yes, run it', match: RUN_WORDS },
    [say({ p: [ifNot] }), ask('Run it', RUN_WORDS)],
    others,
  )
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

const upscaler: NodeRef = { nodeId: 16, label: 'Load Upscale Model' }
const upscale: NodeRef = { nodeId: 17, label: 'Upscale Image (using Model)' }
/** Adds an upscaler to "Poster", just before the image is saved. */
export const upscalePoster: EditOp[] = [
  {
    kind: 'addNode',
    id: 16,
    type: 'UpscaleModelLoader',
    pos: [1160, 690],
    size: [300, 80],
  },
  set(16, 'model_name', '4x-UltraSharp.pth'),
  {
    kind: 'addNode',
    id: 17,
    type: 'ImageUpscaleWithModel',
    pos: [1540, 550],
    size: [320, 60],
  },
  { kind: 'connect', from: 16, output: 0, to: 17, input: 'upscale_model' },
  { kind: 'connect', from: 14, output: 0, to: 17, input: 'image' },
  { kind: 'connect', from: 17, output: 0, to: 15, input: 'images' },
]
export const upscalerAdded: Inline[] = [
  'Added to “Poster”: ',
  upscaler,
  ' with 4x-UltraSharp, and ',
  upscale,
  '. They run just before the image is saved.',
]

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
