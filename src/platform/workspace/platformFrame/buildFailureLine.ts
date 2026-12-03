import { t } from '@/i18n'

const PINNED_NODE = /pin node "([^"]*)" "([^"]*)": (.*)$/s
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

function shownRepository(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\.git$/, '')
}

function pinnedNodeLine(reason: string): string | undefined {
  const pinned = PINNED_NODE.exec(reason)
  if (!pinned) return undefined
  const [, pack, version, cause] = pinned
  const repository = RESOLVED_REPOSITORY.exec(cause)?.[1]
  const params = {
    pack,
    version,
    repository: repository ? shownRepository(repository) : pack
  }
  const key = cause.includes(MISSING_REPOSITORY)
    ? 'platformFrame.buildFailure.repositoryNotFound'
    : version && MISSING_VERSION.some((missing) => cause.includes(missing))
      ? 'platformFrame.buildFailure.versionNotFound'
      : 'platformFrame.buildFailure.packUnavailable'
  return t(key, params, { escapeParameter: false })
}

export function buildFailureLine(reason: string): string | undefined {
  if (reason === 'stopped') return t('platformFrame.buildFailure.stopped')
  const pinned = pinnedNodeLine(reason)
  if (pinned) return pinned
  const stage = STAGES.find(([said]) => reason.includes(said))
  return stage ? t(stage[1]) : undefined
}
