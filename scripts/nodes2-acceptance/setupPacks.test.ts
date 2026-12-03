import { describe, expect, it } from 'vitest'

import {
  applyInitStub,
  extraPythonModules,
  importNameFor,
  requirementNames,
  missingModulesByPack,
  packagesMissingFrom,
  pipPackageFor,
  reportedInstalls,
  stubFile
} from './setupPacks'

const replaceInstall = {
  reason: 'installs into the Python environment',
  replace: { from: '\ninstallNodes()\n', to: '\npass\n' }
}

describe('applyInitStub', () => {
  it('replaces the original with the stub source', () => {
    expect(
      applyInitStub('import heavy\n', {
        reason: 'heavy imports',
        source: ['from .node import Node', 'NODE_CLASS_MAPPINGS = {}']
      })
    ).toBe('from .node import Node\nNODE_CLASS_MAPPINGS = {}\n')
  })

  it('applies the replacement to the original', () => {
    expect(
      applyInitStub(
        'def installNodes(): ...\ninstallNodes()\nrest\n',
        replaceInstall
      )
    ).toBe('def installNodes(): ...\npass\nrest\n')
  })

  it('leaves an already patched file unchanged, so setup can be re-run', () => {
    const patched = 'def installNodes(): ...\npass\nrest\n'

    expect(applyInitStub(patched, replaceInstall)).toBe(patched)
  })

  it('fails when the text to replace is gone, rather than running the pack unpatched', () => {
    expect(() => applyInitStub('something else\n', replaceInstall)).toThrow(
      'installNodes()'
    )
  })
})

describe('extraPythonModules', () => {
  it('lists each module the pinned packs need once', () => {
    const modules = extraPythonModules([
      { extraPythonModules: ['watchdog', 'cffi'] },
      { extraPythonModules: ['cffi', 'soundfile'] }
    ])

    expect(modules).toEqual(['watchdog', 'cffi', 'soundfile'])
  })
})

describe('stubFile', () => {
  it('rewrites __init__.py unless the stub names another file', () => {
    expect(stubFile(replaceInstall)).toBe('__init__.py')
    expect(stubFile({ ...replaceInstall, file: 'pysssss.py' })).toBe(
      'pysssss.py'
    )
  })
})

describe('missingModulesByPack', () => {
  it('reads each pack that failed for a missing module from the start-up log', () => {
    const log = [
      "Cannot import /b/custom_nodes/ComfyUI-WanVideoWrapper module for custom nodes: No module named 'accelerate'",
      "Cannot import /b/custom_nodes/ComfyUI_LayerStyle module for custom nodes: No module named 'blend_modes.blend'",
      'Import times for custom nodes:'
    ].join('\n')

    expect([...missingModulesByPack(log)]).toEqual([
      ['ComfyUI-WanVideoWrapper', 'accelerate'],
      ['ComfyUI_LayerStyle', 'blend_modes']
    ])
  })
})

describe('pipPackageFor', () => {
  it.for([
    ['cv2', 'opencv-python-headless'],
    ['sklearn', 'scikit-learn'],
    ['rotary_embedding_torch', 'rotary-embedding-torch'],
    ['ultralytics', 'ultralytics']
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
          'git+https://github.com/x/y.git'
        ].join('\n')
      )
    ).toEqual(['aiohttp', 'brotli', 'onnxruntime-gpu', 'rembg'])
  })
})

describe('importNameFor', () => {
  it.for([
    ['beautifulsoup4', 'bs4'],
    ['scikit-learn', 'sklearn'],
    ['aiohttp-socks', 'aiohttp_socks'],
    ['natsort', 'natsort']
  ] as const)('imports %s as %s', ([pipPackage, module]) => {
    expect(importNameFor(pipPackage)).toBe(module)
  })
})

describe('reportedInstalls', () => {
  it('lists the packages a pip install report would install', () => {
    const report = JSON.stringify({
      install: [
        { metadata: { name: 'librosa', version: '1.0.1' } },
        { metadata: { name: 'soxr', version: '1.2.0' } }
      ]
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
      { metadata: { name: 'comfyui-embedded-docs', version: '0.5.19' } }
    ]
  })

  it('skips packages the overlay already has at the required version', () => {
    expect(
      packagesMissingFrom(report, [
        'comfy_kitchen-0.2.42.dist-info',
        'comfy_kitchen',
        'comfyui_embedded_docs-0.5.18.dist-info'
      ])
    ).toEqual(['comfyui-embedded-docs==0.5.19'])
  })
})
