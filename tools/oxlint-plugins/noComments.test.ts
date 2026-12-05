import { RuleTester } from 'oxlint/plugins-dev'
import { describe, it } from 'vitest'

import { noComments } from './noComments'

RuleTester.describe = describe
RuleTester.it = it

new RuleTester({
  languageOptions: { parserOptions: { lang: 'ts' } }
}).run('no-comments', noComments, {
  valid: [
    {
      name: 'machine instructions with no prose',
      code: `/// <reference types="vite/client" />
/* global process */
/* eslint no-console: "off", complexity: ["error", 5] */
/** @vitest-environment happy-dom */
// oxlint-disable-next-line no-console, eslint/no-alert
console.log(1)
/* oxlint-disable
   vitest/prefer-each */
// @ts-expect-error
const a: string = 1
// fallow-ignore-next-line complexity
function b() {}
/* c8 ignore start */
const c = import(/* @vite-ignore */ url)
/* c8 ignore stop */
const d = /* @__PURE__ */ make()
/** @knipIgnoreUnusedButUsedByCustomNodes */
export const e = 1
/** @deprecated */
export const f = 1
// @vitest-environment-options {"settings":{"disableIframePageLoading":false}}
switch (f) {
  case 1:
    g()
  // falls through
  default:
    h()
}
`
    },
    {
      name: 'legal comments that a licence requires',
      code: `/*!
  MIT License
  Copyright (c) 2023 Someone
*/
/** @license Apache-2.0 */
export const a = 1
`
    },
    {
      name: 'JSDoc type annotations in a JavaScript file',
      filename: 'script.mjs',
      code: `/** @type {{ spec: string | null }} */
const args = { spec: null }
/**
 * @param {string[]} argv
 * @returns {{ spec: string | null }}
 */
function parse(argv) {}
/**
 * @template T
 * @param {T} value
 * @returns {T}
 */
function identity(value) {}
`
    }
  ],
  invalid: [
    {
      name: 'plain comments of each syntax',
      code: `// explains the next line
const a = 1
/* a block note */
const b = 2
/*** a banner */
const c = 3
`,
      errors: [
        { messageId: 'line' },
        { messageId: 'block' },
        { messageId: 'block' }
      ]
    },
    {
      name: 'machine instructions with prose appended',
      code: `// oxlint-disable-next-line no-console -- debugging aid
console.log(1)
// @ts-expect-error the fixture is deliberately malformed
const a: string = 1
/* c8 ignore start — requires a live GPU device */
/** @vitest-environment happy-dom
 * because the canvas needs a DOM */
/* eslint no-console: "off" -- logging util */
`,
      errors: [
        { messageId: 'instructionWithProse' },
        { messageId: 'instructionWithProse' },
        { messageId: 'instructionWithProse' },
        { messageId: 'instructionWithProse' },
        { messageId: 'instructionWithProse' }
      ]
    },
    {
      name: 'JSDoc on exported declarations and their public members',
      code: `/** Exported function. */
export function a() {}
/** Exported later through a specifier. */
function b() {}
export { b }
/** Default export. */
export default class C {
  /** Public method of an exported class. */
  run() {}
  /** Protected members are visible to subclasses. */
  protected step() {}
}
export interface D {
  /** Member of an exported interface. */
  value: number
}
declare global {
  /** Global augmentation. */
  interface Window { x: number }
}
/** Documented and preceded by a directive. */
// oxlint-disable-next-line no-var
export var e = 1
export type F =
  | 'left'
  /** Arm of an exported union. */
  | 'auto'
`,
      errors: Array.from({ length: 9 }, () => ({ messageId: 'exportedJsdoc' }))
    },
    {
      name: 'JSDoc on non-exported, private, and local symbols',
      code: `/** Module-private helper. */
function a() {}
export class B {
  /** Private member of an exported class. */
  private c = 1
  /** ES private member. */
  #d = 2
  e() {
    /** Local inside a method body. */
    const f = 1
    return f
  }
}
export const g = () => ({
  /** Property of an object an exported arrow returns. */
  h: 1
})
/** Dangling JSDoc before an import. */
import { i } from './i'
`,
      errors: Array.from({ length: 6 }, () => ({ messageId: 'jsdoc' }))
    },
    {
      name: 'JSDoc type annotations are documentation in a TypeScript file',
      code: `/** @type {string} */
const a = ''
`,
      errors: [{ messageId: 'jsdoc' }]
    },
    {
      name: 'eslint config words in a line comment are prose',
      code: `// global may arrive asynchronously
const a = 1
`,
      errors: [{ messageId: 'line' }]
    }
  ]
})
