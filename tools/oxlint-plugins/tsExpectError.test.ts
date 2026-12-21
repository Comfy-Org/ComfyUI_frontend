import { RuleTester } from 'oxlint/plugins-dev'
import { describe, it } from 'vitest'

import { tsExpectErrorAssertsCompilerError } from './tsExpectError'

RuleTester.describe = describe
RuleTester.it = it

const assertion = `
// @ts-expect-error a number field rejects a string
const n: number = 'x'
`

new RuleTester({
  languageOptions: { parserOptions: { lang: 'ts' } },
}).run(
  'ts-expect-error-asserts-compiler-error',
  tsExpectErrorAssertsCompilerError,
  {
    valid: [
      {
        name: 'described assertion in a test',
        filename: 'a.test.ts',
        code: assertion,
      },
      {
        name: 'described assertion in a tsx test',
        filename: 'a.test.tsx',
        code: assertion,
      },
      {
        name: 'directive text inside a string or other comment',
        filename: 'smokePack.ts',
        code: `
const consumer = '// @ts-expect-error inside generated source'
// mentions @ts-expect-error mid-sentence
`,
      },
    ],
    invalid: [
      {
        name: 'production source',
        filename: 'a.ts',
        code: assertion,
        errors: [{ messageId: 'outsideTest' }],
      },
      {
        name: 'Playwright spec',
        filename: 'a.spec.ts',
        code: assertion,
        errors: [{ messageId: 'outsideTest' }],
      },
      {
        name: 'fixture beside tests',
        filename: '__fixtures__/graph.ts',
        code: assertion,
        errors: [{ messageId: 'outsideTest' }],
      },
      {
        name: 'directive with a suffix the compiler still honours',
        filename: 'a.ts',
        code: `// @ts-expect-error-explanation\nconst n: number = 'x'`,
        errors: [{ messageId: 'outsideTest' }],
      },
      {
        name: 'block comment directive',
        filename: 'a.ts',
        code: `/* @ts-expect-error */\nconst n: number = 'x'`,
        errors: [{ messageId: 'outsideTest' }],
      },
      {
        name: 'test directive without a description',
        filename: 'a.test.ts',
        code: `
// @ts-expect-error
const a: number = 'x'
// @ts-expect-error: -
const b: number = 'x'
`,
        errors: [{ messageId: 'undescribed' }, { messageId: 'undescribed' }],
      },
    ],
  },
)
