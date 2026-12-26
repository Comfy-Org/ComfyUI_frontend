import { readdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, relative } from 'node:path'
import { performance } from 'node:perf_hooks'

import type * as Esbuild from 'esbuild'

const require = createRequire(import.meta.url)
const esbuild: typeof Esbuild = require(process.env.ESBUILD_MODULE ?? 'esbuild')
const { build } = esbuild

const corpus =
  process.argv[2] ??
  '/home/amp/lane-worktrees/be5708-versioned-cloud/services/ingest/static/extensions'

async function filesBelow(root: string, directory = root): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = await Promise.all(
    entries.map(async (entry) => {
      const path = join(directory, entry.name)
      return entry.isDirectory() ? filesBelow(root, path) : [path]
    }),
  )
  return files.flat()
}

const packs = (await readdir(corpus, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()

const results = []
for (const pack of packs) {
  const root = join(corpus, pack)
  const entries = (await filesBelow(root))
    .filter((file) => file.endsWith('.js'))
    .sort()
  const source = entries
    .map((file) => `import ${JSON.stringify(`./${relative(root, file)}`)}`)
    .join('\n')
  const inputBytes = (
    await Promise.all(entries.map((file) => readFile(file)))
  ).reduce((total, body) => total + body.byteLength, 0)
  const started = performance.now()
  try {
    const output = await build({
      stdin: { contents: source, resolveDir: root, sourcefile: `${pack}.mjs` },
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      write: false,
      logLevel: 'silent',
      external: [
        '/api/*',
        '/extensions/*',
        '/scripts/*',
        '/assets/*',
        'three',
        'three/*',
      ],
      plugins: [
        {
          name: 'preserve-comfy-core-imports',
          setup(build) {
            build.onResolve({ filter: /^\.\.\/.*\/scripts\// }, ({ path }) => ({
              path,
              external: true,
            }))
          },
        },
      ],
    })
    results.push({
      pack,
      entries: entries.length,
      inputBytes,
      outputBytes: output.outputFiles.reduce(
        (total, file) => total + file.contents.byteLength,
        0,
      ),
      milliseconds: Number((performance.now() - started).toFixed(2)),
      status: 'built',
    })
  } catch (error) {
    const messages =
      error && typeof error === 'object' && 'errors' in error
        ? (error.errors as Array<{ text?: string }>).map(({ text }) => text)
        : [error instanceof Error ? error.message : String(error)]
    results.push({
      pack,
      entries: entries.length,
      inputBytes,
      milliseconds: Number((performance.now() - started).toFixed(2)),
      status: 'failed',
      errors: messages.slice(0, 5),
    })
  }
}

const built = results.filter(({ status }) => status === 'built')
const summary = {
  corpus,
  packs: results.length,
  built: built.length,
  failed: results.length - built.length,
  entryRequestsBefore: results.reduce((total, row) => total + row.entries, 0),
  bundleRequestsAfter: built.length,
  inputBytes: results.reduce((total, row) => total + row.inputBytes, 0),
  outputBytes: built.reduce((total, row) => total + (row.outputBytes ?? 0), 0),
}
process.stdout.write(JSON.stringify({ summary, results }, null, 2) + '\n')
