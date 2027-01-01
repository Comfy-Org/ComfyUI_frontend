import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

const eslint = new ESLint()
const vueNodePath =
  'src/renderer/extensions/vueNodes/lint-fixture/LintFixture.vue'

async function nodeHoverMessages(source: string, filePath = vueNodePath) {
  const [result] = await eslint.lintText(source, { filePath })
  return result.messages.filter(
    ({ ruleId, message }) =>
      ruleId === 'better-tailwindcss/no-restricted-classes' &&
      message.includes('node hover'),
  )
}

function withClass(classes: string) {
  return `<template><div class="${classes}" /></template>`
}

describe('Vue node hover utilities', () => {
  it.for<[string, number]>([
    [
      'pointer-events-auto absolute z-30 size-5 touch-none opacity-0 group-hover/node:opacity-100 focus-visible:outline-2 focus-visible:outline-white/40',
      1,
    ],
    [
      'not-group-hover/node:-ml-(--node-slot-inset) not-group-hover/node:translate-none not-group-hover/node:after:inset-0',
      3,
    ],
    [
      'not-group-hover/node:*:relative not-group-hover/node:*:left-[calc(var(--node-slot-inset)-6px)]',
      2,
    ],
  ])(
    'rejects the past regression %s',
    { timeout: 15000 },
    async ([classes, count]) => {
      expect(await nodeHoverMessages(withClass(classes))).toHaveLength(count)
      expect(
        await nodeHoverMessages(
          `<template><div :class="cn('${classes}', extra)" /></template>`,
        ),
      ).toHaveLength(count)
    },
  )

  it.for([
    'group-hover/node:invisible',
    'group-hover/node:flex',
    'group-hover/node:inline-flex',
    'group-hover/node:absolute',
    'group-hover/node:-translate-x-1/2',
    'group-hover/node:scale-105',
    'group-hover/node:transform-none',
    'group-hover/node:mt-2',
    'group-hover/node:px-2',
    'group-hover/node:-top-1',
    'group-hover/node:inset-x-0',
    'group-hover/node:w-(--width)',
    'group-hover/node:max-w-full',
    'group-hover/node:z-10',
    'group-hover/node:will-change-transform',
    'group-hover/node:blur-sm',
    'group-hover/node:filter',
    'group-hover/node:backdrop-blur-sm',
    'group-hover/node:mask-none',
    'group-hover/node:clip-path-none',
    'group-hover/node:overflow-hidden',
    'md:group-hover/node:before:opacity-100',
    'group-hover/node:[&_svg:not(.a)]:opacity-100',
    'group-hover/node:opacity-100!',
  ])('rejects %s', async (className) => {
    expect(await nodeHoverMessages(withClass(className))).toContainEqual(
      expect.objectContaining({ severity: 2 }),
    )
  })

  it.for([
    "const handleClass = cn('group-hover/node:opacity-100')",
    "const variants = cva({ base: 'group-hover/node:opacity-100' })",
    "const dotClass = 'group-hover/node:opacity-100'",
    "const rowKinds = { control: { slotClass: 'not-group-hover/node:**:data-[part=slot-dot]:translate-none' } }",
  ])('rejects the script expression %s', async (source) => {
    expect(
      await nodeHoverMessages(
        source,
        'src/renderer/extensions/vueNodes/lint-fixture/lintFixture.ts',
      ),
    ).toHaveLength(1)
  })

  it.for([
    'group-hover/node:[stroke-opacity:1]',
    'group-hover/node:stroke-white',
    'group-hover/node:fill-white',
    'group-hover/node:bg-secondary-background',
    'group-hover/node:max-md:bg-secondary-background',
    'group-hover/node:min-[400px]:bg-[red]',
    'group-hover/node:border-border-default',
    'group-hover/node:outline-white/40',
    'group-hover/node:text-base-foreground',
    'group-hover/node:shadow-black/40',
    'group-hover/node:inset-shadow-black/40',
    'group-hover:opacity-100',
    'not-group-hover:invisible',
    'group-hover/row:opacity-100',
    'hover:opacity-100',
  ])('allows %s', async (className) => {
    expect(await nodeHoverMessages(withClass(className))).toEqual([])
  })

  it('leaves components outside Vue nodes unconstrained', async () => {
    expect(
      await nodeHoverMessages(
        withClass('group-hover/node:opacity-100'),
        'src/components/lint-fixture/LintFixture.vue',
      ),
    ).toEqual([])
  })

  it('keeps the shared class restrictions on Vue nodes', async () => {
    const [result] = await eslint.lintText(
      withClass('dark:flex z-9999 group-has-checked:flex'),
      { filePath: vueNodePath },
    )
    expect(
      result.messages.filter(
        ({ ruleId }) => ruleId === 'better-tailwindcss/no-restricted-classes',
      ),
    ).toHaveLength(3)
  })
})
