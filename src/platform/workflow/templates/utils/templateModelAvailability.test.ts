import type { ModelFile } from '@comfyorg/graph-model/workflowSchema'
import { describe, expect, it } from 'vitest'

import { resolveTemplateModelAvailability } from './templateModelAvailability'

function model(name: string, directory: string): ModelFile {
  return {
    name,
    directory,
    url: `https://example.com/${name.replaceAll('\\', '/')}`,
  }
}

describe('resolveTemplateModelAvailability', () => {
  it('matches an installed model by normalized filename and exact directory', () => {
    const required = model('nested\\model.safetensors', 'checkpoints')

    expect(
      resolveTemplateModelAvailability(
        [required],
        {
          isComplete: false,
          models: [
            { directory: 'checkpoints', name: 'nested/model.safetensors' },
            { directory: 'loras', name: 'nested/model.safetensors' },
          ],
        },
        'Never',
      ),
    ).toEqual([{ model: required, status: 'installed' }])
  })

  it('classifies an absent model as missing only in a complete inventory', () => {
    const required = model('model.safetensors', 'checkpoints')

    expect(
      resolveTemplateModelAvailability(
        [required],
        {
          isComplete: true,
          models: [{ directory: 'loras', name: required.name }],
        },
        'Never',
      ),
    ).toEqual([{ model: required, status: 'missing' }])
  })

  it('keeps absence unknown while the inventory is incomplete', () => {
    const installed = model('installed.safetensors', 'checkpoints')
    const unresolved = model('unresolved.safetensors', 'checkpoints')

    expect(
      resolveTemplateModelAvailability(
        [installed, unresolved],
        {
          isComplete: false,
          models: [{ directory: installed.directory, name: installed.name }],
        },
        'Never',
      ),
    ).toEqual([
      { model: installed, status: 'installed' },
      { model: unresolved, status: 'unknown' },
    ])
  })

  it.for([
    {
      mode: 'Exact name',
      installed: ['FLUX/flux1-dev.safetensors'],
      expected: {
        status: 'replaced',
        replacement: 'FLUX/flux1-dev.safetensors',
      },
    },
    {
      mode: 'Never',
      installed: ['FLUX/flux1-dev.safetensors'],
      expected: { status: 'missing' },
    },
    {
      mode: 'Exact name',
      installed: ['flux1-dev-bf16.safetensors'],
      expected: { status: 'missing' },
    },
    {
      mode: 'Alternative quantization',
      installed: ['flux1-dev-bf16.safetensors'],
      expected: {
        status: 'replaced',
        replacement: 'flux1-dev-bf16.safetensors',
      },
    },
    {
      mode: 'Exact name',
      installed: ['a/flux1-dev.safetensors', 'b/flux1-dev.safetensors'],
      expected: { status: 'missing' },
    },
  ] as const)(
    'resolves $installed under $mode as $expected.status',
    ({ mode, installed, expected }) => {
      const required = model('flux1-dev.safetensors', 'diffusion_models')

      expect(
        resolveTemplateModelAvailability(
          [required],
          {
            isComplete: true,
            models: [
              ...installed.map((name) => ({
                directory: 'diffusion_models',
                name,
              })),
              { directory: 'loras', name: 'other/flux1-dev.safetensors' },
            ],
          },
          mode,
        ),
      ).toEqual([{ model: required, ...expected }])
    },
  )

  it('prefers the installed model over a replacement', () => {
    const required = model('flux1-dev.safetensors', 'diffusion_models')

    expect(
      resolveTemplateModelAvailability(
        [required],
        {
          isComplete: true,
          models: [
            { directory: 'diffusion_models', name: required.name },
            {
              directory: 'diffusion_models',
              name: 'FLUX/flux1-dev.safetensors',
            },
          ],
        },
        'Exact name',
      ),
    ).toEqual([{ model: required, status: 'installed' }])
  })
})
