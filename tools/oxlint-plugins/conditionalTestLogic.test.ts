import { RuleTester } from 'oxlint/plugins-dev'
import { describe, it } from 'vitest'

import { noConditionalTestLogic } from './conditionalTestLogic'

RuleTester.describe = describe
RuleTester.it = it

const error = (construct: string) => ({
  messageId: 'conditional' as const,
  data: { construct },
})

new RuleTester({
  languageOptions: { parserOptions: { lang: 'ts' } },
}).run('no-conditional-test-logic', noConditionalTestLogic, {
  valid: [
    {
      name: 'hooks, describe bodies, and module helpers',
      code: `
function build(x) { return x ? 1 : 2 }
describe('suite', () => {
  if (flag) {}
  for (const c of cases) {}
  beforeEach(() => { if (a) reset() })
  afterEach(() => { for (const h of handles) h.close() })
  test.beforeEach(async () => { if (a) {} })
  test.describe('nested', () => { while (a) {} })
})
`,
    },
    {
      name: 'retry probes, browser callbacks, fakes, and inline helpers',
      code: `
it('probes', async () => {
  await expect.poll(async () => (a ? 1 : null)).toBe(1)
  await expect(async () => { if (!a) throw new Error() }).toPass()
  await page.evaluate(() => { for (const n of nodes) n.x = 1 })
  vi.fn((x) => (x ? 1 : 2))
  const pick = (x) => { if (x) return 1 }
  expect(items.map((i) => i.id)).toEqual([1, 2])
  const v = a ?? b
  a?.b()
})
`,
    },
    {
      name: 'table rows and a skip with a condition',
      code: `
it.each([[a ? 1 : 2]])('row %s', (n) => { expect(n).toBe(1) })
test.skip(({ browserName }) => browserName === 'webkit' ? true : false, 'r')
it.runIf(a ? b : c)('gated', () => {})
test.fail(() => (a ? true : false), 'r')
`,
    },
    {
      name: 'an extend of something other than a test',
      code: `
const schema = zBase.extend({})
schema('x', () => { if (a) {} })
`,
    },
    {
      name: 'a parameter that shadows a fixture name',
      code: `
const custom = test.extend({})
function helper(custom) {
  custom('label', () => { if (ready) work() })
}
`,
    },
    {
      name: 'parameters and local functions with test-like names',
      code: `
function helper(customTest, test, it) {
  customTest('label', () => { if (ready) work() })
  test('label', () => { if (ready) work() })
  it('label', () => { if (ready) work() })
}
function localTest(label, fn) { fn() }
localTest('label', () => { if (ready) work() })
`,
    },
    {
      name: 'a member destructured from a fixture',
      code: `
const { describe: suite } = test.extend({})
suite('group', () => { if (flag) work() })
`,
    },
  ],
  invalid: [
    {
      name: 'every construct in a plain test body',
      code: `
it('all', () => {
  if (a) {}
  const v = a ? 1 : 2
  switch (a) {}
  for (let i = 0; i < 1; i++) {}
  for (const k in o) {}
  for (const x of xs) {}
  while (a) {}
  do {} while (a)
  xs.forEach((x) => expect(x).toBe(1))
  a && expect(1).toBe(1)
})
`,
      errors: [
        error('if'),
        error('ternary'),
        error('switch'),
        error('for'),
        error('for-in'),
        error('for-of'),
        error('while'),
        error('do-while'),
        error('forEach'),
        error('&& statement'),
      ],
    },
    {
      name: 'short-circuit statements behind await, void, or a nested operand',
      code: `
test('a', async ({ page }) => {
  await (ready && page.click(x))
  void (a && expect(b).toBe(1))
  ;(a || b) && expect(c).toBe(1)
})
`,
      errors: [
        error('&& statement'),
        error('&& statement'),
        error('&& statement'),
      ],
    },
    {
      name: 'aliased tests, modifiers, each rows, options, and steps',
      code: `
agentTest('a', async () => { if (a) {} })
test.only('b', { tag: '@x' }, async () => { for await (const x of s) {} })
it.each([1])('c %s', (n) => { if (n) {} })
it.for([1])('d %s', (n) => { if (n) {} })
test('e', async () => {
  await test.step('s', async () => { if (a) {} })
})
it.runIf(enabled)('f', () => { if (a) {} })
test.skipIf(disabled)('g', () => { for (const x of xs) {} })
test.fail('h', () => { while (a) {} })
const withOpener = test.extend({})
withOpener('i', async () => {
  await withOpener.step('s', () => { switch (a) {} })
})
function register() {
  custom('j', () => { do {} while (a) })
}
const custom = withOpener.extend({})
register()
`,
      errors: [
        error('if'),
        error('for-await-of'),
        error('if'),
        error('if'),
        error('if'),
        error('if'),
        error('for-of'),
        error('while'),
        error('switch'),
        error('do-while'),
      ],
    },
    {
      name: 'imported tests and a fixture extended from one',
      code: `
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { it } from 'vitest'
import { agentTest } from './agentFixture'
test('a', () => { if (a) {} })
it('b', () => { if (a) {} })
agentTest('c', () => { if (a) {} })
const extended = test.extend({})
extended('d', () => { if (a) {} })
`,
      errors: [error('if'), error('if'), error('if'), error('if')],
    },
  ],
})
