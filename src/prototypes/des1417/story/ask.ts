import type { EditOp } from '@/prototypes/des1417/bridge'

import {
  POSTER,
  ask,
  askToRun,
  change,
  firstSampler,
  guidance,
  howIsItGoing,
  latent,
  loadModel,
  lora,
  poster,
  prompt,
  read,
  runAndShow,
  say,
  secondSampler,
  secondsSince,
  set,
  upscalePoster,
  upscalerAdded,
  valueOf,
} from './parts'
import type { Message, NodeRef, Reply, Scenario, Step } from './types'

const upscaleModel: NodeRef = { nodeId: 22, label: 'Load Upscale Model' }

const askAboutIt: Scenario = {
  id: 'ask-about-it',
  title: 'Ask about the workflow',
  group: 'ask',
  workflow: POSTER,
  setup: poster,
  steps: [
    ask('What does this workflow do?', /\b(what|do|does|explain)\b/i),
    read('“Poster”'),
    {
      do: 'say',
      message: (now) => [
        { p: ['“Poster” makes one image from text, in two passes:'] },
        {
          ordered: true,
          list: [
            [
              firstSampler,
              ` makes a ${valueOf(now, latent, 'width')} × ${valueOf(now, latent, 'height')} image from your `,
              prompt,
              `, in ${valueOf(now, firstSampler, 'steps')} steps.`,
            ],
            [
              'The image is enlarged 1.5 times. The ',
              secondSampler,
              ` adds detail, in ${valueOf(now, secondSampler, 'steps')} steps.`,
            ],
          ],
        },
      ],
    },
    {
      do: 'person',
      hint: 'In ComfyUI, change the steps in the first KSampler.',
      act: (comfy) => comfy.editAsPerson(POSTER, [set(9, 'steps', 45)]),
      isDone: (comfy) => comfy.widgetValue(POSTER, 9, 'steps') !== 30,
    },
    ask('Why is this slow?', /\b(slow|why|fast|faster|time|long)\b/i),
    read('“Poster”', 700),
    {
      do: 'say',
      message: (now) => {
        const steps = Number(valueOf(now, firstSampler, 'steps'))
        const isMore = steps > 30
        return [
          {
            p: [
              `Mostly the sampling. You just set `,
              firstSampler,
              ` to ${steps} steps, ${isMore ? 'up' : 'down'} from 30, so that part now takes about ${Math.round(Math.abs(steps / 30 - 1) * 100)}% ${isMore ? 'longer' : 'less time'}.`,
            ],
          },
          {
            p: [
              'The ',
              secondSampler,
              ' is slow too, because it works on the enlarged image. I haven’t changed anything.',
            ],
          },
        ]
      },
    },
    ask('Which node controls the style?', /\b(which|style|look|node)\b/i),
    say({
      p: [
        lora,
        ' has the biggest effect. It adds a product lighting style, at strength 0.8. The words in your ',
        prompt,
        ' matter too.',
      ],
    }),
  ],
}

const matchGuidance = (folder: string, value: number): Step[] => [
  read(`“Portrait” in ${folder}`),
  ...change('Changing the guidance', `Changed guidance from 3.5 to ${value}`, [
    set(7, 'guidance', value),
  ]),
  say({
    p: [
      guidance,
      ` in “Poster” is now ${value}, the same as in “Portrait” in ${folder}. It was 3.5.`,
    ],
  }),
]

const askAboutAnother: Scenario = {
  id: 'ask-about-another',
  title: 'Ask about another workflow',
  group: 'ask',
  workflow: POSTER,
  setup: poster,
  steps: [
    ask(
      'Use the same upscaler as in “Upscale 4x”',
      /\b(use|same|upscaler?|4x)\b/i,
    ),
    read('“Upscale 4x”'),
    say({
      p: [
        '“Upscale 4x” enlarges its image with 4x-UltraSharp, in ',
        { ...upscaleModel, workflow: 'Upscale 4x' },
        '. I’ll add the same upscaler to “Poster”.',
      ],
    }),
    ...change(
      'Adding the upscaler',
      'Added the upscaler from “Upscale 4x”',
      upscalePoster,
    ),
    say({
      p: [
        ...upscalerAdded,
        ' I only read “Upscale 4x”, and changed nothing in it.',
      ],
    }),
    ask(
      'Use the same guidance as in “Portrait”',
      /\b(use|same|guidance|portrait)\b/i,
    ),
    {
      do: 'tool',
      doing: 'Looking for “Portrait”',
      done: 'Found 2 workflows named “Portrait”',
      ms: 700,
    },
    {
      do: 'user',
      prompt: {
        kind: 'choice',
        question: 'You have 2 workflows named “Portrait”. Which one?',
      },
      replies: [
        {
          title: 'Portrait',
          detail: 'In the Studio folder',
          say: 'The one in Studio',
          match: /\b(studio|first)\b/i,
          next: matchGuidance('Studio', 2.5),
        },
        {
          title: 'Portrait',
          detail: 'In the Outdoor folder',
          say: 'The one in Outdoor',
          match: /\b(outdoor|second)\b/i,
          next: matchGuidance('Outdoor', 4.5),
        },
      ],
    },
  ],
}

