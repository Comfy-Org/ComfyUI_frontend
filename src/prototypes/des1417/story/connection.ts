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
import type { Scenario } from './types'

const PRODUCT = 'Product shot'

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
          'I’m not connected to ComfyUI, so I can’t see your workflow or its errors.',
        ],
      },
      {
        p: [
          'You can still show me: in ComfyUI, open the errors, press “Copy for assistant”, and paste it here.',
        ],
      },
    ),
    {
      do: 'person',
      hint: 'Press “View details” in ComfyUI, then “Copy for assistant”.',
      act: (comfy) => comfy.copyForAssistant({ kind: 'errors' }),
      isDone: (comfy) => comfy.copiedText() !== null,
    },
    ask('Here you go', /\b(here|this|errors?)\b/i, { pastes: true }),
    say(
      { p: ['Thanks. From this text, there are 2 things to fix:'] },
      {
        list: [
          ['Add a Load VAE node, and connect it to VAE Encode and VAE Decode.'],
          [
            'In Load Upscale Model, pick a model you have. 4x_foolhardy_Remacri is not installed.',
          ],
        ],
      },
      { p: ['I can’t make these changes until I’m connected.'] },
    ),
    ask('I connected you, look again', /\b(connected|again|look|now)\b/i),
    { do: 'connect' },
    read('“Product shot”'),
    say({
      p: [
        'I can see “Product shot” now, with the same 3 issues. I can fix them when you ask.',
      ],
    }),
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
