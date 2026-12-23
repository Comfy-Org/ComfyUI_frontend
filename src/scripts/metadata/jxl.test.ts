import fs from 'node:fs'
import path from 'node:path'

import * as fc from 'fast-check'
import { expect, it, vi } from 'vitest'

import { EXPECTED_PROMPT, EXPECTED_WORKFLOW } from './__fixtures__/helpers'
import { JxlReadError, JxlScanLimitError, getFromJxlFile } from './jxl'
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

  expect(await getFromJxlFile(file)).toBeInstanceOf(JxlScanLimitError)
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
  expect(await getFromJxlFile(file)).toBeInstanceOf(JxlScanLimitError)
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