const whyIsItStuck: Reply = {
  say: 'Why is it stuck?',
  match: /\b(why|stuck|slow|hang|frozen)\b/i,
  next: [
    {
      do: 'say',
      message: ({ progress }) => {
        if (!progress) return [{ p: ['It isn’t stuck. It is just finishing.'] }]
        const node = {
          nodeId: Number(progress.nodeId),
          label: progress.nodeTitle,
        }
        const time = secondsSince(progress.startedAt)
        return [
          {
            p: progress.step
              ? [
                  'It isn’t stuck. ',
                  node,
                  ` is on step ${progress.step} of ${progress.steps}, ${time} so far.`,
                ]
              : [
                  'It isn’t stuck. ',
                  node,
                  ` is loading flux1-dev, which is a large file, ${time} so far. This only happens on the first run after ComfyUI starts.`,
                ],
          },
        ]
      },
    },
    { do: 'wait', ms: 2500 },
  ],
}

const stopIt: Reply = {
  say: 'Stop it',
  match: /\b(stop|cancel|abort)\b/i,
  next: [
    {
      do: 'tool',
      doing: 'Stopping the run',
      done: 'Asked ComfyUI to stop the run',
      ms: 400,
      act: (comfy) => comfy.stopRun(),
    },
  ],
}

const followRun: Scenario = {
  id: 'follow-run',
  title: 'Follow a run you started',
  group: 'ask',
  workflow: POSTER,
  setup: { ...poster, loadsSlowly: true },
  steps: [
    {
      do: 'person',
      hint: 'Press Run in ComfyUI.',
      act: (comfy) => comfy.startRunAsPerson(),
      isDone: (comfy) => comfy.runProgress() !== null,
    },
    {
      do: 'followRun',
      whileRunning: [whyIsItStuck, howIsItGoing, stopIt],
      stopped: [
        {
          p: [
            'Stopped. “Poster” has no new image, and nothing in it has changed.',
          ],
        },
      ],
    },
  ],
}

const loadImage: NodeRef = { nodeId: 21, label: 'Load Image' }

const whichSampler: Message = [
  { p: ['I found 2 nodes with that name in “Poster”:'] },
  {
    list: [
      [firstSampler, ', 30 steps. It makes the first image.'],
      [
        { ...secondSampler, label: 'KSampler' },
        ', 12 steps. It adds detail after the image is enlarged.',
      ],
    ],
  },
]

const lowerFirst: Step[] = [
  ...change('Lowering the steps', 'Changed steps from 30 to 20', [
    set(9, 'steps', 20),
  ]),
  say({
    p: [
      firstSampler,
      ' in “Poster” now uses 20 steps instead of 30. The other KSampler is the same as before.',
    ],
  }),
]
const lowerSecond: Step[] = [
  ...change('Lowering the steps', 'Changed steps from 12 to 8', [
    set(13, 'steps', 8),
  ]),
  say({
    p: [
      'The ',
      secondSampler,
      ' in “Poster” now uses 8 steps instead of 12. The first one is the same as before.',
    ],
  }),
]
const lowerBoth: Step[] = [
  ...change('Lowering the steps in both', 'Lowered the steps in 2 nodes', [
    set(9, 'steps', 20),
    set(13, 'steps', 8),
  ]),
  say({
    p: [
      'In “Poster”, ',
      firstSampler,
      ' now uses 20 steps instead of 30, and the ',
      secondSampler,
      ' uses 8 instead of 12. Undo in ComfyUI takes both back in one step.',
    ],
  }),
]

const nameTheNode: Scenario = {
  id: 'name-the-node',
  title: 'Name the node to change',
  group: 'ask',
  workflow: POSTER,
  setup: poster,
  steps: [
    ask('Lower the steps in the KSampler', /\b(steps?|lower|ksampler)\b/i),
    read('“Poster”'),
    { do: 'say', message: whichSampler },
    {
      do: 'user',
      prompt: {
        kind: 'choice',
        question: '“Poster” has 2 KSamplers. Which one do you mean?',
      },
      replies: [
        {
          say: 'First image, 30 steps',
          detail: 'Makes the first image, before it’s enlarged.',
          match: /\b(first|makes|30)\b/i,
          next: lowerFirst,
        },
        {
          say: 'Added detail, 12 steps',
          detail: 'Adds detail after the image is enlarged.',
          match: /\b(second|detail|12)\b/i,
          next: lowerSecond,
        },
        {
          say: 'Both',
          detail: 'Lower the steps in both KSamplers.',
          match: /\b(both|all)\b/i,
          next: lowerBoth,
        },
        {
          say: 'The upper left one',
          answers: 'other',
          match: /\b(upper|left|right|top|bottom)\b/i,
          asksAgain: true,
          next: [
            say({
              p: [
                'I don’t want to guess from the position, because nodes move. Click a link above to see each one, then choose.',
              ],
            }),
          ],
        },
      ],
    },
    ask(
      'Use less memory in the node that loads the model',
      /\b(loads?|model|memory|less)\b/i,
    ),
    ...change(
      'Changing the weight type',
      'Changed weight_dtype to fp8_e4m3fn',
      [set(1, 'weight_dtype', 'fp8_e4m3fn')],
    ),
    say({
      p: [
        'That is ',
        loadModel,
        '. It now loads the model as fp8, which uses about half the memory. Quality can drop a little.',
      ],
    }),
  ],
}

