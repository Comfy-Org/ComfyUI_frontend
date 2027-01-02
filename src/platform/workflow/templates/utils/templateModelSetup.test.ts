import type { ModelFile } from '@comfyorg/graph-model/workflowSchema'
import { describe, expect, it, vi } from 'vitest'

import type { ResolvedTemplateModelAvailability } from '@/platform/workflow/templates/utils/templateModelAvailability'
import type { TemplateModelMetadataBatchResult } from '@/platform/workflow/templates/utils/templateModelMetadata'
import type { TemplateModelRequirementDetail } from '@/platform/workflow/templates/utils/templateModelRequirements'
import type { ModelWithUrl } from '@/platform/workflowErrors/missingModel/missingModelDownload'

import {
  deriveTemplateModelSetup,
  isModelDownloadCandidate,
  isModelRowComplete,
  remainingModelDownloadTotal,
} from './templateModelSetup'

function model(
  name: string,
  directory = 'checkpoints',
  url = `https://example.com/${directory}/${name}`,
): ModelFile {
  return { name, directory, url }
}

function requirement(
  model: ModelFile,
  usedBy: readonly string[] = [],
): TemplateModelRequirementDetail {
  return { model, usedBy }
}

function resolvedMetadata(
  model: ModelFile,
  fileSize: number | null,
  gatedRepoUrl: string | null = null,
) {
  return {
    model,
    fileSize,
    gatedRepoUrl,
  }
}

