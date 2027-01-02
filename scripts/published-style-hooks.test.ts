import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, it } from 'vitest'
import { parse } from 'vue/compiler-sfc'
import type { SFCDescriptor } from 'vue/compiler-sfc'

import publishedHooks from './published-style-hooks.json' with { type: 'json' }

type TemplateRoot = NonNullable<NonNullable<SFCDescriptor['template']>['ast']>
type TemplateElement = Extract<
  TemplateRoot['children'][number],
  { tag: string }
>

const repoRoot = path.resolve(import.meta.dirname, '..')

function elementHooks(node: TemplateRoot | TemplateElement): string[] {
  const own =
    'props' in node
      ? node.props.flatMap((prop) =>
          'value' in prop && prop.value && prop.name in publishedHooks
            ? [`${prop.name}="${prop.value.content}"`]
            : [],
        )
      : []
  return [
    ...own,
    ...node.children.flatMap((child) =>
      'tag' in child ? elementHooks(child) : [],
    ),
  ]
}

function declaredHooks(): Set<string> {
  const templates = execFileSync(
    'git',
    ['ls-files', '--', 'src', 'packages', 'apps'],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 1 << 28 },
  )
    .split('\n')
    .filter((file) => file.endsWith('.vue'))
  return new Set(
    templates.flatMap((file) => {
      const source = readFileSync(path.join(repoRoot, file), 'utf8')
      const ast = parse(source, { filename: file }).descriptor.template?.ast
      return ast ? elementHooks(ast) : []
    }),
  )
}

function undeclaredHooks(): string[] {
  const declared = declaredHooks()
  return Object.entries(publishedHooks)
    .flatMap(([attribute, names]) =>
      names.map((name) => `${attribute}="${name}"`),
    )
    .filter((hook) => !declared.has(hook))
}

it('keeps every published style hook declared on some template element', () => {
  expect(
    undeclaredHooks(),
    'User stylesheets and themes select on these names. Restore each one, or delete it from published-style-hooks.json as a deliberate breaking change.',
  ).toEqual([])
})
