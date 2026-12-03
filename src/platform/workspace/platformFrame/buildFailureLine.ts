import { t } from '@/i18n'
import { parseUrl } from '@/utils/urlSafety'

const QUOTED = String.raw`"((?:[^"\\]|\\.)*)"`
const PINNED_NODE = new RegExp(`pin node ${QUOTED} ${QUOTED}: `, 'g')
const RESOLVED_REPOSITORY = /resolve "(https?:\/\/[^"]+)"/

const MISSING_REPOSITORY = 'repository not found or not accessible'
const MISSING_VERSION = [
  'ref not found in remote advertisement',
  'commit not found in remote',
  'registry node version not found'
]

const STAGES: ReadonlyArray<readonly [string, string]> = [
  [
    "a custom node's GitHub repository is missing or private",
    'platformFrame.buildFailure.repositoryPrivate'
  ],
  [
    'a custom node is pinned to a commit its repository does not have',
    'platformFrame.buildFailure.commitMissing'
  ],
  [
    'the dependencies could not be installed',
    'platformFrame.buildFailure.dependencies'
  ],
  ['a source could not be downloaded', 'platformFrame.buildFailure.download'],
  ['ComfyUI did not start', 'platformFrame.buildFailure.comfyuiStart'],
  ["a custom node's test failed", 'platformFrame.buildFailure.nodeTest'],
  [
    'the package index was temporarily unavailable',
    'platformFrame.buildFailure.packageIndex'
  ],
  ['build exceeded its active deadline', 'platformFrame.buildFailure.tooLong']
]

function shownRepository(address: string): string | undefined {
  const url = parseUrl(address)
  if (!url) return undefined
  const { host, pathname } = url
  return `${host}${pathname}`.replace(/\/$/, '').replace(/\.git$/, '')
}

function stageLine(reason: string): string | undefined {
  const found = STAGES.map(
    ([said, key]) => [reason.lastIndexOf(said), key] as const
  ).filter(([at]) => at >= 0)
  if (found.length === 0) return undefined
  const [, key] = found.reduce((latest, next) =>
    next[0] > latest[0] ? next : latest
  )
  return t(key)
}

function unquoted(value: string): string {
  return value.replace(/\\(.)/g, '$1')
}

function pinnedNodeLine(reason: string): string | undefined {
  const pinned = [...reason.matchAll(PINNED_NODE)].at(-1)
  if (!pinned || pinned.index === undefined) return undefined
  const pack = unquoted(pinned[1])
  const version = unquoted(pinned[2])
  if (!pack) return undefined
  const cause = reason.slice(pinned.index + pinned[0].length)
  const address = RESOLVED_REPOSITORY.exec(cause)?.[1]
  const params = {
    pack,
    version,
    repository: (address && shownRepository(address)) || pack
  }
  if (cause.includes(MISSING_REPOSITORY))
    return t('platformFrame.buildFailure.repositoryNotFound', params, {
      escapeParameter: false
    })
  if (version && MISSING_VERSION.some((missing) => cause.includes(missing)))
    return t('platformFrame.buildFailure.versionNotFound', params, {
      escapeParameter: false
    })
  return (
    stageLine(reason) ??
    t('platformFrame.buildFailure.packUnavailable', params, {
      escapeParameter: false
    })
  )
}

export function buildFailureLine(reason: string): string | undefined {
  if (reason === 'stopped') return t('platformFrame.buildFailure.stopped')
  return pinnedNodeLine(reason) ?? stageLine(reason)
}
