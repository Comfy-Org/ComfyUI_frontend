import type { ResultItem } from '@comfyorg/api-client/executionTypes'
import type { JobDetail } from '@comfyorg/api-client/jobs/jobTypes'
import { zJobDetail } from '@comfyorg/api-client/jobs/jobTypes'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { describe, expect, it } from 'vitest'

import { jobPreviewAssetId } from '@/platform/assets/integration/jobPreviewAsset'

const saved = (name: string, id?: string, subfolder = ''): ResultItem => ({
  filename: `${name}.png`,
  subfolder,
  type: 'output',
  id,
})

const detail = (outputs: unknown) =>
  zJobDetail.parse({
    id: 'job-1',
    status: 'completed',
    create_time: 0,
    outputs,
  })

const preview = (
  name: string,
  overrides: Partial<AugmentedResultItem> = {},
): AugmentedResultItem => ({
  filename: `${name}.png`,
  subfolder: '',
  type: 'output',
  mediaType: 'images',
  nodeId: '2',
  ...overrides,
})

type Picked = {
  name: string
  outputs: JobDetail['outputs']
  shown: AugmentedResultItem
  expected: string
}

describe('jobPreviewAssetId', () => {
  it.for<Picked>([
    {
      name: 'the previewed file among several',
      outputs: { '2': { images: [saved('a', 'id-a'), saved('b', 'id-b')] } },
      shown: preview('b'),
      expected: 'id-b',
    },
    {
      name: 'the previewed node when two nodes saved the same content',
      outputs: {
        '2': { images: [saved('a', 'id-2')] },
        '4': { images: [saved('a', 'id-4')] },
      },
      shown: preview('a', { nodeId: '4' }),
      expected: 'id-4',
    },
    {
      name: 'the previewed folder when a name repeats',
      outputs: {
        '2': { images: [saved('a', 'id-x', 'x'), saved('a', 'id-y', 'y')] },
      },
      shown: preview('a', { subfolder: 'y' }),
      expected: 'id-y',
    },
    {
      name: 'the saved copy rather than a temporary one',
      outputs: {
        '2': {
          images: [{ ...saved('a', 'id-temp'), type: 'temp' }],
          files: [saved('a', 'id-saved')],
        },
      },
      shown: preview('a'),
      expected: 'id-saved',
    },
    {
      name: 'the asset the server matched by content when the file has no id',
      outputs: { '2': { images: [{ ...saved('a'), asset_id: 'id-match' }] } },
      shown: preview('a'),
      expected: 'id-match',
    },
    {
      name: 'the first file when a batch saved the same content twice',
      outputs: { '2': { images: [saved('a', 'id-1'), saved('a', 'id-2')] } },
      shown: preview('a'),
      expected: 'id-1',
    },
  ])('picks $name', ({ outputs, shown, expected }) => {
    expect(jobPreviewAssetId(detail(outputs), shown)).toBe(expected)
  })

  it.for<Omit<Picked, 'expected'>>([
    {
      name: 'the previewed file has no asset',
      outputs: { '2': { images: [saved('a'), saved('b', 'id-b')] } },
      shown: preview('a'),
    },
    {
      name: 'the job no longer lists the previewed file',
      outputs: { '2': { images: [saved('b', 'id-b')] } },
      shown: preview('a'),
    },
    {
      name: 'the preview is text without a file',
      outputs: { '2': { text: ['a caption'] } },
      shown: preview('a', { filename: '', mediaType: 'text' }),
    },
    { name: 'the job has no outputs', outputs: undefined, shown: preview('a') },
  ])('never answers with another file when $name', ({ outputs, shown }) => {
    expect(jobPreviewAssetId(detail(outputs), shown)).toBeUndefined()
  })
})
