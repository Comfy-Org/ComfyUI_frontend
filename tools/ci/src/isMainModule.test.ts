import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { isMainModule } from './isMainModule'

describe('isMainModule', () => {
  const originalArgv = process.argv
  let directory: string

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'is-main-module-'))
    writeFileSync(join(directory, 'entry.ts'), '')
    writeFileSync(join(directory, 'other.ts'), '')
  })

  afterEach(() => {
    process.argv = originalArgv
    rmSync(directory, { recursive: true, force: true })
  })

  it.for([
    ['entry.ts', true],
    ['other.ts', false],
    ['missing.ts', false]
  ] as const)(
    'returns %s as the entry point only if it matches',
    ([file, matches]) => {
      const entry = join(directory, file)
      process.argv = [process.execPath, entry]

      expect(
        isMainModule(pathToFileURL(join(directory, 'entry.ts')).href)
      ).toBe(matches)
    }
  )

  it.skipIf(process.platform === 'win32')(
    'recognizes a symlink to the entry point',
    () => {
      const entry = join(directory, 'entry.ts')
      const launcher = join(directory, 'launcher.ts')
      symlinkSync(entry, launcher)
      process.argv = [process.execPath, launcher]

      expect(isMainModule(pathToFileURL(entry).href)).toBe(true)
    }
  )
})
