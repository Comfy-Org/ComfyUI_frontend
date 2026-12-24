import type { Message, NodeRef, Reply, Scenario, Step } from './types'

const WORKFLOW = 'Product shot'

const vaeEncode: NodeRef = { nodeId: 7, label: 'VAE Encode' }
const vaeDecode: NodeRef = { nodeId: 9, label: 'VAE Decode' }
const upscaler: NodeRef = { nodeId: 10, label: 'Load Upscale Model' }
const loadVae: NodeRef = { nodeId: 13, label: 'Load VAE' }
const saveImage: NodeRef = { nodeId: 12, label: 'Save Image' }

const diagnosis: Message = [
  {
    p: [
      'The last run of “Product shot” failed with 3 issues. They come from 2 problems:',
    ],
  },
  {
    ordered: true,
    list: [
      ['No VAE. ', vaeEncode, ' and ', vaeDecode, ' both need one.'],
      [
        'A missing model. ',
        upscaler,
        ' uses 4x_foolhardy_Remacri, which is not installed.',
      ],
    ],
  },
  {
    p: [
      'I’ll add one VAE for both nodes, and switch the upscaler to 4x-UltraSharp, which you have.',
    ],
  },
]

const fixed: Message = [
  { p: ['Both problems are fixed in “Product shot”:'] },
  {
    list: [
      [
        'Added ',
        loadVae,
        ' and connected it to ',
        vaeEncode,
        ' and ',
        vaeDecode,
        '.',
      ],
      [
        'Switched ',
        upscaler,
        ' to 4x-UltraSharp. Fine details may look a little different.',
      ],
    ],
  },
  {
    p: [
      'I have not run it yet. It runs on this computer and uses no credits. Run it now?',
    ],
  },
]

const askToRun: Step = {
  do: 'user',
  replies: [
    {
      say: 'Yes, run it',
      match: /\b(yes|yep|sure|ok|okay|run|go)\b/i,
    },
    {
      say: 'What did you change?',
      match: /\b(what|which|change|changed)\b/i,
      asksAgain: true,
      next: [
        {
          do: 'say',
          message: [
            {
              p: [
                'I added 1 node (',
                loadVae,
                '), made 2 connections, and changed 1 value on ',
                upscaler,
                '. Undo in ComfyUI takes it all back in one step.',
              ],
            },
          ],
        },
      ],
    },
  ],
}

const howIsItGoing: Reply = {
  say: 'How’s it going?',
  match: /\b(how|going|progress|status|done|long)\b/i,
  next: [
    {
      do: 'say',
      message: ({ progress }) => {
        if (!progress) return [{ p: ['It is just finishing.'] }]
        const seconds = Math.round((Date.now() - progress.startedAt) / 1000)
        const step = progress.step
          ? `, step ${progress.step} of ${progress.steps}`
          : ''
        return [
          {
            p: [
              'Still running. It is on ',
              { nodeId: Number(progress.nodeId), label: progress.nodeTitle },
              `${step}, ${seconds} ${seconds === 1 ? 'second' : 'seconds'} so far.`,
            ],
          },
        ]
      },
    },
  ],
}

const run: Step = {
  do: 'run',
  whileRunning: [howIsItGoing],
  stopped: [
    {
      p: [
        'The run was stopped, so there is no new image. The fixes are still in “Product shot”.',
      ],
    },
  ],
  refused: [
    {
      p: [
        'ComfyUI did not start the run, because “Product shot” still has errors. Something changed since my fix.',
      ],
    },
  ],
}

const finished: Step = {
  do: 'say',
  message: ({ run }) => {
    if (run?.outcome !== 'finished') return []
    return [
      {
        p: [
          `Done in ${run.seconds} seconds, with no errors. The image is in `,
          saveImage,
          '.',
        ],
      },
      ...(run.image
        ? [{ image: run.image, alt: 'Terracotta bottle on a stone plinth' }]
        : []),
    ]
  },
}

const askForFix: Step = {
  do: 'user',
  replies: [
    { say: 'Fix it', match: /\b(fix|error|errors|wrong|broken|repair)\b/i },
  ],
}

const permission: Step = {
  do: 'askToEdit',
  denied: [
    {
      p: [
        'OK, I changed nothing. To fix it yourself, add a Load VAE node, connect it to ',
        vaeEncode,
        ' and ',
        vaeDecode,
        ', and pick an installed model in ',
        upscaler,
        '.',
      ],
    },
  ],
  askAgain: {
    say: 'Go ahead and fix it',
    match: /\b(fix|go|ok|yes|ahead|again)\b/i,
  },
}

const readAndExplain: Step[] = [
  { do: 'hideErrorNotice' },
  {
    do: 'tool',
    doing: 'Reading “Product shot”',
    done: 'Read “Product shot”',
    ms: 900,
  },
  {
    do: 'tool',
    doing: 'Reading the last run',
    done: 'Read 3 issues from the last run',
    ms: 900,
  },
  { do: 'say', message: diagnosis },
]

const addVae: Step = {
  do: 'edit',
  doing: 'Adding Load VAE',
  done: 'Added Load VAE',
  ops: [
    {
      kind: 'addNode',
      id: 13,
      type: 'VAELoader',
      pos: [0, 830],
      size: [300, 80],
    },
    {
      kind: 'setWidget',
      nodeId: 13,
      name: 'vae_name',
      value: 'ae.safetensors',
    },
  ],
}
const connectVae: Step = {
  do: 'edit',
  doing: 'Connecting it to VAE Encode and VAE Decode',
  done: 'Connected it to VAE Encode and VAE Decode',
  ops: [
    { kind: 'connect', from: 13, output: 0, to: 7, input: 'vae' },
    { kind: 'connect', from: 13, output: 0, to: 9, input: 'vae' },
  ],
}
const switchUpscaler: Step = {
  do: 'edit',
  doing: 'Switching the upscale model',
  done: 'Switched the upscale model',
  ops: [
    {
      kind: 'setWidget',
      nodeId: 10,
      name: 'model_name',
      value: '4x-UltraSharp.pth',
    },
  ],
}

export const fixErrors: Scenario = {
  id: 'fix-errors',
  title: 'Fix a failed run',
  workflow: WORKFLOW,
  steps: [
    askForFix,
    ...readAndExplain,
    permission,
    { do: 'startEditing' },
    addVae,
    connectVae,
    switchUpscaler,
    { do: 'doneEditing' },
    { do: 'say', message: fixed },
    askToRun,
    run,
    finished,
  ],
}

export const fixWhileAway: Scenario = {
  id: 'fix-while-away',
  title: 'You switch tabs while it works',
  workflow: WORKFLOW,
  steps: [
    askForFix,
    ...readAndExplain,
    permission,
    { do: 'startEditing' },
    addVae,
    { do: 'wait', ms: 900 },
    {
      do: 'openTab',
      workflow: 'Upscale 4x',
      caption: 'You switch tabs',
    },
    { do: 'wait', ms: 1800 },
    connectVae,
    { do: 'wait', ms: 1500 },
    switchUpscaler,
    { do: 'wait', ms: 1500 },
    { do: 'doneEditing' },
    { do: 'say', message: fixed },
    askToRun,
    run,
    finished,
  ],
}
