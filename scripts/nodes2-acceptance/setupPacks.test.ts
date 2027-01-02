import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it, onTestFinished } from 'vitest'

import {
  applyInitStub,
  extraPythonModules,
  importNameFor,
  requirementNames,
  missingModulesByPack,
  packagesMissingFrom,
  pipPackageFor,
  reportedInstalls,
  setUpPatched,
  stagedPatchError,
  stubFile,
} from './setupPacks'

const replaceInstall = {
  reason: 'installs into the Python environment',
  replace: { from: '\ninstallNodes()\n', to: '\npass\n' },
}

describe('applyInitStub', () => {
  it('replaces the original with the stub source', () => {
    expect(
      applyInitStub('import heavy\n', {
        reason: 'heavy imports',
        source: ['from .node import Node', 'NODE_CLASS_MAPPINGS = {}'],
      }),
    ).toBe('from .node import Node\nNODE_CLASS_MAPPINGS = {}\n')
  })

  it('applies the replacement to the original', () => {
    expect(
      applyInitStub(
        'def installNodes(): ...\ninstallNodes()\nrest\n',
        replaceInstall,
      ),
    ).toBe('def installNodes(): ...\npass\nrest\n')
  })

  it('leaves an already patched file unchanged, so setup can be re-run', () => {
    const patched = 'def installNodes(): ...\npass\nrest\n'

    expect(applyInitStub(patched, replaceInstall)).toBe(patched)
  })

  it('fails when the text to replace is gone, rather than running the pack unpatched', () => {
    expect(() => applyInitStub('something else\n', replaceInstall)).toThrow(
      'installNodes()',
    )
  })
})

describe('extraPythonModules', () => {
  it('lists each module the pinned packs need once', () => {
    const modules = extraPythonModules([
      { extraPythonModules: ['watchdog', 'cffi'] },
      { extraPythonModules: ['cffi', 'soundfile'] },
    ])

    expect(modules).toEqual(['watchdog', 'cffi', 'soundfile'])
  })
})

describe('stubFile', () => {
  it('rewrites __init__.py unless the stub names another file', () => {
    expect(stubFile(replaceInstall)).toBe('__init__.py')
    expect(stubFile({ ...replaceInstall, file: 'pysssss.py' })).toBe(
      'pysssss.py',
    )
  })
})

describe('missingModulesByPack', () => {
  it('reads each pack that failed for a missing module from the start-up log', () => {
    const log = [
      "Cannot import /b/custom_nodes/ComfyUI-WanVideoWrapper module for custom nodes: No module named 'accelerate'",
      "Cannot import /b/custom_nodes/ComfyUI_LayerStyle module for custom nodes: No module named 'blend_modes.blend'",
      'Import times for custom nodes:',
    ].join('\n')

    expect([...missingModulesByPack(log)]).toEqual([
      ['ComfyUI-WanVideoWrapper', 'accelerate'],
      ['ComfyUI_LayerStyle', 'blend_modes'],
    ])
  })
})

describe('pipPackageFor', () => {
  it.for([
    ['cv2', 'opencv-python-headless'],
    ['sklearn', 'scikit-learn'],
    ['rotary_embedding_torch', 'rotary-embedding-torch'],
    ['ultralytics', 'ultralytics'],
  ] as const)('installs %s from %s', ([module, pipPackage]) => {
    expect(pipPackageFor(module)).toBe(pipPackage)
  })
})

describe('requirementNames', () => {
  it('keeps the package names and drops versions, extras, markers, options and comments', () => {
    expect(
      requirementNames(
        [
          'aiohttp',
          'brotli>=1.2.0',
          '# a comment',
          'onnxruntime-gpu; platform_system == "Linux"',
          'rembg[gpu]',
          '-r other.txt',
          'git+https://github.com/x/y.git',
        ].join('\n'),
      ),
    ).toEqual(['aiohttp', 'brotli', 'onnxruntime-gpu', 'rembg'])
  })
})

describe('importNameFor', () => {
  it.for([
    ['beautifulsoup4', 'bs4'],
    ['scikit-learn', 'sklearn'],
    ['aiohttp-socks', 'aiohttp_socks'],
    ['natsort', 'natsort'],
  ] as const)('imports %s as %s', ([pipPackage, module]) => {
    expect(importNameFor(pipPackage)).toBe(module)
  })
})