describe('deriveTemplateModelSetup', () => {
  it('derives strict statuses by identity in stable requirement order', () => {
    const manual = model('manual.safetensors')
    const installed = model('installed.safetensors')
    const inventoryUnknown = model('inventory-unknown.safetensors')
    const metadataFailed = model('metadata-failed.safetensors')
    const downloadable = model('downloadable.safetensors')
    const unavailable = model('unsupported.safetensors')
    const requirements = [
      requirement(manual, ['Manual Loader']),
      requirement(installed, ['Installed Loader']),
      requirement(inventoryUnknown, ['Unknown Loader']),
      requirement(metadataFailed, ['Failed Loader']),
      requirement(downloadable, ['Download Loader']),
      requirement(unavailable, ['Unsupported Loader']),
    ]
    const availability: ResolvedTemplateModelAvailability[] = [
      { model: unavailable, status: 'missing' },
      { model: inventoryUnknown, status: 'unknown' },
      { model: installed, status: 'installed' },
      { model: downloadable, status: 'missing' },
      { model: metadataFailed, status: 'missing' },
      { model: manual, status: 'missing' },
    ]
    const manualHref = 'https://metadata-resolver.example/gated-model'
    const paddedManualHref = `  ${manualHref}  `
    const metadata: TemplateModelMetadataBatchResult = {
      status: 'completed',
      entries: [
        resolvedMetadata(unavailable, Number.NaN),
        resolvedMetadata(manual, 10, paddedManualHref),
        {
          model: metadataFailed,
          fileSize: null,
          gatedRepoUrl: null,
        },
        resolvedMetadata(downloadable, 50),
        resolvedMetadata(installed, 20),
        resolvedMetadata(inventoryUnknown, 30, manualHref),
      ],
    }
    const isDownloadable = vi.fn((candidate: ModelWithUrl) =>
      [metadataFailed.name, downloadable.name].includes(candidate.name),
    )

    const result = deriveTemplateModelSetup(
      requirements,
      availability,
      metadata,
      { isDownloadable },
    )

    expect(
      result.rows.map(({ model, status }) => [model.name, status]),
    ).toEqual([
      [manual.name, 'manual'],
      [installed.name, 'installed'],
      [inventoryUnknown.name, 'unknown'],
      [metadataFailed.name, 'downloadable'],
      [downloadable.name, 'downloadable'],
      [unavailable.name, 'unavailable'],
    ])
    expect(result.rows[0]).toMatchObject({
      model: manual,
      usedBy: ['Manual Loader'],
      fileSize: 10,
      modelDirectory: 'checkpoints',
      status: 'manual',
      href: manualHref,
    })
    expect(result.rows[2]).not.toHaveProperty('href')
    expect(result.rows[5]).toMatchObject({ fileSize: null })
  })

  it('keeps a replaced model as satisfied by the file that will be used', () => {
    const replaced = model('flux1-dev.safetensors', 'diffusion_models')

    const { rows, declarationTotal } = deriveTemplateModelSetup(
      [requirement(replaced, ['UNETLoader'])],
      [
        {
          model: replaced,
          status: 'replaced',
          replacement: 'FLUX/flux1-dev.safetensors',
        },
      ],
      { status: 'completed', entries: [resolvedMetadata(replaced, 40)] },
      { isDownloadable: () => true },
    )

    expect(rows).toEqual([
      expect.objectContaining({
        status: 'replaced',
        replacement: 'FLUX/flux1-dev.safetensors',
      }),
    ])
    expect(isModelRowComplete(rows[0], () => ({ status: 'idle' }))).toBe(true)
    expect(declarationTotal).toEqual({ bytes: 40, isComplete: true })
  })

  it.for<{
    label: string
    metadata: TemplateModelMetadataBatchResult
  }>([
    { label: 'an aborted metadata batch', metadata: { status: 'aborted' } },
    {
      label: 'a completed batch missing the matching identity',
      metadata: { status: 'completed', entries: [] },
    },
  ])('keeps missing models unknown for $label', ({ metadata }) => {
    const missing = model('incomplete.safetensors')
    const isDownloadable = vi.fn(() => true)

    const result = deriveTemplateModelSetup(
      [requirement(missing)],
      [{ model: missing, status: 'missing' }],
      metadata,
      { isDownloadable },
    )

    expect(result.rows).toEqual([
      {
        model: missing,
        usedBy: [],
        fileSize: null,
        modelDirectory: 'checkpoints',
        status: 'unknown',
      },
    ])
    expect(isDownloadable).not.toHaveBeenCalled()
    expect(result.declarationTotal).toEqual({ bytes: 0, isComplete: false })
  })

  it('totals every declaration once by exact identity', () => {
    const installed = model('installed.safetensors')
    const checkpoint = model('shared-name.safetensors', 'checkpoints')
    const duplicateCheckpoint = { ...checkpoint }
    const lora = model('shared-name.safetensors', 'loras')
    const unknownSize = model('unknown-size.safetensors')
    const zeroBytes = model('empty.safetensors')
    const manual = model('manual.safetensors')
    const unavailable = model('unsupported.safetensors')
    const requirements = [
      requirement(installed, ['Installed Loader']),
      requirement(checkpoint, ['Checkpoint Loader']),
      requirement(duplicateCheckpoint, ['Second Checkpoint Loader']),
      requirement(lora, ['Lora Loader']),
      requirement(unknownSize),
      requirement(zeroBytes),
      requirement(manual),
      requirement(unavailable),
    ]
    const availability: ResolvedTemplateModelAvailability[] = [
      { model: installed, status: 'installed' },
      { model: checkpoint, status: 'missing' },
      { model: lora, status: 'missing' },
      { model: unknownSize, status: 'missing' },
      { model: zeroBytes, status: 'missing' },
      { model: manual, status: 'missing' },
      { model: unavailable, status: 'missing' },
    ]
    const metadata: TemplateModelMetadataBatchResult = {
      status: 'completed',
      entries: [
        resolvedMetadata(installed, 100),
        resolvedMetadata(checkpoint, 200),
        resolvedMetadata(lora, 300),
        resolvedMetadata(unknownSize, null),
        resolvedMetadata(zeroBytes, 0),
        resolvedMetadata(
          manual,
          50,
          'https://metadata-resolver.example/manual',
        ),
        resolvedMetadata(unavailable, 70),
      ],
    }
    const downloadableUrls = new Set([
      checkpoint.url,
      lora.url,
      unknownSize.url,
      zeroBytes.url,
    ])

    const result = deriveTemplateModelSetup(
      requirements,
      availability,
      metadata,
      { isDownloadable: (candidate) => downloadableUrls.has(candidate.url) },
    )

    expect(result.rows.map((row) => row.usedBy)).toEqual(
      requirements.map((detail) => detail.usedBy),
    )
    expect(result.rows[0]).toMatchObject({
      status: 'installed',
      fileSize: 100,
    })
    expect(result.rows).toHaveLength(requirements.length)
    expect(result.declarationTotal).toEqual({
      bytes: 720,
      isComplete: false,
    })
  })

  it('treats a known zero-byte downloadable model as complete', () => {
    const empty = model('empty.safetensors')

    const result = deriveTemplateModelSetup(
      [requirement(empty)],
      [{ model: empty, status: 'missing' }],
      {
        status: 'completed',
        entries: [resolvedMetadata(empty, 0)],
      },
      { isDownloadable: () => true },
    )

    expect(result.rows[0]).toMatchObject({
      status: 'downloadable',
      fileSize: 0,
    })
    expect(result.declarationTotal).toEqual({ bytes: 0, isComplete: true })
  })

  it('rejects a negative reported size and leaves the total incomplete', () => {
    const negative = model('negative.safetensors')

    const result = deriveTemplateModelSetup(
      [requirement(negative)],
      [{ model: negative, status: 'missing' }],
      {
        status: 'completed',
        entries: [resolvedMetadata(negative, -1)],
      },
      { isDownloadable: () => true },
    )

    expect(result.rows[0]).toMatchObject({ fileSize: null })
    expect(result.declarationTotal).toEqual({ bytes: 0, isComplete: false })
  })

  it('carries each declared directory through, trimmed', () => {
    const models = [
      model('checkpoint.safetensors', 'checkpoints'),
      model('diffusion.safetensors', 'diffusion_models'),
      model('encoder.safetensors', 'text_encoders'),
      model('vae.safetensors', 'vae'),
      model('lora.safetensors', 'loras'),
      model('custom.safetensors', ' Custom_API_models '),
      model('untyped.safetensors', ''),
    ]

    const result = deriveTemplateModelSetup(
      models.map((model) => requirement(model)),
      models.map((model) => ({ model, status: 'installed' })),
      { status: 'aborted' },
      { isDownloadable: () => false },
    )

    expect(result.rows.map((row) => row.modelDirectory)).toEqual([
      'checkpoints',
      'diffusion_models',
      'text_encoders',
      'vae',
      'loras',
      'Custom_API_models',
      '',
    ])
  })
})

