import type { EditOp } from '@/prototypes/des1417/bridge'

import {
  POSTER,
  ask,
  askYesNo,
  change,
  guidance,
  latent,
  lora,
  poster,
  prompt,
  read,
  saveImage,
  say,
  set,
  upscalePoster,
  upscalerAdded,
  valueOf,
} from './parts'
import type { NodeRef, Scenario, Step } from './types'

const changeThenUndo: Scenario = {
  id: 'change-then-undo',
  title: 'Change it, then undo',
  group: 'change',
  workflow: POSTER,
  setup: poster,
  steps: [
    ask('Make it wider', /\b(wide|wider|size|landscape)\b/i),
    ...change('Changing the size', 'Changed the width to 1344', [
      set(4, 'width', 1344),
    ]),
    say({
      p: [
        latent,
        ' in “Poster” is now 1344 × 1024. It was 1024 × 1024. I have not run it.',
      ],
    }),
    {
      do: 'person',
      hint: 'Change any value in ComfyUI yourself, like the steps.',
      act: (comfy) => comfy.editAsPerson(POSTER, [set(9, 'steps', 40)]),
      isDone: (comfy) => comfy.undoSteps(POSTER) > 1,
    },
    {
      do: 'person',
      hint: 'Undo in ComfyUI once. Only your own change goes back.',
      act: (comfy) => comfy.undo(POSTER),
      isDone: (comfy) => comfy.undoSteps(POSTER) < 2,
    },
    {
      do: 'person',
      hint: 'Undo again. Claude Code’s change goes back too.',
      act: (comfy) => comfy.undo(POSTER),
      isDone: (comfy) => comfy.undoSteps(POSTER) < 1,
    },
    ask('Is it still wide?', /\b(still|wide|now|undo|undid)\b/i),
    read('“Poster”', 600),
    {
      do: 'say',
      message: (now) => {
        const size = `${valueOf(now, latent, 'width')} × ${valueOf(now, latent, 'height')}`
        const isWide = valueOf(now, latent, 'width') !== 1024
        return [
          {
            p: isWide
              ? ['Yes, ', latent, ` is ${size}.`]
              : [
                  'No. You undid it in ComfyUI, so ',
                  latent,
                  ` is back to ${size}. I left it that way.`,
                ],
          },
        ]
      },
    },
  ],
}

const editWhileItWorks: Scenario = {
  id: 'edit-while-it-works',
  title: 'Edit while it works',
  group: 'change',
  workflow: POSTER,
  setup: poster,
  steps: [
    ask(
      'Make it look more like a real photo',
      /\b(photo|real|realistic|look)\b/i,
    ),
    read('“Poster”'),
    say({
      p: [
        'I’ll change 3 things in “Poster”: the LoRA strength, the guidance and the prompt.',
      ],
    }),
    { do: 'startEditing' },
    {
      do: 'edit',
      doing: 'Lowering the LoRA strength',
      done: 'Lowered the LoRA strength to 0.5',
      ops: [set(5, 'strength_model', 0.5)],
    },
    {
      do: 'person',
      hint: 'While it works, change the guidance in FluxGuidance.',
      act: (comfy) => comfy.editAsPerson(POSTER, [set(7, 'guidance', 5)]),
      isDone: (comfy) => comfy.widgetValue(POSTER, 7, 'guidance') !== 3.5,
    },
    {
      do: 'edit',
      doing: 'Checking the guidance',
      done: (now) =>
        `Kept your guidance, ${valueOf(now, guidance, 'guidance')}`,
      ops: [],
    },
    {
      do: 'edit',
      doing: 'Changing the prompt',
      done: 'Changed the prompt',
      ops: (now) => [
        set(
          6,
          'text',
          String(valueOf(now, prompt, 'text')).replace('Poster', 'Real photo'),
        ),
      ],
    },
    { do: 'doneEditing' },
    {
      do: 'say',
      message: (now) => [
        { p: ['Done, with one thing left as you set it:'] },
        {
          list: [
            [lora, ' is now at strength 0.5.'],
            [prompt, ' now starts with “Real photo of”.'],
            [
              'You changed ',
              guidance,
              ` to ${valueOf(now, guidance, 'guidance')} while I worked, so I kept yours. I was going to use 2.5.`,
            ],
          ],
        },
      ],
    },
  ],
}

const NEW = 'Upscale a photo'
const inNew = (nodeId: number, label: string): NodeRef => ({
  nodeId,
  label,
  workflow: NEW,
})

const buildUpscaler: Step[] = [
  {
    do: 'tool',
    doing: 'Opening a new workflow tab',
    done: `Opened “${NEW}” in a new tab`,
    ms: 700,
    act: (comfy) => comfy.openWorkflow(NEW),
  },
  { do: 'startEditing', workflow: NEW },
  {
    do: 'edit',
    doing: 'Adding Load Image and Load Upscale Model',
    done: 'Added Load Image and Load Upscale Model',
    ops: [
      { kind: 'addNode', id: 1, type: 'LoadImage', pos: [80, 170] },
      { kind: 'addNode', id: 2, type: 'UpscaleModelLoader', pos: [420, 170] },
    ],
  },
  {
    do: 'edit',
    doing: 'Adding Upscale Image and Save Image',
    done: 'Added Upscale Image and Save Image',
    ops: [
      {
        kind: 'addNode',
        id: 3,
        type: 'ImageUpscaleWithModel',
        pos: [420, 330],
      },
      { kind: 'addNode', id: 4, type: 'SaveImage', pos: [420, 470] },
    ],
  },
  {
    do: 'edit',
    doing: 'Connecting them',
    done: 'Connected them',
    ops: [
      { kind: 'connect', from: 1, output: 0, to: 3, input: 'image' },
      { kind: 'connect', from: 2, output: 0, to: 3, input: 'upscale_model' },
      { kind: 'connect', from: 3, output: 0, to: 4, input: 'images' },
    ],
  },
  { do: 'doneEditing' },
  say({
    p: [
      'It’s in a new tab, “Upscale a photo”. “Poster” is unchanged. Pick your photo in ',
      inNew(1, 'Load Image'),
      ', then run it. The new workflow is not saved yet, and nobody else can see it.',
    ],
  }),
]

