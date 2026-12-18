import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build, createServer } from 'vite'
import type { InlineConfig } from 'vite'
import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'

import { publishedNodeApiPlugin } from './publishedNodeApiPlugin'

const REPOSITORY_ROOT = fileURLToPath(new URL('../..', import.meta.url))

function temporaryDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'published-node-api-'))
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

function emptyProjectRoot() {
  const root = temporaryDirectory()
  writeFileSync(join(root, 'index.html'), '<!doctype html><html></html>')
  return root
}

async function builtFiles(config: InlineConfig) {
  const result = await build({
    ...config,
    configFile: false,
    logLevel: 'silent',
    build: { write: false }
  })
  assert(
    !Array.isArray(result) && 'output' in result,
    'one build with its output in memory'
  )
  return result.output
}

function assetSource(
  files: Awaited<ReturnType<typeof builtFiles>>,
  fileName: string
) {
  const file = files.find((one) => one.fileName === fileName)
  return file?.type === 'asset' ? String(file.source) : undefined
}

async function builtModule(name = 'v4') {
  return assetSource(
    await builtFiles({
      root: emptyProjectRoot(),
      plugins: [publishedNodeApiPlugin()]
    }),
    `comfy/api/${name}.js`
  )
}

async function developmentServer() {
  const server = await createServer({
    configFile: false,
    root: REPOSITORY_ROOT,
    logLevel: 'silent',
    plugins: [publishedNodeApiPlugin()],
    server: { middlewareMode: true, ws: false }
  })
  onTestFinished(() => server.close())
  return server
}

async function servedModule(name = 'v4') {
  const server = await developmentServer()
  return (await server.transformRequest(`/comfy/api/${name}.js`))?.code
}

function importSource(code: string | undefined) {
  const file = join(temporaryDirectory(), 'v4.js')
  writeFileSync(file, code ?? '')
  return import(pathToFileURL(file).href)
}

const NODE_API_LOADER = Symbol.for('comfyui.nodeApi')

function installLoader(load: (name: string) => Promise<object>) {
  Object.defineProperty(globalThis, NODE_API_LOADER, {
    value: load,
    configurable: true
  })
  onTestFinished(() => {
    Reflect.deleteProperty(globalThis, NODE_API_LOADER)
  })
}

describe.for([
  { name: 'built', publishedModule: builtModule },
  { name: 'served in development', publishedModule: servedModule }
])('the $name pack modules', ({ publishedModule }) => {
  it('exports what the host loads for v4, not a copy of it', async () => {
    const installed = Object.freeze({})
    const load = vi.fn(async () => installed)
    installLoader(load)

    const { comfy } = await importSource(await publishedModule())

    expect(comfy).toBe(installed)
    expect(load).toHaveBeenCalledExactlyOnceWith('v4')
  })

  it('exports the deprecated helper only from its own file', async () => {
    const installed = Object.freeze({})
    const load = vi.fn(async () => installed)
    installLoader(load)

    const migration = await importSource(await publishedModule('v4_migration'))

    expect(Object.keys(migration)).toEqual(['v4_migration'])
    expect(migration.v4_migration).toBe(installed)
    expect(load).toHaveBeenCalledExactlyOnceWith('v4_migration')
    expect(Object.keys(await importSource(await publishedModule()))).toEqual([
      'comfy'
    ])
  })

  it('fails to evaluate on a page whose host installed no loader', async () => {
    await expect(importSource(await publishedModule())).rejects.toThrow(
      TypeError
    )
  })
})

it('serves no module for a version name it does not list', async () => {
  const server = await developmentServer()

  const resolved = await server.pluginContainer.resolveId('/comfy/api/v5.js')

  expect(resolved?.id ?? '').not.toContain('comfy-node-api')
})

describe.for([
  { base: '', mapped: './comfy/api/' },
  { base: '/ComfyUI/', mapped: '/ComfyUI/comfy/api/' }
])('the index.html built with base "$base"', ({ base, mapped }) => {
  it('maps /comfy/api/ to the modules the build emits beside it', async () => {
    const files = await builtFiles({
      root: REPOSITORY_ROOT,
      base,
      publicDir: false,
      plugins: [
        publishedNodeApiPlugin(),
        {
          name: 'empty-app-entry',
          enforce: 'pre',
          resolveId: (id) =>
            id.endsWith('src/bootstrap.ts') ? '\0empty-app-entry' : null,
          load: (id) => (id === '\0empty-app-entry' ? '' : null)
        }
      ]
    })
    const importMap = assetSource(files, 'index.html')?.match(
      /<script type="importmap">\s*([\s\S]*?)\s*<\/script>/
    )?.[1]
    const document = new URL(`https://example.test${base || '/ComfyUI/'}`)

    expect(JSON.parse(importMap ?? '{}')).toEqual({
      imports: { '/comfy/api/': mapped }
    })
    expect(new URL('v4.js', new URL(mapped, document)).href).toBe(
      new URL('comfy/api/v4.js', document).href
    )
    expect(assetSource(files, 'comfy/api/v4.js')).toContain(
      "Symbol.for('comfyui.nodeApi')"
    )
  })
})