describe('remainingModelDownloadTotal', () => {
  const idle = { stateFor: () => ({ status: 'idle' }), canResume: () => true }

  function rowsFor(...sizes: [ModelFile, number | null][]) {
    return deriveTemplateModelSetup(
      sizes.map(([m]) => requirement(m)),
      sizes.map(([m]) => ({ model: m, status: 'missing' })),
      {
        status: 'completed',
        entries: sizes.map(([m, size]) => resolvedMetadata(m, size)),
      },
      { isDownloadable: () => true },
    ).rows
  }

  it('charges a model declared twice only once', () => {
    const duplicated = model('shared.safetensors')
    const rows = rowsFor([duplicated, 1024], [duplicated, 1024])

    expect(
      remainingModelDownloadTotal(rows, idle),
      'the total must match the group header, which dedupes by identity',
    ).toEqual({
      bytes: 1024,
      isComplete: true,
    })
  })

  it('reports incomplete when a candidate declares no size', () => {
    const known = model('known.safetensors')
    const unknown = model('unknown.safetensors')
    const rows = rowsFor([known, 2048], [unknown, null])

    expect(remainingModelDownloadTotal(rows, idle)).toMatchObject({
      isComplete: false,
    })
  })

  it('counts only rows a bulk click would start', () => {
    const starting = model('a.safetensors')
    const running = model('b.safetensors')
    const rows = rowsFor([starting, 1024], [running, 4096])
    const downloads = {
      stateFor: (m: ModelWithUrl) =>
        m.name === running.name
          ? { status: 'downloading' }
          : { status: 'idle' },
      canResume: () => true,
    }

    expect(remainingModelDownloadTotal(rows, downloads)).toEqual({
      bytes: 1024,
      isComplete: true,
    })
    expect(isModelDownloadCandidate(rows[1], downloads)).toBe(false)
    expect(isModelRowComplete(rows[1], downloads.stateFor)).toBe(false)
  })

  describe('a paused download', () => {
    const paused = model('paused.safetensors')
    const pausedAt = (receivedBytes: number) => (m: ModelWithUrl) =>
      m.name === paused.name
        ? { status: 'downloading', activity: 'paused', receivedBytes }
        : { status: 'idle' }

    it('counts only what is left of it', () => {
      const idleModel = model('idle.safetensors')
      const rows = rowsFor([idleModel, 1024], [paused, 4096])

      expect(
        remainingModelDownloadTotal(rows, {
          stateFor: pausedAt(3072),
          canResume: () => true,
        }),
      ).toEqual({ bytes: 2048, isComplete: true })
    })

    it('does not let its excess bytes reduce another model', () => {
      const idleModel = model('idle.safetensors')
      const rows = rowsFor([idleModel, 4096], [paused, 1024])

      expect(
        remainingModelDownloadTotal(rows, {
          stateFor: pausedAt(2048),
          canResume: () => true,
        }),
      ).toEqual({ bytes: 4096, isComplete: false })
    })

    it('measures what is left by the host size when the host knows it', () => {
      const unsized = model('unsized.safetensors')
      const rows = rowsFor([paused, 4096], [unsized, null])
      const stateFor = (m: ModelWithUrl) => ({
        status: 'downloading',
        activity: 'paused',
        receivedBytes: 1024,
        totalBytes: m.name === paused.name ? 2048 : 3072,
      })

      expect(
        remainingModelDownloadTotal(rows, { stateFor, canResume: () => true }),
      ).toEqual({ bytes: 3072, isComplete: true })
    })

    it.for([
      {
        name: 'an unknown host total',
        state: { receivedBytes: 1024, totalBytes: 0 },
        bytes: 3072,
      },
      {
        name: 'a host total below what arrived',
        state: { receivedBytes: 1024, totalBytes: 512 },
        bytes: 3072,
      },
      {
        name: 'only a fraction',
        state: { receivedBytes: null, fraction: 0.25 },
        bytes: 3072,
      },
      {
        name: 'a fraction that leaves part of a byte',
        state: { receivedBytes: null, fraction: 0.1 },
        bytes: 3687,
      },
    ])('falls back to the declared size given $name', ({ state, bytes }) => {
      const rows = rowsFor([paused, 4096])

      expect(
        remainingModelDownloadTotal(rows, {
          stateFor: () => ({
            status: 'downloading',
            activity: 'paused',
            ...state,
          }),
          canResume: () => true,
        }),
      ).toEqual({ bytes, isComplete: true })
    })

    it('reports an unknown size when more arrived than the declared size', () => {
      const rows = rowsFor([paused, 4096])

      expect(
        remainingModelDownloadTotal(rows, {
          stateFor: pausedAt(8192),
          canResume: () => true,
        }),
      ).toMatchObject({ isComplete: false })
    })

    it.for([
      { canResume: true, candidate: true },
      { canResume: false, candidate: false },
    ])(
      'is a candidate only when it can be resumed ($canResume)',
      ({ canResume, candidate }) => {
        const rows = rowsFor([paused, 4096])

        expect(
          isModelDownloadCandidate(rows[0], {
            stateFor: pausedAt(0),
            canResume: () => canResume,
          }),
        ).toBe(candidate)
      },
    )
  })
})
