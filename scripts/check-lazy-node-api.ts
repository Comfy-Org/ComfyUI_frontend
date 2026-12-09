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

/** The chunks the node API host loads eagerly that hold part of the runtime it should load on a pack's first import. */
export function eagerRuntimeChunks(
  chunks: ReadonlyMap<string, string>
): string[] {
  const hosts = [...chunks].filter(([, code]) => code.includes(NODE_API_HOST))
  if (hosts.length === 0) return ['no chunk installs the node API loader']
  return hosts.flatMap(([host]) =>
    [...staticallyReached(chunks, host)].filter((chunk) =>
      RUNTIME_MARKERS.some((marker) => chunks.get(chunk)?.includes(marker))
    )
  )
}

function builtChunks(assets: string): Map<string, string> {
  return new Map(
    readdirSync(assets)
      .filter((file) => file.endsWith('.js'))
      .map((file) => [file, readFileSync(join(assets, file), 'utf8')])
  )
}

if (import.meta.main) {
  const assets = join(process.argv[2] ?? 'dist', 'assets')
  const eager = eagerRuntimeChunks(builtChunks(assets))
  if (eager.length) {
    process.stderr.write(
      `The node API runtime loads eagerly from ${assets}: ${eager.join(', ')}\n`
    )
    process.exitCode = 1
  } else {
    process.stdout.write(
      `The node API runtime loads only on a pack's first import: ${assets}\n`
    )
  }
}
