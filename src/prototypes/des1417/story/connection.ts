import { whyItFailed } from './fixErrors'
import {
  POSTER,
  ask,
  change,
  firstSampler,
  guidance,
  poster,
  read,
  say,
  set,
} from './parts'
import type { Inline, Message, Reply, Scenario } from './types'

const PRODUCT = 'Product shot'

const HOW_TO_RECONNECT: Inline[] = [
  'type ',
  { code: '/mcp' },
  ', choose ComfyUI, then Reconnect.',
]

const typeMcp = (answer: Message): Reply => ({
  say: '/mcp',
  match: /\/mcp\b|\breconnect\b/i,
  next: [
    { do: 'reconnect' },
    read('“Product shot”'),
    { do: 'say', message: answer },
  ],
})

const notConnected: Scenario = {
  id: 'not-connected',
  title: 'Ask when it isn’t connected',
  group: 'connection',
  workflow: PRODUCT,
  setup: { open: [PRODUCT], lastRun: 'failed', connected: [] },
  steps: [
    ask('Why did my run fail?', /\b(why|run|fail|failed|wrong)\b/i),
    say(
      {
        p: [
          'I can’t reach ComfyUI, so I can’t see your workflow or its errors.',
        ],
      },
      { p: ['To reconnect, ', ...HOW_TO_RECONNECT] },
      { p: ['Or copy the errors in ComfyUI and paste them here.'] },
    ),
    {
      do: 'user',
      orTask: {
        hint: 'Or press “View details” in ComfyUI, then the copy icon.',
        act: (comfy) => comfy.copyAllIssues(),
        isDone: (comfy) => comfy.copiedText() !== null,
      },
      replies: [
        typeMcp([
          ...whyItFailed,
          { p: ['I haven’t changed anything. I can fix both when you ask.'] },
        ]),
        {
          say: 'Here you go',
          match: /\b(here|this|these|errors?|issues?)\b/i,
          pastes: true,
          next: [
            say(
              { p: ['Thanks. From this text, there are 2 things to fix:'] },
              {
                list: [
                  [
                    'Add a Load VAE node, and connect it to VAE Encode and VAE Decode.',
                  ],
                  [
                    'In Load Upscale Model, pick a model you have. 4x_foolhardy_Remacri is not installed.',
                  ],
                ],
              },
              {
                p: [
                  'If you want me to make these changes, reconnect first: ',
                  ...HOW_TO_RECONNECT,
                ],
              },
            ),
            {
              do: 'user',
              replies: [
                typeMcp([
                  {
                    p: [
                      'I can see “Product shot” now, with the same 3 issues. I can fix them when you ask.',
                    ],
                  },
                ]),
              ],
            },
          ],
        },
      ],
    },
  ],
}

const twoAssistants: Scenario = {
  id: 'two-assistants',
  title: 'Connect two assistants',
  group: 'connection',
  workflow: POSTER,
  setup: { ...poster, connected: ['claude', 'codex'] },
  steps: [
    ask('Lower the steps to 20', /\b(lower|steps|20)\b/i),
    {
      do: 'tool',
      doing: 'Reading “Poster”',
      done: 'Read “Poster”',
      ms: 700,
      act: (comfy) => comfy.setWorking('codex', 'Upscale 4x', true),
    },
    ...change('Lowering the steps', 'Changed steps from 30 to 20', [
      set(9, 'steps', 20),
    ]),
    say({
      p: [firstSampler, ' in “Poster” now uses 20 steps instead of 30.'],
    }),
    {
      do: 'person',
      hint: 'Codex is working in “Upscale 4x”. Open its circle in the top bar and choose “Stop editing”.',
      act: (comfy) => comfy.setEditingAllowed('codex', false),
      isDone: (comfy) => comfy.isEditingOff('codex'),
    },
    ask('Now set the guidance to 3', /\b(guidance|3|set|now)\b/i),
    ...change('Changing the guidance', 'Changed guidance from 3.5 to 3', [
      set(7, 'guidance', 3),
    ]),
    say({ p: [guidance, ' in “Poster” is now 3. It was 3.5.'] }),
  ],
}

/** Scenarios about who is connected. */
export const connectionScenarios: Scenario[] = [notConnected, twoAssistants]
