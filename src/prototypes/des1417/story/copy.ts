import {
  POSTER,
  ask,
  change,
  poster,
  read,
  say,
  secondSampler,
  set,
  upscalePoster,
  upscalerAdded,
} from './parts'
import type { Scenario, Step } from './types'

const wasCopied: Extract<Step, { do: 'person' }>['isDone'] = (comfy) =>
  comfy.copiedText() !== null

const COPY_KEYS = navigator.platform.startsWith('Mac') ? 'Cmd+C' : 'Ctrl+C'

const copyNode: Scenario = {
  id: 'copy-node',
  title: 'Copy a node into the chat',
  group: 'copy',
  tag: 'Optional',
  workflow: POSTER,
  setup: poster,
  steps: [
    {
      do: 'person',
      hint: `Select a KSampler and copy it, with ${COPY_KEYS} or from its menu.`,
      act: (comfy) => comfy.copyNodes(POSTER, [13]),
      isDone: wasCopied,
    },
    ask('What does this one do?', /\b(what|this|one|do|does|explain)\b/i, {
      pastes: true,
    }),
    {
      do: 'say',
      message: ({ comfy }) => {
        const text = comfy.copiedText() ?? ''
        const ids = [...text.matchAll(/^.*\(node (\d+)\)$/gm)].map(([, id]) =>
          Number(id),
        )
        const links = ids.map((nodeId) => ({
          nodeId,
          label: comfy.nodeTitle(POSTER, nodeId) ?? 'That node',
        }))
        if (links.length > 1)
          return [
            { p: ['I know exactly which ones you mean:'] },
            { list: links.map((link) => [link]) },
            { p: ['This demo only has an answer for one node at a time.'] },
          ]
        const [id] = ids
        const [link] = links
        if (id === 13)
          return [
            {
              p: [
                'This is the ',
                link,
                ' that runs second. It adds detail after the image is enlarged. Denoise is 0.4, so it keeps most of the first image.',
              ],
            },
          ]
        return [
          {
            p: [
              'I know exactly which one you mean: ',
              link,
              ` in “Poster”, node ${id}. This demo only has an answer for the second KSampler.`,
            ],
          },
        ]
      },
    },
  ],
}

const copyWorkflow: Scenario = {
  id: 'copy-workflow',
  title: 'Copy another workflow into the chat',
  group: 'copy',
  tag: 'Optional',
  workflow: POSTER,
  setup: poster,
  steps: [
    {
      do: 'person',
      hint: 'Right-click the “Upscale 4x” tab and choose “Copy for assistant”.',
      act: (comfy) =>
        comfy.copyForAssistant({ kind: 'workflow', workflow: 'Upscale 4x' }),
      isDone: wasCopied,
    },
    ask('Use the upscaler from this one', /\b(use|upscaler|this)\b/i, {
      pastes: true,
    }),
    read('“Upscale 4x” and “Poster”', 1100),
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
  ],
}

const PRODUCT = 'Product shot'
const copyErrors: Scenario = {
  id: 'copy-errors',
  title: 'Copy the errors into the chat',
  group: 'copy',
  tag: 'Optional',
  workflow: PRODUCT,
  setup: { open: [PRODUCT], lastRun: 'failed' },
  steps: [
    {
      do: 'person',
      hint: 'Press “View details” in ComfyUI, then “Copy for assistant”. Or right-click one error to copy just that.',
      act: (comfy) => comfy.copyForAssistant({ kind: 'errors' }),
      isDone: wasCopied,
    },
    ask('What does this mean?', /\b(what|mean|this|these|help)\b/i, {
      pastes: true,
    }),
    {
      do: 'say',
      message: ({ comfy }) => {
        const text = comfy.copiedText() ?? ''
        const vae = [
          { nodeId: 7, label: 'VAE Encode' },
          { nodeId: 9, label: 'VAE Decode' },
        ].filter(({ nodeId }) => text.includes(`(node ${nodeId})`))
        const list = [
          ...(vae.length > 0
            ? [
                [
                  ...vae.flatMap((node, index) =>
                    index > 0 ? [' and ', node] : [node],
                  ),
                  ' can’t work without a VAE, and none is connected.',
                ],
              ]
            : []),
          ...(text.includes('Remacri')
            ? [
                [
                  { nodeId: 10, label: 'Load Upscale Model' },
                  ' asks for 4x_foolhardy_Remacri, which is not installed.',
                ],
              ]
            : []),
        ]
        return [
          {
            p: [
              list.length > 1
                ? 'These errors have 2 causes:'
                : 'This error has one cause:',
            ],
          },
          { list },
          { p: ['I haven’t changed anything. I can fix it when you ask.'] },
        ]
      },
    },
  ],
}

const nodeButton: Scenario = {
  id: 'node-button',
  title: 'Use the button on a node',
  group: 'copy',
  tag: 'Later',
  workflow: POSTER,
  setup: { ...poster, showsNodeButton: true },
  steps: [
    {
      do: 'person',
      hint: 'Select the second KSampler. Its toolbar has a button for Comfy Agent.',
      act: (comfy) => comfy.selectNodes(POSTER, [13]),
      isDone: (comfy) =>
        comfy.selectedNodes(POSTER).some(({ nodeId }) => nodeId === 13),
    },
    {
      do: 'person',
      hint: 'Open the arrow next to it and choose “Copy for Claude Code”.',
      act: (comfy) => comfy.chooseForNodeButton('claude'),
      isDone: (comfy) => comfy.nodeButtonTarget() === 'claude',
    },
    {
      do: 'person',
      hint: 'Press the button. It copies the node, and says so.',
      act: (comfy) => comfy.clickNodeButton(),
      isDone: wasCopied,
    },
    ask('Use fewer steps here', /\b(fewer|less|steps|here)\b/i, {
      pastes: true,
    }),
    ...change('Lowering the steps', 'Changed steps from 12 to 8', [
      set(13, 'steps', 8),
    ]),
    say({
      p: [
        'The ',
        secondSampler,
        ' in “Poster” now uses 8 steps instead of 12.',
      ],
    }),
  ],
}

/** Scenarios about pointing at something by copying it. */
export const copyScenarios: Scenario[] = [
  copyNode,
  copyWorkflow,
  copyErrors,
  nodeButton,
]