const addToPoster: Step[] = [
  ...change('Adding an upscaler', 'Added an upscaler', upscalePoster),
  say({ p: upscalerAdded }),
]

const startNew: Scenario = {
  id: 'start-new',
  title: 'Start a new workflow',
  group: 'change',
  workflow: POSTER,
  setup: { open: [POSTER] },
  steps: [
    {
      do: 'user',
      replies: [
        {
          say: 'I want to upscale photos',
          match: /\b(want|need|photos)\b/i,
          next: [
            read('“Poster”', 600),
            {
              do: 'user',
              prompt: {
                kind: 'choice',
                question: 'Where do you want the upscaling?',
              },
              replies: [
                {
                  say: 'In a new workflow',
                  detail: 'Opens in a new tab. “Poster” stays as it is.',
                  match: /\b(new|separate)\b/i,
                  next: buildUpscaler,
                },
                {
                  say: 'In “Poster”',
                  detail: 'Enlarges each new image before it’s saved.',
                  match: /\b(poster|this|here|add)\b/i,
                  next: addToPoster,
                },
              ],
            },
          ],
        },
        {
          say: 'Build me an upscaling workflow',
          match: /\b(build|make|create)\b/i,
          next: buildUpscaler,
        },
      ],
    },
    ask('Build a new one for sketches', /\b(sketch|sketches|new|another)\b/i),
    {
      do: 'tool',
      doing: 'Opening a new workflow tab',
      done: 'Could not open a new tab in ComfyUI',
      ms: 1200,
      fails: true,
    },
    say({
      p: [
        'I made “Upscale a sketch”, but I couldn’t open it for you. Open it here: ',
        { workflow: 'Upscale a sketch', label: 'Upscale a sketch' },
      ],
    }),
  ],
}

const installBoth: Step[] = [
  {
    do: 'tool',
    doing: 'Installing the node pack',
    done: 'Installed the node pack',
    ms: 1200,
  },
  {
    do: 'tool',
    doing: 'Downloading the model',
    done: 'Downloaded the model',
    ms: 1800,
  },
  say({
    p: [
      'Both are installed. Restart ComfyUI when you’re ready, then ask me again. “Poster” is unchanged.',
    ],
  }),
]

const SECOND_PASS = [11, 12, 13, 14]
const deleteSecondPass: Step[] = [
  ...change('Deleting 4 nodes', 'Deleted 4 nodes', [
    ...SECOND_PASS.map((nodeId): EditOp => ({ kind: 'removeNode', nodeId })),
    { kind: 'connect', from: 10, output: 0, to: 15, input: 'images' },
  ]),
  say({
    p: [
      'Done. ',
      saveImage,
      ' now saves the first image. Undo in ComfyUI brings all 4 nodes back in one step.',
    ],
  }),
]
const askForSomethingBig: Scenario = {
  id: 'ask-for-something-big',
  title: 'Ask for something big',
  group: 'change',
  workflow: POSTER,
  setup: poster,
  steps: [
    ask('Cut the bottle out of the background', /\b(cut|background|remove)\b/i),
    read('your installed nodes and models'),
    say(
      { p: ['ComfyUI can’t do that yet. It needs 2 things first:'] },
      {
        list: [
          ['Install a node pack for removing backgrounds.'],
          ['Download its model, about 180 MB.'],
        ],
      },
    ),
    askYesNo(
      {
        status: 'Nothing is installed yet. ComfyUI has to restart after it.',
        question: 'Install both?',
      },
      {
        say: 'Yes, install both',
        match: /\b(yes|ok|install|sure|go)\b/i,
        next: installBoth,
      },
      [say({ p: ['OK. I installed nothing, and “Poster” is unchanged.'] })],
    ),
    ask('Remove the whole second pass', /\b(remove|delete|second|pass)\b/i),
    say({
      p: [
        'That deletes 4 of the 15 nodes in “Poster”: ',
        { nodeId: 11, label: 'Upscale Image By' },
        ', ',
        { nodeId: 12, label: 'VAE Encode' },
        ', the second ',
        { nodeId: 13, label: 'KSampler' },
        ' and its ',
        { nodeId: 14, label: 'VAE Decode' },
        '. Your images will be 1024 × 1024 instead of 1536 × 1536.',
      ],
    }),
    askYesNo(
      {
        status: 'Nothing is deleted yet.',
        question: 'Delete the 4 nodes?',
      },
      {
        say: 'Yes, delete them',
        match: /\b(yes|ok|delete|sure|go)\b/i,
        next: deleteSecondPass,
      },
      [say({ p: ['OK. I deleted nothing, and “Poster” is unchanged.'] })],
    ),
  ],
}

/** Scenarios about changes in ComfyUI. */
export const changeScenarios: Scenario[] = [
  changeThenUndo,
  editWhileItWorks,
  startNew,
  askForSomethingBig,
]