const SAMPLER_IDS = [9, 13]
const selectTheSamplers: Scenario = {
  id: 'select-nodes',
  title: 'Select nodes, then ask',
  group: 'ask',
  workflow: POSTER,
  setup: poster,
  steps: [
    ask(
      'In the nodes I selected, change the sampler to Euler',
      /\b(selected|sampler|euler|change)\b/i,
    ),
    read('your selection', 600),
    say({
      p: [
        'Nothing is selected in “Poster”. Select the nodes, or copy them and paste them here.',
      ],
    }),
    {
      do: 'person',
      hint: 'Select both KSamplers in ComfyUI. Hold Shift to add the second.',
      act: (comfy) => comfy.selectNodes(POSTER, SAMPLER_IDS),
      isDone: (comfy) =>
        SAMPLER_IDS.every((id) =>
          comfy.selectedNodes(POSTER).some(({ nodeId }) => nodeId === id),
        ),
    },
    ask('Now change them to Euler', /\b(now|change|euler|again|try)\b/i),
    read('your selection', 600),
    ...change(
      'Changing the sampler',
      'Changed the sampler in 2 nodes',
      SAMPLER_IDS.map((id): EditOp => set(id, 'sampler_name', 'euler')),
    ),
    say({
      p: [
        'You selected 2 nodes: ',
        firstSampler,
        ' and the ',
        secondSampler,
        '. Both now use Euler instead of DPM++ 2M.',
      ],
    }),
  ],
}

const fixOnlyOne: Scenario = {
  id: 'fix-only-one',
  title: 'Fix only one error',
  group: 'ask',
  workflow: 'Upscale bottle',
  setup: { open: ['Upscale bottle', POSTER] },
  steps: [
    ask('Can I run this?', /\b(can|run|ready|wrong|ok)\b/i),
    read('“Upscale bottle”'),
    say(
      { p: ['Not yet. ComfyUI found 2 problems in “Upscale bottle”:'] },
      {
        list: [
          [
            'A missing model. ',
            upscaleModel,
            ' uses 4x_foolhardy_Remacri, which is not installed.',
          ],
          [
            'A missing image. ',
            loadImage,
            ' uses bottle-front.png, which is not in your input folder.',
          ],
        ],
      },
    ),
    ask('Just fix the missing model', /\b(model|just|only)\b/i),
    { do: 'hideErrorNotice' },
    ...change('Switching the upscale model', 'Switched the upscale model', [
      set(22, 'model_name', '4x-UltraSharp.pth'),
    ]),
    say({
      p: [
        'The missing model is fixed. ',
        upscaleModel,
        ' now uses 4x-UltraSharp, which you have. One problem is left: ',
        loadImage,
        ' still needs an image, so it can’t run yet.',
      ],
    }),
  ],
}

const commentOnResult: Scenario = {
  id: 'comment-on-result',
  title: 'Comment on the result',
  group: 'ask',
  workflow: POSTER,
  setup: { ...poster, lastRun: 'finished', images: ['dark', 'normal'] },
  steps: [
    ask('The background is too dark', /\b(dark|background|bright|light)\b/i),
    {
      do: 'tool',
      doing: 'Looking at the last image',
      done: 'Looked at the last image',
      ms: 1100,
    },
    say({
      p: [
        'I see it. The sand backdrop is almost brown, and the bottle’s right side is lost in shadow. Your ',
        prompt,
        ' asks for “dim evening light”, so I’ll change that.',
      ],
    }),
    ...change(
      'Changing the prompt',
      'Changed the light in the prompt',
      (now) => [
        set(
          6,
          'text',
          String(valueOf(now, prompt, 'text')).replace(
            'dim evening light',
            'bright soft morning light',
          ),
        ),
      ],
    ),
    say({
      p: [
        prompt,
        ' now asks for “bright soft morning light”. The rest of your text is the same. A run uses this computer and no credits.',
      ],
    }),
    askToRun(
      'The prompt is changed. Not run yet.',
      'OK, I didn’t run it. The new prompt is still in “Poster”.',
    ),
    ...runAndShow('Terracotta bottle in bright light'),
  ],
}

/** Scenarios about what the assistant understands. */
export const askScenarios: Scenario[] = [
  askAboutIt,
  askAboutAnother,
  followRun,
  nameTheNode,
  selectTheSamplers,
  fixOnlyOne,
  commentOnResult,
]
