import { RuleTester } from 'oxlint/plugins-dev'
import { describe, it } from 'vitest'

import { noBritishSpelling } from './britishSpelling'

RuleTester.describe = describe
RuleTester.it = it

new RuleTester({
  languageOptions: { parserOptions: { lang: 'ts' } },
}).run('no-british-spelling', noBritishSpelling, {
  valid: [
    {
      name: 'contracts this file does not declare, and American spellings',
      code: `
import { ISerialisedNode } from '@/lib/litegraph'
import type { SerialisableGraph as Graph } from '@/lib/litegraph'
import { 'colour' as colour } from './palette'
const status = job.status === 'cancelled' ? 'grey' : job.colour
const payload = { cancelled: true }
const analyses = [new XMLHttpRequest()]
function serializeColor(isCanceled: boolean, node: ISerialisedNode, graph: Graph) {}
// Centers the canceled node and normalizes its behavior.
// The server reports \`'cancelled'\`, which maps to \`ISerialisedNode\`.
`,
    },
  ],
  invalid: [
    {
      name: 'camelCase, PascalCase, and SCREAMING_CASE declarations',
      code: `
const isCancelled = true
type ISerialisedWidget = { name: string }
interface NodeColourMap {}
const MAX_CENTRE_OFFSET = 1
function initialise(neighbourNode: unknown) {}
class Behaviours {}
`,
      errors: [
        {
          messageId: 'british',
          data: { british: 'cancelled', american: 'canceled' },
        },
        {
          messageId: 'british',
          data: { british: 'serialised', american: 'serialized' },
        },
        {
          messageId: 'british',
          data: { british: 'colour', american: 'color' },
        },
        {
          messageId: 'british',
          data: { british: 'centre', american: 'center' },
        },
        {
          messageId: 'british',
          data: { british: 'initialise', american: 'initialize' },
        },
        {
          messageId: 'british',
          data: { british: 'neighbour', american: 'neighbor' },
        },
        {
          messageId: 'british',
          data: { british: 'behaviours', american: 'behaviors' },
        },
      ],
    },
    {
      name: 'every British word in line and block comments',
      code: `
// Normalises the greyscale value.
/** Labelled with its licence. */
const value = 1
`,
      errors: [
        {
          messageId: 'british',
          data: { british: 'normalises', american: 'normalizes' },
        },
        {
          messageId: 'british',
          data: { british: 'greyscale', american: 'grayscale' },
        },
        {
          messageId: 'british',
          data: { british: 'labelled', american: 'labeled' },
        },
        {
          messageId: 'british',
          data: { british: 'licence', american: 'license' },
        },
      ],
    },
    {
      name: 'names this file chooses for imports and destructured values',
      code: `
import { serialize as serialise } from './io'
import greyscale from './greyscale'
const { color: colour } = theme
`,
      errors: [
        {
          messageId: 'british',
          data: { british: 'serialise', american: 'serialize' },
        },
        {
          messageId: 'british',
          data: { british: 'greyscale', american: 'grayscale' },
        },
        {
          messageId: 'british',
          data: { british: 'colour', american: 'color' },
        },
      ],
    },
  ],
})