describe('reportedInstalls', () => {
  it('lists the packages a pip install report would install', () => {
    const report = JSON.stringify({
      install: [
        { metadata: { name: 'librosa', version: '1.0.1' } },
        { metadata: { name: 'soxr', version: '1.2.0' } },
      ],
    })

    expect(reportedInstalls(report)).toEqual(['librosa', 'soxr'])
  })

  it('reads a report with nothing to install', () => {
    expect(reportedInstalls('{}')).toEqual([])
  })
})

describe('packagesMissingFrom', () => {
  const report = JSON.stringify({
    install: [
      { metadata: { name: 'comfy-kitchen', version: '0.2.42' } },
      { metadata: { name: 'comfyui-embedded-docs', version: '0.5.19' } },
    ],
  })

  it('skips packages the overlay already has at the required version', () => {
    expect(
      packagesMissingFrom(report, [
        'comfy_kitchen-0.2.42.dist-info',
        'comfy_kitchen',
        'comfyui_embedded_docs-0.5.18.dist-info',
      ]),
    ).toEqual(['comfyui-embedded-docs==0.5.19'])
  })
})

describe('setUpPatched', () => {
  const packs = [
    { directory: 'Patched_Pack', initStub: null },
    { directory: 'Plain-Pack', initStub: null },
  ]

  function pinnedPacks() {
    const root = mkdtempSync(join(tmpdir(), 'nodes2-acceptance-patched-'))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const backend = join(root, 'packs')
    for (const { directory } of packs) {
      const pack = join(backend, 'custom_nodes', directory)
      mkdirSync(pack, { recursive: true })
      writeFileSync(join(pack, 'nodes.py'), 'broken = True\n')
      for (const args of [
        ['init', '-q'],
        ['add', '.'],
        ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'pin'],
      ])
        execFileSync('git', ['-C', pack, ...args])
    }
    mkdirSync(join(backend, 'python-overlay'))
    writeFileSync(join(backend, 'packs.txt'), 'Patched_Pack Plain-Pack\n')
    const compatPack = join(root, 'ComfyCompatibilityNodes')
    mkdirSync(join(compatPack, 'compat', 'patched-pack'), { recursive: true })
    writeFileSync(
      join(compatPack, 'compat', 'patched-pack', 'upstream.patch'),
      [
        'diff --git a/nodes.py b/nodes.py',
        '--- a/nodes.py',
        '+++ b/nodes.py',
        '@@ -1 +1 @@',
        '-broken = True',
        '+broken = False',
        '',
      ].join('\n'),
    )
    return { backend, compatPack, patched: join(root, 'packs-patched') }
  }

  const nodesPy = (backend: string, directory: string) =>
    readFileSync(join(backend, 'custom_nodes', directory, 'nodes.py'), 'utf8')

  it('patches a copy of each pack with an upstream patch, matching its compat folder by name, and links the others unchanged', () => {
    const { backend, compatPack, patched } = pinnedPacks()

    expect(setUpPatched(packs, backend, patched, compatPack)).toEqual([
      'Patched_Pack',
    ])

    expect(nodesPy(patched, 'Patched_Pack')).toBe('broken = False\n')
    expect(nodesPy(backend, 'Patched_Pack')).toBe('broken = True\n')
    expect(realpathSync(join(patched, 'custom_nodes', 'Plain-Pack'))).toBe(
      realpathSync(join(backend, 'custom_nodes', 'Plain-Pack')),
    )
  })

  it('rebuilds the patched backend from the pinned packs when run again', () => {
    const { backend, compatPack, patched } = pinnedPacks()
    setUpPatched(packs, backend, patched, compatPack)

    expect(setUpPatched(packs, backend, patched, compatPack)).toEqual([
      'Patched_Pack',
    ])
    expect(nodesPy(patched, 'Patched_Pack')).toBe('broken = False\n')
  })

  it('applies staged patches after the upstream patch, and to packs without one', () => {
    const { backend, compatPack, patched } = pinnedPacks()
    const staged = join(compatPack, 'staged.patch')
    writeFileSync(
      staged,
      [
        'diff --git a/nodes.py b/nodes.py',
        '--- a/nodes.py',
        '+++ b/nodes.py',
        '@@ -1 +1 @@',
        '-broken = True',
        '+broken = None',
        '',
      ].join('\n'),
    )
    const later = join(compatPack, 'later.patch')
    writeFileSync(
      later,
      [
        'diff --git a/nodes.py b/nodes.py',
        '--- a/nodes.py',
        '+++ b/nodes.py',
        '@@ -1 +1 @@',
        '-broken = False',
        '+broken = 0',
        '',
      ].join('\n'),
    )

    expect(
      setUpPatched(packs, backend, patched, compatPack, {
        Patched_Pack: [later],
        'Plain-Pack': [staged],
      }),
    ).toEqual(['Patched_Pack', 'Plain-Pack'])

    expect(nodesPy(patched, 'Patched_Pack')).toBe('broken = 0\n')
    expect(nodesPy(patched, 'Plain-Pack')).toBe('broken = None\n')
    expect(nodesPy(backend, 'Plain-Pack')).toBe('broken = True\n')
  })
})

