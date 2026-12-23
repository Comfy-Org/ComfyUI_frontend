import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import { ComfyApi } from './ComfyApi'

describe('job output descriptor compatibility', () => {
  it.for([
    { isCloud: false, supportsDescriptors: true, suffix: '/outputs' },
    { isCloud: false, supportsDescriptors: false, suffix: '' },
    { isCloud: true, supportsDescriptors: true, suffix: '' },
  ])(
    'uses the supported route for $isCloud / $supportsDescriptors',
    async ({ isCloud, supportsDescriptors, suffix }) => {
      const client = new ComfyApi({
        isCloud,
        featureFlagOverride: () => undefined,
        onFreeMemory: () => {},
      })
      vi.spyOn(client, 'getServerFeature').mockReturnValue(supportsDescriptors)
      const outputs = {
        '1': { images: [{ filename: 'fixture.png' }], text: ['inline'] },
      }
      const job = {
        id: 'fixture',
        status: 'completed',
        create_time: 1,
        outputs_count: 1,
        previewable_outputs_count: 1,
      }
      const fetchApi = vi
        .spyOn(client, 'fetchApi')
        .mockImplementation(async () => Response.json({ ...job, outputs }))
      const { signal } = new AbortController()

      expect(await client.getJobOutputDescriptors(job.id, signal)).toEqual(
        outputs,
      )
      expect(fetchApi).toHaveBeenCalledExactlyOnceWith(
        `/jobs/${job.id}${suffix}`,
        { signal },
      )
    },
  )

  it('waits for capabilities and stays interruptible while they are pending', async () => {
    const client = new ComfyApi({
      isCloud: false,
      featureFlagOverride: () => undefined,
      onFreeMemory: () => {},
    })
    client.socket = fromPartial<WebSocket>({})
    const feature = vi.spyOn(client, 'getServerFeature').mockReturnValue(false)
    const fetchApi = vi
      .spyOn(client, 'fetchApi')
      .mockImplementation(async () =>
        Response.json({ id: 'early', outputs: {} }),
      )
    const controller = new AbortController()
    const canceled = client.getJobOutputDescriptors(
      'canceled',
      controller.signal,
    )
    const first = client.getJobOutputDescriptors('early')
    expect(fetchApi).not.toHaveBeenCalled()
    controller.abort()
    await expect(canceled).resolves.toBeUndefined()
    expect(fetchApi).not.toHaveBeenCalled()

    feature.mockReturnValue(true)
    client.serverFeatureFlagsSettled.value = true
    await expect(first).resolves.toEqual({})
    expect(fetchApi).toHaveBeenCalledExactlyOnceWith('/jobs/early/outputs', {
      signal: undefined,
    })
  })

  it('rejects outputs from a different publication of the same job', async () => {
    const client = new ComfyApi({
      isCloud: false,
      featureFlagOverride: () => undefined,
      onFreeMemory: () => {},
    })
    vi.spyOn(client, 'getServerFeature').mockReturnValue(true)
    const outputs = { '1': { images: [{ filename: 'fixture.png' }] } }
    vi.spyOn(client, 'fetchApi').mockImplementation(async () =>
      Response.json({ id: 'republished', output_revision: 'newer', outputs }),
    )
    expect(
      await client.getJobOutputDescriptors('republished', undefined, 'older'),
    ).toBeUndefined()
    expect(
      await client.getJobOutputDescriptors('republished', undefined, 'newer'),
    ).toEqual(outputs)
  })

  it('discards malformed optional media fields while preserving valid custom descriptors', async () => {
    const client = new ComfyApi({
      isCloud: false,
      featureFlagOverride: () => undefined,
      onFreeMemory: () => {},
    })
    vi.spyOn(client, 'getServerFeature').mockReturnValue(true)
    const audio = { filename: 'sample.wav' }
    const video = { filename: 'clip.mp4', format: 'video/mp4', frame_rate: 30 }
    vi.spyOn(client, 'fetchApi').mockImplementation(async () =>
      Response.json({
        id: 'media',
        outputs: {
          '1': {
            audio: [{ ...audio, format: 42, frame_rate: 'invalid' }],
            gifs: [video],
          },
        },
      }),
    )
    await expect(
      client.getJobOutputDescriptors('media'),
    ).resolves.toStrictEqual({
      '1': { audio: [audio], gifs: [video] },
    })
  })

  it.for([
    { images: 'invalid-value' },
    { images: [{ subfolder: 'missing-filename' }] },
    { images: ['bare-string'] },
    { images: [{ filename: 'invalid.png', type: 42 }] },
    { images: [{ filename: 'invalid.png', subfolder: 42 }] },
    { animated: [1] },
    { images: [{ filename: 'valid.png' }, { subfolder: 'invalid' }] },
  ])('rejects malformed node output descriptors %j', async (node) => {
    const client = new ComfyApi({
      isCloud: false,
      featureFlagOverride: () => undefined,
      onFreeMemory: () => {},
    })
    vi.spyOn(client, 'getServerFeature').mockReturnValue(true)
    vi.spyOn(client, 'fetchApi').mockImplementation(async () =>
      Response.json({
        id: 'job',
        output_revision: 'r',
        outputs: { '1': node },
      }),
    )
    await expect(
      client.getJobOutputDescriptors('job', undefined, 'r'),
    ).rejects.toThrow('Invalid node output descriptors')
  })

  it.for([
    { supported: true, path: '/jobs/removed/outputs' },
    { supported: false, path: '/jobs/removed' },
  ])('stops at a missing job on $path', async ({ supported, path }) => {
    const client = new ComfyApi({
      isCloud: false,
      featureFlagOverride: () => undefined,
      onFreeMemory: () => {},
    })
    vi.spyOn(client, 'getServerFeature').mockReturnValue(supported)
    const fetchApi = vi
      .spyOn(client, 'fetchApi')
      .mockImplementation(async () => new Response(null, { status: 404 }))

    expect(await client.getJobOutputDescriptors('removed')).toBeUndefined()
    expect(fetchApi).toHaveBeenCalledExactlyOnceWith(path, {
      signal: undefined,
    })
  })
})
