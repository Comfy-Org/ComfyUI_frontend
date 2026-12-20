import path from 'node:path'

import { RuleTester } from 'oxlint/plugins-dev'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Rule } from './astTypes'
import { noComments } from './noComments'
import { publishedTypeScope } from './publishedTypes.ts'

const repoFile = (relative: string) =>
  path.resolve(import.meta.dirname, '../..', relative)
const publishedTypesFile = repoFile('src/lib/litegraph/src/LGraphGroup.ts')
const ambientTypesFile = repoFile('src/types/axiosStatusRetryFlag.d.ts')

beforeAll(() => {
  publishedTypeScope(publishedTypesFile)
}, 120_000)

RuleTester.describe = describe
RuleTester.it = it

new RuleTester({
  languageOptions: { parserOptions: { lang: 'ts' } },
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
/** @deprecated Use {@link f} instead. */
export const f2 = 1
const f3 = import(/* webpackChunkName: "some chunk" */ './chunk')
/* eslint no-restricted-syntax: ["error", "CallExpression[callee.name='eval']"] */
// @vitest-environment-options {"settings":{"disableIframePageLoading":false}}
switch (f) {
  case 1:
    g()
  // falls through
  default:
    h()
}
`,
    },
    {
      name: 'legal comments that a licence requires',
      code: `/*!
  MIT License
  Copyright (c) 2023 Someone
*/
/** @license Apache-2.0 */
export const a = 1
`,
    },
    {
      name: 'JSDoc type annotations in a JavaScript file',
      filename: 'script.mjs',
      code: `/** @type {{ spec: string | null }} */
const args = { spec: null }
/** @type {{ a: { b: string } }} */
const nested = { a: { b: '' } }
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
/**
 * @callback Visitor
 * @param {string} [name='guest']
 * @returns {void}
 */
`,
    },
    {
      name: 'JSDoc on exports of a file that ships in the published types',
      filename: publishedTypesFile,
      code: `/** Bounding box in graph coordinates. */
export const bounding = [0, 0, 0, 0]
export class Group {
  /** Marks the canvas dirty. */
  recomputeInsideNodes() {}
  /** @deprecated Use {@link recomputeInsideNodes}. */
  recompute() {}
}
const holder = { size: 1 }
/** Size shared by every group. */
const { size } = holder
export { size }
`,
    },
    {
      name: 'JSDoc in an ambient block of a file the types build includes',
      filename: ambientTypesFile,
      code: `declare module 'axios' {
  interface AxiosRequestConfig {
    /** Sends once, skipping the shared 429/502/503/504 retry. */
    __skipStatusRetry?: boolean
  }
}
`,
    },
    {
      name: '@ts-expect-error naming the compiler error a test asserts',
      filename: 'widget.test.ts',
      code: `// @ts-expect-error string is not assignable to number
const a: number = 'x'
`,
    },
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
        { messageId: 'block' },
      ],
    },
    {
      name: 'machine instructions with prose appended',
      code: `// oxlint-disable-next-line no-console -- debugging aid
console.log(1)
// @ts-expect-error the fixture is deliberately malformed
const a: string = 1
/* c8 ignore start — requires a live GPU device */
/**
 * Combo input spec.
 * @deprecated Use the V2 spec.
 */
const legacy = 1
/** @vitest-environment happy-dom
 * because the canvas needs a DOM */
/* eslint no-console: "off" -- logging util */
`,
      errors: [
        { messageId: 'instructionWithProse' },
        { messageId: 'instructionWithProse' },
        { messageId: 'instructionWithProse' },
        { messageId: 'instructionWithProse' },
        { messageId: 'instructionWithProse' },
        { messageId: 'instructionWithProse' },
      ],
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
/** Documented and preceded by a directive. */
// oxlint-disable-next-line no-var
export var e = 1
export type F =
  | 'left'
  /** Arm of an exported union. */
  | 'auto'
`,
      errors: Array.from({ length: 8 }, () => ({ messageId: 'exportedJsdoc' })),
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
      errors: Array.from({ length: 6 }, () => ({ messageId: 'jsdoc' })),
    },
    {
      name: 'other comments in a file that ships in the published types',
      filename: publishedTypesFile,
      code: `/** Module-private helper. */
function a() {}
export class Group {
  /** Private member of an exported class. */
  private b = 1
  run() {
    // explains the next line
    return a()
  }
}
/* a block note */
export const c = 1
export const d = Number(/** Seed before rounding. */ 1.5)
`,
      errors: [
        { messageId: 'jsdoc' },
        { messageId: 'jsdoc' },
        { messageId: 'line' },
        { messageId: 'block' },
        { messageId: 'jsdoc' },
      ],
    },
    {
      name: 'exported JSDoc outside the ambient block of a file the types build includes',
      filename: ambientTypesFile,
      code: `declare module 'axios' {
  interface AxiosRequestConfig {
    __skipStatusRetry?: boolean
  }
}
/** Retry budget shared by every request. */
export declare const retryBudget: number
`,
      errors: [{ messageId: 'exportedJsdoc' }],
    },
    {
      name: 'exported JSDoc in a file outside the published types',
      filename: repoFile('src/utils/linkFixer.ts'),
      code: `/** Bounding box in graph coordinates. */
export const bounding = [0, 0, 0, 0]
/** @deprecated Use {@link bounding}. */
export const box = bounding
`,
      errors: [{ messageId: 'exportedJsdoc' }],
    },
    {
      name: 'JSDoc type annotations are documentation in a TypeScript file',
      code: `/** @type {string} */
const a = ''
`,
      errors: [{ messageId: 'jsdoc' }],
    },
    {
      name: 'a directive name with a suffix is prose, not a directive',
      code: `// eslint-disable-next-line-ish intended note
const a = 1
// @ts-expect-error-free zone
const b = 2
`,
      errors: [{ messageId: 'line' }, { messageId: 'line' }],
    },
    {
      name: 'prose beside JSDoc type annotations in a JavaScript file',
      filename: 'script.mjs',
      code: `/** @type {string} Value from server */
const a = ''
/**
 * @param {string} value
 * Explanation here.
 * @returns {string}
 */
function b(value) {}
`,
      errors: [
        { messageId: 'instructionWithProse' },
        { messageId: 'instructionWithProse' },
      ],
    },
    {
      name: '@ts-expect-error with prose outside a test file',
      filename: 'widget.ts',
      code: `// @ts-expect-error string is not assignable to number
const a: number = 'x'
`,
      errors: [{ messageId: 'instructionWithProse' }],
    },
    {
      name: 'eslint config words in a line comment are prose',
      code: `// global may arrive asynchronously
const a = 1
`,
      errors: [{ messageId: 'line' }],
    },
  ],
})

const reportsInAmbientBlockOutsidePublishedTypes: Rule = {
  meta: noComments.meta,
  create(context) {
    const reported: unknown[] = []
    const recordingContext: typeof context = Object.create(context, {
      report: {
        value: (descriptor: { messageId?: string }) =>
          reported.push(descriptor.messageId),
      },
    })
    const visitors = noComments.create!(recordingContext)
    return {
      Program(node) {
        visitors.Program?.(node)
        expect(reported).toEqual(['exportedJsdoc'])
      },
    }
  },
}

new RuleTester({
  languageOptions: { parserOptions: { lang: 'ts' } },
}).run('no-comments-ambient', reportsInAmbientBlockOutsidePublishedTypes, {
  valid: [
    {
      name: 'JSDoc in an ambient block of a file outside the published types is reported',
      filename: repoFile('src/utils/linkFixer.ts'),
      code: `declare module 'axios' {
  interface AxiosRequestConfig {
    /** Sends once, skipping the shared retry. */
    __skipStatusRetry?: boolean
  }
}
`,
    },
  ],
  invalid: [],
})
