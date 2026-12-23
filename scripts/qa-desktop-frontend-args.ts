import { homedir } from 'node:os'
import { join } from 'node:path'

const FRONTEND_FLAGS = new Set(['--front-end-root', '--front-end-version'])

export function splitLaunchArgs(args: string): string[] {
  return (args.match(/"[^"]*"|\S+/g) ?? []).map((token) =>
    token.replace(/^"(.*)"$/, '$1'),
  )
}

function joinLaunchArgs(tokens: string[]): string {
  return tokens.map((t) => (/[\s"]/.test(t) ? `"${t}"` : t)).join(' ')
}

function withoutFlags(args: string, flags: ReadonlySet<string>): string {
  const tokens = splitLaunchArgs(args)
  const kept = tokens.filter((token, i) => {
    const flag = token.split('=')[0]
    if (flags.has(flag)) return false
    return !(flags.has(tokens[i - 1]) && !token.startsWith('--'))
  })
  return joinLaunchArgs(kept)
}

export function withoutFrontendOverride(args: string): string {
  return withoutFlags(args, FRONTEND_FLAGS)
}

export function withLaunchArg(
  args: string,
  flag: string,
  value: string,
): string {
  return joinLaunchArgs([
    ...splitLaunchArgs(withoutFlags(args, new Set([flag]))),
    flag,
    value,
  ])
}

export function withFrontendRoot(args: string, root: string): string {
  return withLaunchArg(withoutFrontendOverride(args), '--front-end-root', root)
}

export interface QaEnv {
  name: string
  issuer: string
  apiBase: string
  buildEnv: Record<string, string>
}

export const QA_ENVS: Partial<Record<string, QaEnv>> = {
  staging: {
    name: 'staging',
    issuer: 'https://stagingcloud.comfy.org',
    apiBase: 'https://stagingapi.comfy.org',
    buildEnv: { VITE_STAGING_CLOUD_BASE_URL: 'https://stagingcloud.comfy.org' },
  },
  testcloud: {
    name: 'testcloud',
    issuer: 'https://testcloud.comfy.org',
    apiBase: 'https://testapi.comfy.org',
    buildEnv: { VITE_STAGING_API_BASE_URL: 'https://testapi.comfy.org' },
  },
}

export function pickEnv(name: string): QaEnv {
  const env = Object.hasOwn(QA_ENVS, name) ? QA_ENVS[name] : undefined
  if (env) return env
  throw new Error(
    `Unknown --env "${name}". Use one of: ${Object.keys(QA_ENVS).join(', ')}.`,
  )
}

export function installationsPath(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  dev: boolean,
): string {
  const home = homedir()
  if (platform === 'linux') {
    const base = env.XDG_DATA_HOME || join(home, '.local', 'share')
    return join(base, 'comfyui-desktop-2', 'installations.json')
  }
  const appDir = dev ? 'comfyui-desktop-2' : 'Comfy Desktop'
  const base =
    platform === 'win32'
      ? env.APPDATA || join(home, 'AppData', 'Roaming')
      : join(home, 'Library', 'Application Support')
  return join(base, appDir, 'installations.json')
}

export interface Installation {
  id: string
  name: string
  sourceId?: string
  launchArgs?: string
}

export function pickInstall(
  installs: Installation[],
  wanted?: string,
): Installation {
  const local = installs.filter(
    (i) => i.sourceId !== 'cloud' && i.sourceId !== 'remote',
  )
  const match = wanted
    ? local.filter((i) => i.id === wanted || i.name === wanted)
    : local
  if (match.length === 1) return match[0]
  const names = local.map((i) => `  ${i.id}  ${i.name}`).join('\n')
  const problem = match.length === 0 ? 'No matching' : 'More than one'
  throw new Error(
    `${problem} local install; pass --install <id|name>:\n${names}`,
  )
}

interface BuildRun {
  databaseId: number
  status: string
  hasArtifact: boolean
}

export function pickBuildRun(
  runs: BuildRun[],
  sha: string,
  rerunHint: (runId: number) => string,
): number {
  const ready = runs.find((r) => r.hasArtifact)
  if (ready) return ready.databaseId
  const short = sha.slice(0, 7)
  const running = runs.find((r) => r.status !== 'completed')
  if (running) {
    throw new Error(
      `The CI build for ${short} is still running (run ${running.databaseId}). Try again when it finishes.`,
    )
  }
  const last = runs.at(0)
  if (!last) throw new Error(`No CI build found for ${short}.`)
  throw new Error(
    `The CI build for ${short} has expired (kept for one day). Rebuild it with: ${rerunHint(last.databaseId)}`,
  )
}
