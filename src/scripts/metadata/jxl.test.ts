import fs from 'node:fs'
import path from 'node:path'

import * as fc from 'fast-check'
import { expect, it, vi } from 'vitest'

import { IncompleteMetadataScan } from '@/scripts/metadata/exif'

import { EXPECTED_PROMPT, EXPECTED_WORKFLOW } from './__fixtures__/helpers'
import { JxlReadError, getFromJxlFile } from './jxl'
import { getWorkflowDataFromFile } from './parser'

const fixture = fs.readFileSync(
  path.join(__dirname, '__fixtures__', 'with_metadata.jxl'),
)
const signature = fixture.subarray(0, 12)
const boxStart = fixture.indexOf('Exif') - 4
const exif = fixture.subarray(
  boxStart,
  boxStart + fixture.readUInt32BE(boxStart),
)
const metadata = {
  workflow: JSON.stringify({
    ...EXPECTED_WORKFLOW,
    extra: { fixture: 'x'.repeat(65_536) },
  }),
  prompt: JSON.stringify(EXPECTED_PROMPT),
}

function boxHeader(type: string, size: number, encoding: string) {
  const header = Buffer.alloc(encoding === 'extended' ? 16 : 8)
  header.writeUInt32BE(encoding === 'extended' ? 1 : size)
  header.write(type, 4)
  if (encoding === 'extended') header.writeBigUInt64BE(BigInt(size), 8)
  return header
}

it.for([0, 1, 2, 3])(
  'distinguishes a failed read at slice %i from missing metadata',
  async (failedRead) => {
    const file = new File([signature, exif], 'unreadable.jxl')
    const error = new DOMException('read failed', 'NotReadableError')
    const originalSlice = file.slice.bind(file)
    let read = 0
    vi.spyOn(file, 'slice').mockImplementation((...args) => {
      const slice = originalSlice(...args)
      if (read++ === failedRead) {
        vi.spyOn(slice, 'arrayBuffer').mockRejectedValueOnce(error)
      }
      return slice
    })

    const result = await getWorkflowDataFromFile(file)
    expect(result).toBeInstanceOf(JxlReadError)
    expect(result).toHaveProperty('cause', error)
    expect(read).toBe(failedRead + 1)
  },
)

it('limits actual TIFF reads across multiple Exif boxes in the same file', async () => {
  const halfBudget = 32 * 1024 * 1024
  const empty = Buffer.alloc(halfBudget + 12)
  empty.writeUInt32BE(empty.length)
  empty.write('Exif', 4)
  const complete = new File([signature, empty, empty], 'complete.jxl')
  expect(await getFromJxlFile(complete)).toBeUndefined()

  const file = new File([signature, empty, empty, exif], 'many.jxl')
  const slice = vi.spyOn(file, 'slice')

  expect(await getFromJxlFile(file)).toBeInstanceOf(IncompleteMetadataScan)
  const tiffReads = slice.mock.calls.filter(
    ([start = 0, end = 0]) => end - start > 12,
  )
  expect(tiffReads).toEqual([
    [24, 24 + halfBudget],
    [36 + halfBudget, 36 + 2 * halfBudget],
  ])
})

it('ignores arbitrary non-container bytes without throwing', async () => {
  await fc.assert(
    fc.asyncProperty(fc.uint8Array({ maxLength: 256 }), async (bytes) => {
      const file = new File([bytes], 'arbitrary.jxl')
      expect(await getFromJxlFile(file)).toBeUndefined()
    }),
  )
})

it('does not read beyond an invalid box header or resynchronize inside it', async () => {
  const invalid = fc.record({
    encoding: fc.constantFrom('short', 'extended'),
    payload: fc.uint8Array({ maxLength: 64 }),
    sizeDirection: fc.constantFrom('undersize', 'oversize'),
    distance: fc.integer({ min: 1, max: 1024 }),
  })
  await fc.assert(
    fc.asyncProperty(
      invalid,
      async ({ encoding, payload, sizeDirection, distance }) => {
        const headerSize = encoding === 'extended' ? 16 : 8
        const size =
          sizeDirection === 'undersize'
            ? 2 + (distance % (headerSize - 2))
            : headerSize + payload.length + exif.length + distance
        const file = new File(
          [signature, boxHeader('Exif', size, encoding), payload, exif],
          'invalid-box.jxl',
        )
        const slice = vi.spyOn(file, 'slice')
        expect(await getFromJxlFile(file)).toBeUndefined()
        expect(
          slice.mock.calls.every(
            ([, end = 0]) => end <= signature.length + headerSize,
          ),
        ).toBe(true)
      },
    ),
  )
})

