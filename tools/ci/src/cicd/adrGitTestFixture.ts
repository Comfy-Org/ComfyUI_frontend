import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { it as baseIt } from 'vitest'

export const GIT_ENV = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
}

export function write(dir: string, rel: string, contents: string): void {
  const filePath = path.join(dir, rel)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, contents)
}

export const it = baseIt.extend<{
  repo: { dir: string; git: (...args: string[]) => string }
}>({
  repo: async ({}, use) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adr-check-'))
    try {
      const env = { ...process.env, ...GIT_ENV }
      const git = (...args: string[]) =>
        execFileSync('git', args, { cwd: dir, encoding: 'utf8', env })
      git('init', '--initial-branch=main')
      git('config', 'user.email', 'ci@example.com')
      git('config', 'user.name', 'CI')
      await use({ dir, git })
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  },
})
