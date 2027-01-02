import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, it } from 'vitest'

import publishedHooks from './published-style-hooks.json' with { type: 'json' }

const repoRoot = path.resolve(import.meta.dirname, '..')
const STATIC_HOOK = /(?<![:[\w-])data-(?:slot|part)="[^"]+"/g

function declaredHooks(): Set<string> {
  const templates = execFileSync(
    'git',
    ['ls-files', '--', 'src', 'packages', 'apps'],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 1 << 28 },
  )
    .split('\n')
    .filter((file) => file.endsWith('.vue'))
  return new Set(
    templates.flatMap(
      (file) =>
        readFileSync(path.join(repoRoot, file), 'utf8').match(STATIC_HOOK) ??
        [],
    ),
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

it('keeps every published style hook declared in some template', () => {
  expect(
    undeclaredHooks(),
    'User stylesheets and themes select on these names. Restore each one, or delete it from published-style-hooks.json as a deliberate breaking change.',
  ).toEqual([])
})