it('restores the embedded workflow after arbitrary unknown boxes', async () => {
  const boxes = fc.array(
    fc.tuple(
      fc.constantFrom('short', 'extended'),
      fc.uint8Array({ maxLength: 80 }),
    ),
    { maxLength: 12 },
  )
  await fc.assert(
    fc.asyncProperty(boxes, async (prefixes) => {
      const parts = prefixes.flatMap(([encoding, bytes]) => [
        boxHeader(
          'free',
          (encoding === 'extended' ? 16 : 8) + bytes.length,
          encoding,
        ),
        bytes,
      ])
      const file = new File([signature, ...parts, exif], 'valid.jxl')
      expect(await getFromJxlFile(file)).toEqual(metadata)
    }),
  )
})

it('skips out-of-box TIFF offsets rather than reading the next box', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 0xffff_ffff }),
      async (distance) => {
        const invalidExif = Buffer.alloc(20)
        invalidExif.writeUInt32BE(invalidExif.length)
        invalidExif.write('Exif', 4)
        invalidExif.writeUInt32BE(distance, 8)
        const file = new File([signature, invalidExif, exif], 'bad-offset.jxl')
        const slice = vi.spyOn(file, 'slice')
        expect(await getFromJxlFile(file)).toEqual(metadata)
        expect(slice.mock.calls.slice(1, 4)).toEqual([
          [12, 20],
          [20, 24],
          [32, 40],
        ])
      },
    ),
  )
})

it('stops scanning once the box-count limit is reached', async () => {
  const empty = boxHeader('free', 8, 'short')
  const file = new File(
    [signature, ...Array.from({ length: 1024 }, () => empty), exif],
    'too-many-boxes.jxl',
  )
  const slice = vi.spyOn(file, 'slice')
  expect(await getFromJxlFile(file)).toBeInstanceOf(IncompleteMetadataScan)
  expect(slice).toHaveBeenCalledTimes(1025)
})

it('finishes a complete scan at exactly 1024 boxes', async () => {
  const prefix = Array.from({ length: 1023 }, () =>
    boxHeader('free', 8, 'short'),
  )
  const image = new File(
    [signature, ...prefix, boxHeader('free', 8, 'short')],
    'image.jxl',
  )
  expect(await getFromJxlFile(image)).toBeUndefined()
  const workflow = new File([signature, ...prefix, exif], 'workflow.jxl')
  expect(await getFromJxlFile(workflow)).toEqual(metadata)
})

function exifWithSharedText(
  secondLength: number,
  shift = 0,
  hasWorkflow = true,
) {
  // TIFF header, three IFD0 entries and the next-IFD pointer.
  const directory = Buffer.alloc(8 + 2 + 3 * 12 + 4)
  directory.write('II')
  directory.writeUInt16LE(42, 2)
  directory.writeUInt32LE(8, 4)
  directory.writeUInt16LE(3, 8)
  const description = Buffer.alloc(102, 65)
  description.fill(0, 99)
  const workflow = Buffer.from('workflow:{"nodes":[]}\0')
  if (!hasWorkflow) workflow.fill(0)
  const entries = [
    [270, 101, directory.length],
    [305, secondLength, directory.length + shift],
    [65000, workflow.length, directory.length + description.length],
  ] as const
  for (const [index, [tag, length, offset]] of entries.entries()) {
    const at = 10 + index * 12
    directory.writeUInt16LE(tag, at)
    directory.writeUInt16LE(2, at + 2)
    directory.writeUInt32LE(length, at + 4)
    directory.writeUInt32LE(offset, at + 8)
  }
  const payload = Buffer.concat([
    Buffer.alloc(4),
    directory,
    description,
    workflow,
  ])
  return Buffer.concat([
    boxHeader('Exif', payload.length + 8, 'short'),
    payload,
  ])
}

it('can still recover a later Exif box after an incomplete directory', async () => {
  const file = new File([signature, exifWithSharedText(100), exif], 'later.jxl')
  expect(await getFromJxlFile(file)).toEqual(metadata)
})

