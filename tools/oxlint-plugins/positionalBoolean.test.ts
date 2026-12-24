import { RuleTester } from 'oxlint/plugins-dev'
import { describe, it } from 'vitest'

import { noPositionalBooleanParams } from './positionalBoolean'

RuleTester.describe = describe
RuleTester.it = it

new RuleTester({
  languageOptions: { parserOptions: { lang: 'ts' } },
}).run('no-positional-boolean-params', noPositionalBooleanParams, {
  valid: [
    {
      name: 'a lone flag, an options object, a widened union, and an overload signature',
      code: `
export function setVisible(visible: boolean) {}
export function setVisibleFor(this: Window, visible: boolean) {}
export function select(node: Node, options: { append?: boolean } = {}) {}
export function deselect(node: Node, options?: boolean | DeselectOptions) {}
export function legacy(node: Node, append: boolean): void
export function legacy(node: Node, options?: unknown) {}
`,
    },
    {
      name: 'callbacks whose signature the caller owns, accessors, and constructors',
      code: `
watch(source, (value: string, immediate: boolean) => {})
items.forEach(function (item: Item, last: boolean) {})
const onToggle = debounce((id: string, on: boolean) => {}) as Handler
export const helpers = { toggle(id: string, on: boolean) {} }
class Canvas {
  set flag(value: boolean) {}
  constructor(id: string, visible: boolean) {}
}
`,
    },
  ],
  invalid: [
    {
      name: 'exported functions with a flag beside other parameters',
      code: `
export function select(node: Node, append: boolean) {}
export const toggle = (id: string, on = false) => {}
export default function (name: string, strict: boolean | undefined) {}
`,
      errors: [
        { messageId: 'positionalBoolean' },
        { messageId: 'positionalBoolean' },
        { messageId: 'positionalBoolean' },
      ],
    },
    {
      name: 'module-private and nested functions with a flag beside other parameters',
      code: `
function makeBadge(text: string, color: string, outlined: boolean) {}
const toggle = function (id: string, on: boolean) {}
function outer() {
  const inner = (node: Node, append = true) => {}
}
const cast = ((id: string, on: boolean) => {}) as Toggle
const checked = ((id: string, on: boolean) => {}) satisfies Toggle
const asserted = (((id: string, on: boolean) => {}) as Toggle | null)!
`,
      errors: [
        { messageId: 'positionalBoolean' },
        { messageId: 'positionalBoolean' },
        { messageId: 'positionalBoolean' },
        { messageId: 'positionalBoolean' },
        { messageId: 'positionalBoolean' },
        { messageId: 'positionalBoolean' },
      ],
    },
    {
      name: 'methods of any visibility report each flag',
      code: `
export class Canvas {
  deselectAll(keep?: Node, sendEvent?: boolean, redraw?: true) {}
  static create(id: string, debug: boolean) {}
  private draw(fg: boolean, bg: string) {}
  protected clear(all: boolean, emit: string) {}
  #reset(hard: boolean, reason: string) {}
}
`,
      errors: [
        { messageId: 'positionalBoolean' },
        { messageId: 'positionalBoolean' },
        { messageId: 'positionalBoolean' },
        { messageId: 'positionalBoolean' },
        { messageId: 'positionalBoolean' },
        { messageId: 'positionalBoolean' },
      ],
    },
  ],
})
