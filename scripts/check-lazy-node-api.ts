import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const STATIC_IMPORT = /(?:\bfrom|\bimport)\s*["']\.\/([^"']+\.js)["']/g
const NODE_API_HOST = 'comfyui.nodeApi'
const RUNTIME_MARKERS = [
  'comfyApiV4',
  'failure_registering_node_api_pack',
  'pack_refused'
] as const

function staticallyReached(
  chunks: ReadonlyMap<string, string>,
  start: string
): Set<string> {
  const reached = new Set<string>()
  const pending = [start]
  for (let chunk = pending.pop(); chunk; chunk = pending.pop()) {
    if (reached.has(chunk)) continue
    reached.add(chunk)
    for (const [, imported] of (chunks.get(chunk) ?? '').matchAll(
      STATIC_IMPORT
    ))
      pending.push(imported)
  }
  return reached
}

type LazyLoad =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'no_loader' }
  | {
      readonly ok: false
      readonly reason: 'eager'
      readonly chunks: readonly string[]
    }

/** Whether a chunk installs the node API loader, and loads none of the runtime it should load on a pack's first import. */
export function lazyNodeApi(chunks: ReadonlyMap<string, string>): LazyLoad {
  const hosts = [...chunks].filter(([, code]) => code.includes(NODE_API_HOST))
  if (hosts.length === 0) return { ok: false, reason: 'no_loader' }
  const eager = hosts.flatMap(([host]) =>
    [...staticallyReached(chunks, host)].filter((chunk) =>
      RUNTIME_MARKERS.some((marker) => chunks.get(chunk)?.includes(marker))
    )
  )
  return eager.length
    ? { ok: false, reason: 'eager', chunks: eager }
    : { ok: true }
}

function builtChunks(assets: string): Map<string, string> {
  return new Map(
    readdirSync(assets)
      .filter((file) => file.endsWith('.js'))
      .map((file) => [file, readFileSync(join(assets, file), 'utf8')])
  )
}

function failureText(result: Exclude<LazyLoad, { ok: true }>): string {
  return result.reason === 'no_loader'
    ? 'no chunk installs the node API loader'
    : `the node API runtime loads eagerly: ${result.chunks.join(', ')}`
}

if (import.meta.main) {
  const assets = join(process.argv[2] ?? 'dist', 'assets')
  const result = lazyNodeApi(builtChunks(assets))
  if (result.ok) {
    process.stdout.write(
      `The node API runtime loads only on a pack's first import: ${assets}\n`
    )
  } else {
    process.stderr.write(`In ${assets}, ${failureText(result)}\n`)
    process.exitCode = 1
  }
}