it('models restoration, absence and incomplete scans across Exif boxes', async () => {
  const shared = { length: 101, shift: 0, hasWorkflow: true }
  const overlap = { ...shared, length: 100 }
  const box = fc.record({
    length: fc.oneof(
      fc.constantFrom(51, 52, 101),
      fc.integer({ min: 5, max: 101 }),
    ),
    shift: fc.integer({ min: 0, max: 1 }),
    hasWorkflow: fc.boolean(),
  })
  await fc.assert(
    fc.asyncProperty(
      fc.array(box, { minLength: 1, maxLength: 5 }),
      async (boxes) => {
        const parts = boxes.map(({ length, shift, hasWorkflow }) =>
          exifWithSharedText(length, shift, hasWorkflow),
        )
        const result = await getFromJxlFile(
          new File([signature, ...parts], 'ranges.jxl'),
        )

        // The directory adds 50 bytes of headroom and the first tag leaves
        // one byte unused. Only an exact alias costs zero additional bytes.
        const complete = boxes.filter(
          ({ length, shift }) =>
            length <= 51 || (shift === 0 && length === 101),
        )
        const expected = complete.some((entry) => entry.hasWorkflow)
          ? { workflow: '{"nodes":[]}' }
          : complete.length < boxes.length
            ? 'incomplete'
            : undefined
        const actual =
          result instanceof IncompleteMetadataScan ? 'incomplete' : result
        expect(actual).toEqual(expected)
      },
    ),
    {
      examples: [
        [[shared]],
        [[overlap]],
        [[{ ...shared, shift: 1 }]],
        [[{ ...shared, hasWorkflow: false }]],
        [[{ ...shared, length: 51 }]],
        [[{ ...shared, length: 52 }]],
      ],
    },
  )
})

it('checks only the inner box type for compressed Exif and keeps scanning', async () => {
  const brob = Buffer.concat([
    boxHeader('brob', 32, 'extended'),
    Buffer.from('Exif'),
    Buffer.alloc(12),
  ])
  const file = new File([signature, brob], 'compressed.jxl')
  const slice = vi.spyOn(file, 'slice')
  expect(await getFromJxlFile(file)).toEqual(
    new IncompleteMetadataScan('compressedExif'),
  )
  expect(slice).toHaveBeenLastCalledWith(28, 32)
  expect(
    await getFromJxlFile(new File([signature, brob, exif], 'later.jxl')),
  ).toEqual(metadata)
})

it('ignores other compressed boxes without crossing a short payload', async () => {
  const file = new File(
    [
      signature,
      boxHeader('brob', 10, 'short'),
      Buffer.from('Ex'),
      boxHeader('brob', 12, 'short'),
      Buffer.from('xml '),
    ],
    'other.jxl',
  )
  expect(await getFromJxlFile(file)).toBeUndefined()
})

function webpWithExif(tiff: Buffer) {
  const header = Buffer.alloc(20)
  header.write('RIFF')
  header.writeUInt32LE(12 + tiff.length, 4)
  header.write('WEBPEXIF', 8)
  header.writeUInt32LE(tiff.length, 16)
  return new File([header, Uint8Array.from(tiff)], 'overlap.webp', {
    type: 'image/webp',
  })
}

it('restores a WebP workflow after overlapping TIFF strings', async () => {
  const tiff = exifWithSharedText(100).subarray(12)
  expect(await getWorkflowDataFromFile(webpWithExif(tiff))).toMatchObject({
    workflow: '{"nodes":[]}',
  })
})

function excessiveOverlap() {
  const tiff = Buffer.alloc(512)
  tiff.write('II')
  tiff.writeUInt16LE(42, 2)
  tiff.writeUInt32LE(8, 4)
  tiff.writeUInt16LE(4, 8)
  for (let i = 0; i < 4; i++) {
    const at = 10 + 12 * i
    tiff.writeUInt16LE(270 + i, at)
    tiff.writeUInt16LE(2, at + 2)
    tiff.writeUInt32LE(400 - i, at + 4)
    tiff.writeUInt32LE(64, at + 8)
  }
  return tiff
}

it('distinguishes excessive WebP overlap from absent metadata', async () => {
  const tiff = excessiveOverlap()
  expect(await getWorkflowDataFromFile(webpWithExif(tiff))).toEqual(
    new IncompleteMetadataScan('limit'),
  )
})
