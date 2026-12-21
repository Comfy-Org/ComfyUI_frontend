#!/usr/bin/env tsx
import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import packData from '../../browser_tests/fixtures/data/nodes2AcceptancePacks.json' with { type: 'json' }

type PinnedPack = (typeof packData.packs)[number]

export type InitStub =
  | { reason: string; source: string[] }
  | { reason: string; file?: string; replace: { from: string; to: string } }

const PACK_DATA_FILE = fileURLToPath(
  new URL(
    '../../browser_tests/fixtures/data/nodes2AcceptancePacks.json',
    import.meta.url,
  ),
)
const MAX_RESOLVE_ROUNDS = 20

const CORE_PACKAGES_NOT_NEEDED =
  /^comfyui[-_](frontend[-_]package|workflow[-_]templates)/i

const USAGE = `usage: pnpm exec tsx scripts/nodes2-acceptance/setupPacks.ts --backend <dir> --python <ComfyUI python> [--comfyui <ComfyUI dir> [--resolve-deps]] [--patched <dir> --patches <ComfyCompatibilityNodes checkout> [--staged-patch <pack directory>=<patch>]...]
       pnpm exec tsx scripts/nodes2-acceptance/setupPacks.ts --check --patched <dir> --patches <ComfyCompatibilityNodes checkout> [--staged-patch <pack directory>=<patch>]...`

const PIP_NAMES: Record<string, string> = {
  cv2: 'opencv-python-headless',
  PIL: 'pillow',
  sklearn: 'scikit-learn',
  skimage: 'scikit-image',
  yaml: 'pyyaml',
  bs4: 'beautifulsoup4',
  dateutil: 'python-dateutil',
  google: 'google-generativeai',
  fitz: 'pymupdf',
  Crypto: 'pycryptodome',
  dotenv: 'python-dotenv',
  git: 'gitpython',
  magic: 'python-magic',
  docx: 'python-docx',
  jwt: 'pyjwt',
  OpenGL: 'pyopengl',
  serial: 'pyserial',
  pywt: 'PyWavelets',
  skia: 'skia-python',
  pyaudioop: 'audioop-lts',
  exiftool: 'PyExifTool',
}
export const stubFile = (stub: InitStub) =>
  'replace' in stub && stub.file ? stub.file : '__init__.py'

/** The stubbed file's content: the stub's source, or the original with the stub's replacement applied. */
export function applyInitStub(original: string, stub: InitStub): string {
  if ('source' in stub) return `${stub.source.join('\n')}\n`
  if (original.includes(stub.replace.from))
    return original.replace(stub.replace.from, stub.replace.to)
  if (original.includes(stub.replace.to)) return original
  throw new Error(
    `${stubFile(stub)} does not contain ${JSON.stringify(stub.replace.from)}`,
  )
}

export const extraPythonModules = (
  packs: readonly { extraPythonModules: readonly string[] }[],
) => [...new Set(packs.flatMap((pack) => pack.extraPythonModules))]
export const pipPackageFor = (module: string) =>
  PIP_NAMES[module] ?? module.replaceAll('_', '-')

const IMPORT_NAMES: Record<string, string> = Object.fromEntries(
  Object.entries(PIP_NAMES).map(([module, pipPackage]) => [
    pipPackage.toLowerCase(),
    module,
  ]),
)
export function requirementNames(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.split('#')[0].trim())
    .filter((line) => line && !line.startsWith('-') && !line.includes('://'))
    .map((line) => line.split(/[\s;<>=!~[]/)[0])
    .filter(Boolean)
}
export const importNameFor = (pipPackage: string) =>
  IMPORT_NAMES[pipPackage.toLowerCase()] ??
  pipPackage.toLowerCase().replaceAll('-', '_')
export function missingModulesByPack(log: string): Map<string, string> {
  const missing = new Map<string, string>()
  const pattern =
    /Cannot import (.+?) module for custom nodes: No module named '([^']+)'/g
  for (const [, path, module] of log.matchAll(pattern))
    missing.set(basename(path.trim()), module.split('.')[0])
  return missing
}

const git = (directory: string, ...args: string[]) =>
  execFileSync('git', ['-C', directory, ...args], { encoding: 'utf8' }).trim()

