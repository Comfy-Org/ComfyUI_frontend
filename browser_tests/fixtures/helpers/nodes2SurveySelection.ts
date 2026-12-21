import fs from 'node:fs'
import path from 'node:path'

import cloudUsage from '@e2e/fixtures/data/nodes2CloudNodeUsage.json' with { type: 'json' }
import { STAND_IN_TYPE } from '@e2e/reporters/nodes2Acceptance/layoutBaseline'

type SelectionReason =
  | 'known broken on Nodes 2.0'
  | 'frontend-only'
  | 'named in pack scripts'
  | 'most used on Cloud'
  | 'sample'

export interface SelectedType {
  type: string
  reasons: SelectionReason[]
  cloudUsers: number
}

export interface SelectionInput {
  types: readonly string[]
  frontendOnly: readonly string[]
  scriptStrings: ReadonlySet<string>
  cloudUsers: ReadonlyMap<string, number>
  hasScripts: boolean
  knownBroken?: ReadonlySet<string>
}

const MOST_USED_PER_PACK = 10
const SAMPLE_PER_PACK = 5
const MAX_PER_PACK = 60
const SCRIPT_EXTENSIONS = ['.js', '.mjs']
const SKIPPED_FOLDERS = new Set(['node_modules', '.git', 'docs', 'tests'])

/** The pack's node types the baseline records as broken; a stand-in's entry names the node it stands in for. */
export const knownBrokenTypes = (
  entries: readonly { pack: string; type: string; status: string }[],
  pack: string,
) =>
  new Set(
    entries
      .filter((entry) => entry.pack === pack && entry.status === 'broken')
      .map((entry) => entry.type.replace(STAND_IN_TYPE, '')),
  )

export function selectSurveyTypes(input: SelectionInput): SelectedType[] {
  const chosen = new Map<string, SelectedType>()
  const add = (type: string, reason: SelectionReason) => {
    const entry = chosen.get(type) ?? {
      type,
      reasons: [],
      cloudUsers: input.cloudUsers.get(type) ?? 0,
    }
    if (!entry.reasons.includes(reason)) entry.reasons.push(reason)
    chosen.set(type, entry)
  }
  const byUsage = [...input.types].sort(
    (a, b) =>
      (input.cloudUsers.get(b) ?? 0) - (input.cloudUsers.get(a) ?? 0) ||
      a.localeCompare(b),
  )
  for (const type of input.types)
    if (input.knownBroken?.has(type)) add(type, 'known broken on Nodes 2.0')
  for (const type of input.frontendOnly)
    if (input.types.includes(type)) add(type, 'frontend-only')
  for (const type of byUsage)
    if (input.scriptStrings.has(type)) add(type, 'named in pack scripts')
  for (const type of byUsage.slice(0, MOST_USED_PER_PACK))
    if ((input.cloudUsers.get(type) ?? 0) > 0) add(type, 'most used on Cloud')
  const wantsSample = input.hasScripts
    ? chosen.size === 0 ||
      [...chosen.values()].every((entry) =>
        entry.reasons.every(
          (reason) =>
            reason === 'most used on Cloud' ||
            reason === 'known broken on Nodes 2.0',
        ),
      )
    : chosen.size === 0
  if (wantsSample)
    for (const type of [...input.types].sort().slice(0, SAMPLE_PER_PACK))
      add(type, 'sample')
  return [...chosen.values()].slice(0, MAX_PER_PACK)
}
export function stringLiterals(source: string): string[] {
  return [...source.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)].map(
    ([, , text]) => text,
  )
}

function scriptFiles(folder: string): string[] {
  if (!fs.existsSync(folder)) return []
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(folder, entry.name)
    if (entry.isDirectory())
      return SKIPPED_FOLDERS.has(entry.name) ? [] : scriptFiles(full)
    return SCRIPT_EXTENSIONS.includes(path.extname(entry.name)) &&
      !entry.name.endsWith('.min.js')
      ? [full]
      : []
  })
}
export function packScriptStrings(directory: string): {
  strings: Set<string>
  hasScripts: boolean
} {
  const backend = process.env.TEST_COMFYUI_DIR
  const files = backend
    ? scriptFiles(path.join(backend, 'custom_nodes', directory))
    : []
  const strings = new Set(
    files.flatMap((file) => stringLiterals(fs.readFileSync(file, 'utf8'))),
  )
  return { strings, hasScripts: files.length > 0 }
}
export const cloudUsersByType = new Map(
  cloudUsage.nodeTypes.map((entry) => [entry.classType, entry.users]),
)