describe('stagedPatchError', () => {
  const packs = [{ directory: 'Patched_Pack' }, { directory: 'Plain-Pack' }]

  it('names a staged patch key that is no pinned pack, the nearest pinned pack, and every pinned pack', () => {
    expect(
      stagedPatchError(packs, {
        'Plain-Pack': ['a.patch'],
        plain_pack: ['b.patch'],
        Other: ['c.patch'],
      }),
    ).toBe(
      'A staged patch (--staged-patch, NODES2_ACCEPTANCE_STAGED_PATCHES) names no pinned pack: plain_pack (did you mean Plain-Pack?), Other. Pinned packs: Patched_Pack, Plain-Pack',
    )
  })

  function runSetup(args: string[]) {
    const root = mkdtempSync(join(tmpdir(), 'nodes2-acceptance-staged-'))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    mkdirSync(join(root, 'bin'))
    writeFileSync(join(root, 'bin', 'git'), '#!/bin/sh\nexit 1\n', {
      mode: 0o755,
    })
    const backend = join(root, 'backend')
    const run = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        fileURLToPath(new URL('./setupPacks.ts', import.meta.url)),
        ...args.map((arg) => arg.replace('<root>', root)),
      ],
      {
        encoding: 'utf8',
        timeout: 10_000,
        env: {
          ...process.env,
          PATH: `${join(root, 'bin')}:${process.env.PATH}`,
        },
      },
    )
    return { ...run, touched: existsSync(backend) }
  }

  const target = ['--backend', '<root>/backend', '--python', '/usr/bin/false']
  const patched = ['--patched', '<root>/patched', '--patches', '<root>/compat']

  it.for([
    { run: 'setup', flags: [] },
    { run: 'a check', flags: ['--check'] },
  ])(
    'stops $run on an unknown staged patch before it touches the backend',
    ({ flags }) => {
      const run = runSetup([
        ...flags,
        ...target,
        ...patched,
        '--staged-patch',
        'No-Such-Pack=fix.patch',
      ])

      expect(run.status).toBe(2)
      expect(run.stderr).toContain('names no pinned pack: No-Such-Pack.')
      expect(run.touched).toBe(false)
    },
  )

  it('rejects a staged patch without a patched backend to apply it to', () => {
    const run = runSetup([
      ...target,
      '--staged-patch',
      'rgthree-comfy=fix.patch',
    ])

    expect(run.status).toBe(2)
    expect(run.stderr).toContain('usage:')
    expect(run.touched).toBe(false)
  })

  it('only checks the staged patches when asked to, without a backend to set up', () => {
    const run = runSetup([
      '--check',
      ...patched,
      '--staged-patch',
      'rgthree-comfy=fix.patch',
    ])

    expect(run.status).toBe(0)
  })

  it('accepts staged patches for pinned packs', () => {
    expect(
      stagedPatchError(packs, { 'Plain-Pack': ['a.patch'] }),
    ).toBeUndefined()
  })
})