function headCommit(directory: string) {
  try {
    return execFileSync('git', ['-C', directory, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return ''
  }
}

function checkoutPinned(pack: PinnedPack, directory: string) {
  if (!existsSync(join(directory, '.git'))) {
    mkdirSync(directory, { recursive: true })
    git(directory, 'init', '-q')
    git(directory, 'remote', 'add', 'origin', pack.repo)
  }
  if (headCommit(directory) === pack.commit) return
  git(directory, 'fetch', '-q', '--depth', '1', 'origin', pack.commit)
  git(directory, 'checkout', '-q', '--force', 'FETCH_HEAD')
}

function writeInitStub(pack: Pick<PinnedPack, 'initStub'>, directory: string) {
  const stub: InitStub | null = pack.initStub
  if (!stub) return
  const file = join(directory, stubFile(stub))
  writeFileSync(file, applyInitStub(readFileSync(file, 'utf8'), stub))
}

function installedInEnvironment(python: string, name: string) {
  const result = spawnSync(
    python,
    [
      '-c',
      `import importlib.metadata as m; m.version(${JSON.stringify(name)})`,
    ],
    { stdio: 'ignore' },
  )
  return result.status === 0
}
export function reportedInstalls(report: string): string[] {
  return reportedPackages(report).map(({ name }) => name)
}

function reportedPackages(report: string): { name: string; version: string }[] {
  const parsed = JSON.parse(report) as {
    install?: { metadata: { name: string; version: string } }[]
  }
  return (parsed.install ?? []).map(({ metadata }) => ({
    name: metadata.name,
    version: metadata.version,
  }))
}

const distInfoName = (name: string, version: string) =>
  `${name.toLowerCase().replace(/[-.]+/g, '_')}-${version}.dist-info`

export function packagesMissingFrom(
  report: string,
  installed: readonly string[],
): string[] {
  const present = new Set(installed.map((entry) => entry.toLowerCase()))
  return reportedPackages(report)
    .filter(({ name, version }) => !present.has(distInfoName(name, version)))
    .map(({ name, version }) => `${name}==${version}`)
}

function plannedPackages(python: string, pipPackage: string): string[] {
  try {
    const report = execFileSync(
      python,
      [
        '-m',
        'pip',
        'install',
        '--dry-run',
        '--quiet',
        '--report',
        '-',
        pipPackage,
      ],
      {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    )
    const planned = reportedInstalls(report).filter(
      (name) => !installedInEnvironment(python, name),
    )
    return planned.length > 0 ? planned : [pipPackage]
  } catch {
    return [pipPackage]
  }
}

function pipInstall(python: string, overlay: string, packages: string[]) {
  mkdirSync(overlay, { recursive: true })
  const planned = [
    ...new Set(
      packages.flatMap((pipPackage) => plannedPackages(python, pipPackage)),
    ),
  ]
  execFileSync(
    python,
    [
      '-m',
      'pip',
      'install',
      '--quiet',
      '--no-deps',
      '--upgrade',
      '--target',
      overlay,
      ...planned,
    ],
    { stdio: 'inherit' },
  )
}
export const coreOverlayFor = (backend: string) =>
  join(backend, '..', 'comfyui-overlay')

function installCoreRequirements(
  python: string,
  comfyui: string,
  overlay: string,
) {
  const report = execFileSync(
    python,
    [
      '-m',
      'pip',
      'install',
      '--dry-run',
      '--quiet',
      '--report',
      '-',
      '-r',
      join(comfyui, 'requirements.txt'),
    ],
    {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  )
  mkdirSync(overlay, { recursive: true })
  const needed = packagesMissingFrom(report, readdirSync(overlay)).filter(
    (spec) => !CORE_PACKAGES_NOT_NEEDED.test(spec),
  )
  if (needed.length === 0) return
  console.log(`ComfyUI needs newer: ${needed.join(', ')}`)
  execFileSync(
    python,
    [
      '-m',
      'pip',
      'install',
      '--quiet',
      '--no-deps',
      '--upgrade',
      '--target',
      overlay,
      ...needed,
    ],
    { stdio: 'inherit' },
  )
}

function installPythonModules(python: string, overlay: string) {
  const modules = extraPythonModules(packData.packs)
  const installedList = join(overlay, 'installed.txt')
  const wanted = modules.join(' ')
  if (modules.length === 0) return
  if (
    existsSync(installedList) &&
    readFileSync(installedList, 'utf8') === wanted
  )
    return
  pipInstall(python, overlay, modules)
  writeFileSync(installedList, wanted)
}

function writePipGuard(backend: string) {
  const guard = join(backend, 'pip-dry-run.conf')
  writeFileSync(guard, '[install]\ndry-run = true\n')
  return guard
}

function loadPacksOnce(comfyui: string, python: string, backend: string) {
  const result = spawnSync(
    python,
    [
      'main.py',
      '--quick-test-for-ci',
      '--cpu',
      '--disable-all-custom-nodes',
      '--whitelist-custom-nodes',
      ...packData.packs.map((pack) => pack.directory),
      '--base-directory',
      backend,
    ],
    {
      cwd: comfyui,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: {
        ...process.env,
        PYTHONDONTWRITEBYTECODE: '1',
        PYTHONPATH: [
          join(backend, 'python-overlay'),
          coreOverlayFor(backend),
        ].join(':'),
        PIP_CONFIG_FILE: writePipGuard(backend),
      },
    },
  )
  return `${result.stdout}\n${result.stderr}`
}

function recordModule(directory: string, module: string) {
  const data = JSON.parse(readFileSync(PACK_DATA_FILE, 'utf8')) as {
    packs: { directory: string; extraPythonModules: string[] }[]
  }
  const pack = data.packs.find((entry) => entry.directory === directory)
  if (!pack || pack.extraPythonModules.includes(module)) return
  pack.extraPythonModules.push(module)
  writeFileSync(PACK_DATA_FILE, `${JSON.stringify(data, null, 2)}\n`)
}

function isImportable(python: string, overlay: string, module: string) {
  const result = spawnSync(python, ['-c', `import ${module}`], {
    env: { ...process.env, PYTHONPATH: overlay },
    stdio: 'ignore',
  })
  return result.status === 0
}

function installMissingRequirements(
  python: string,
  backend: string,
  pack: string,
  tried: Set<string>,
) {
  const overlay = join(backend, 'python-overlay')
  const file = join(backend, 'custom_nodes', pack, 'requirements.txt')
  if (!existsSync(file)) return
  const missing = requirementNames(readFileSync(file, 'utf8')).filter(
    (pipPackage) =>
      !tried.has(pipPackage) &&
      !isImportable(python, overlay, importNameFor(pipPackage)),
  )
  for (const pipPackage of missing) {
    tried.add(pipPackage)
    console.log(`${pack} requirements: installing ${pipPackage}`)
    try {
      pipInstall(python, overlay, [pipPackage])
      recordModule(pack, pipPackage)
    } catch {
      console.log(`could not install ${pipPackage}`)
    }
  }
}

function resolveDependencies(comfyui: string, python: string, backend: string) {
  const overlay = join(backend, 'python-overlay')
  const tried = new Set<string>()
  for (let round = 1; round <= MAX_RESOLVE_ROUNDS; round++) {
    const missing = missingModulesByPack(
      loadPacksOnce(comfyui, python, backend),
    )
    const toInstall = [...missing].filter(
      ([, module]) => !tried.has(pipPackageFor(module)),
    )
    if (toInstall.length === 0) {
      for (const [pack, module] of missing)
        console.log(`unresolved ${pack}: no module named ${module}`)
      return
    }
    for (const [pack, module] of toInstall) {
      const pipPackage = pipPackageFor(module)
      tried.add(pipPackage)
      if (existsSync(join(backend, 'custom_nodes', pack, module))) {
        installMissingRequirements(python, backend, pack, tried)
        continue
      }
      console.log(`round ${round}: ${pack} needs ${module} -> ${pipPackage}`)
      try {
        pipInstall(python, overlay, [pipPackage])
        recordModule(pack, pipPackage)
      } catch {
        console.log(`could not install ${pipPackage}`)
      }
    }
  }
}

const packKey = (directory: string) =>
  directory.toLowerCase().replaceAll('_', '-')

/** The error for staged patches keyed by a directory that is no pinned pack. */
export function stagedPatchError(
  packs: readonly Pick<PinnedPack, 'directory'>[],
  stagedPatches: Readonly<Record<string, readonly string[]>>,
): string | undefined {
  const known = packs.map((pack) => pack.directory)
  const unknown = Object.keys(stagedPatches).filter(
    (directory) => !known.includes(directory),
  )
  if (!unknown.length) return undefined
  const named = unknown.map((directory) => {
    const near = known.find((pack) => packKey(pack) === packKey(directory))
    return near ? `${directory} (did you mean ${near}?)` : directory
  })
  return `A staged patch (--staged-patch, NODES2_ACCEPTANCE_STAGED_PATCHES) names no pinned pack: ${named.join(', ')}. Pinned packs: ${known.join(', ')}`
}

/** A backend beside `backend` whose packs have their ComfyCompatibilityNodes upstream.patch and then any staged patches applied, each in its own worktree; packs without a patch are linked unchanged. */
export function setUpPatched(
  packs: readonly Pick<PinnedPack, 'directory' | 'initStub'>[],
  backend: string,
  patched: string,
  compatPack: string,
  stagedPatches: Readonly<Record<string, readonly string[]>> = {},
): string[] {
  const compatFolders = new Map(
    readdirSync(join(compatPack, 'compat')).map((folder) => [
      packKey(folder),
      folder,
    ]),
  )
  rmSync(patched, { recursive: true, force: true })
  mkdirSync(join(patched, 'custom_nodes'), { recursive: true })
  const patchedPacks: string[] = []
  for (const pack of packs) {
    const source = join(backend, 'custom_nodes', pack.directory)
    const target = join(patched, 'custom_nodes', pack.directory)
    const compatFolder = compatFolders.get(packKey(pack.directory))
    const upstream =
      compatFolder && join(compatPack, 'compat', compatFolder, 'upstream.patch')
    const patches = [
      ...(upstream && existsSync(upstream) ? [upstream] : []),
      ...(stagedPatches[pack.directory] ?? []),
    ]
    if (!patches.length) {
      symlinkSync(source, target)
      continue
    }
    git(source, 'worktree', 'prune')
    git(source, 'worktree', 'add', '-q', '--force', '--detach', target, 'HEAD')
    for (const patch of patches) git(target, 'apply', patch)
    writeInitStub(pack, target)
    patchedPacks.push(pack.directory)
  }
  symlinkSync(join(backend, 'python-overlay'), join(patched, 'python-overlay'))
  copyFileSync(join(backend, 'packs.txt'), join(patched, 'packs.txt'))
  return patchedPacks
}

function setUp(backend: string, python: string) {
  const customNodes = join(backend, 'custom_nodes')
  for (const pack of packData.packs) {
    const directory = join(customNodes, pack.directory)
    try {
      checkoutPinned(pack, directory)
      writeInitStub(pack, directory)
    } catch (error) {
      console.log(`FAIL ${pack.directory}: ${String(error).split('\n')[0]}`)
    }
    const pinned = headCommit(directory) === pack.commit
    console.log(
      `${pinned ? 'ok  ' : 'FAIL'} ${pack.directory}@${pack.commit.slice(0, 10)}`,
    )
    if (!pinned) process.exitCode = 1
  }
  installPythonModules(python, join(backend, 'python-overlay'))
  writePipGuard(backend)
  writeFileSync(
    join(backend, 'packs.txt'),
    `${packData.packs.map((pack) => pack.directory).join(' ')}\n`,
  )
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: {
      backend: { type: 'string' },
      python: { type: 'string' },
      comfyui: { type: 'string' },
      'resolve-deps': { type: 'boolean' },
      patched: { type: 'string' },
      patches: { type: 'string' },
      'staged-patch': { type: 'string', multiple: true },
      check: { type: 'boolean' },
    },
  })
  const stagedEntries = values['staged-patch'] ?? []
  if (
    Boolean(values.patched) !== Boolean(values.patches) ||
    (stagedEntries.length > 0 && !values.patched)
  ) {
    console.error(USAGE)
    process.exit(2)
  }
  const stagedPatches: Record<string, string[]> = {}
  for (const entry of stagedEntries) {
    const [directory, patch] = entry.split('=')
    if (!directory || !patch) {
      console.error(USAGE)
      process.exit(2)
    }
    ;(stagedPatches[directory] ??= []).push(resolve(patch))
  }
  const stagedError = stagedPatchError(packData.packs, stagedPatches)
  if (stagedError) {
    console.error(stagedError)
    process.exit(2)
  }
  if (values.check) process.exit(0)
  if (!values.backend || !values.python) {
    console.error(USAGE)
    process.exit(2)
  }
  const backend = resolve(values.backend)
  setUp(backend, values.python)
  if (values.comfyui)
    installCoreRequirements(
      values.python,
      resolve(values.comfyui),
      coreOverlayFor(backend),
    )
  if (values['resolve-deps']) {
    if (!values.comfyui) {
      console.error(USAGE)
      process.exit(2)
    }
    resolveDependencies(resolve(values.comfyui), values.python, backend)
  }
  if (values.patched && values.patches) {
    const patchedPacks = setUpPatched(
      packData.packs,
      backend,
      resolve(values.patched),
      resolve(values.patches),
      stagedPatches,
    )
    console.log(`patched ${patchedPacks.join(', ') || 'no packs'}`)
  }
}
