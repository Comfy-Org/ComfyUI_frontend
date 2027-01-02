import fs from 'fs'
import path from 'path'

import { describe, expect, it } from 'vitest'

import { EXPECTED_PROMPT, EXPECTED_WORKFLOW } from './__fixtures__/helpers'
import { getWorkflowDataFromFile } from './parser'

describe('getWorkflowDataFromFile', () => {
  it.for(['with_metadata.webp', 'with_metadata_exif_prefix.webp'])(
    'reads workflow and prompt from %s',
    async (name) => {
      const bytes = fs.readFileSync(path.join(__dirname, '__fixtures__', name))
      const file = new File([bytes], name, { type: 'image/webp' })

      expect(await getWorkflowDataFromFile(file)).toEqual({
        workflow:
          '{"nodes":[{"id":1,"type":"KSampler","pos":[100,100],"size":[200,200]}]}',
        prompt: '{"1":{"class_type":"KSampler","inputs":{}}}',
      })
    },
  )

  it.for([
    { name: 'test.JXL', type: '' },
    { name: 'test.jxl', type: 'application/octet-stream' },
    { name: 'test', type: 'image/jxl' },
  ])(
    'reads JXL workflow metadata over 64 KiB from $name with MIME "$type"',
    async ({ name, type }) => {
      const bytes = fs.readFileSync(
        path.join(__dirname, '__fixtures__', 'with_metadata.jxl'),
      )
      const file = new File([bytes], name, { type })

      expect(await getWorkflowDataFromFile(file)).toEqual({
        workflow: JSON.stringify({
          ...EXPECTED_WORKFLOW,
          extra: { fixture: 'x'.repeat(65_536) },
        }),
        prompt: JSON.stringify(EXPECTED_PROMPT),
      })
    },
  )

  it('prefers a known WebP MIME type over a JXL extension', async () => {
    const bytes = fs.readFileSync(
      path.join(__dirname, '__fixtures__', 'with_metadata.webp'),
    )
    const file = new File([bytes], 'renamed.jxl', { type: 'image/webp' })

    expect(await getWorkflowDataFromFile(file)).toEqual({
      workflow: JSON.stringify(EXPECTED_WORKFLOW),
      prompt: JSON.stringify(EXPECTED_PROMPT),
    })
  })

  it('reads a nonzero TIFF offset in an extended-size JXL Exif box', async () => {
    const bytes = fs.readFileSync(
      path.join(__dirname, '__fixtures__', 'with_metadata.jxl'),
    )
    const box = bytes.indexOf('Exif') - 4
    const end = box + bytes.readUInt32BE(box)
    const tiff = bytes.subarray(box + 12, end)
    const header = Buffer.alloc(20)
    header.writeUInt32BE(1)
    header.write('Exif', 4)
    header.writeBigUInt64BE(BigInt(header.length + 6 + tiff.length), 8)
    header.writeUInt32BE(6, 16)
    const file = new File(
      [bytes.subarray(0, box), header, 'Exif\0\0', tiff, bytes.subarray(end)],
      'offset.jxl',
    )

    expect(await getWorkflowDataFromFile(file)).toMatchObject({
      prompt: JSON.stringify(EXPECTED_PROMPT),
    })
  })

  it('ignores a JXL TIFF offset outside its Exif box', async () => {
    const bytes = fs.readFileSync(
      path.join(__dirname, '__fixtures__', 'with_metadata.jxl'),
    )
    bytes.writeUInt32BE(0xffffffff, bytes.indexOf('Exif') + 4)
    const file = new File([bytes], 'invalid-offset.jxl')

    expect(await getWorkflowDataFromFile(file)).toBeUndefined()
  })

  it.for([
    { length: 8, description: 'incomplete signature' },
    { length: 16, description: 'incomplete box header' },
    { length: 70, description: 'truncated metadata box payload' },
  ])('ignores JXL with $description', async ({ length }) => {
    const bytes = fs.readFileSync(
      path.join(__dirname, '__fixtures__', 'with_metadata.jxl'),
    )
    const file = new File([bytes.subarray(0, length)], 'truncated.jxl')

    expect(await getWorkflowDataFromFile(file)).toBeUndefined()
  })

  it.for([
    { name: 'test.MKV', type: '' },
    { name: 'test', type: 'video/x-matroska' },
    { name: 'test', type: 'video/matroska' },
  ])(
    'reads MKV metadata from $name with MIME "$type"',
    async ({ name, type }) => {
      const bytes = fs.readFileSync(
        path.join(__dirname, '__fixtures__', 'with_metadata.webm'),
      )
      const file = new File([bytes], name, { type })

      expect(await getWorkflowDataFromFile(file)).toMatchObject({
        workflow: EXPECTED_WORKFLOW,
        prompt: EXPECTED_PROMPT,
      })
    },
  )

  it.for(['test.latent', 'test.safetensors'])(
    'reads latent metadata from %s without a MIME type',
    async (name) => {
      const header = new TextEncoder().encode(
        '{"__metadata__":{"workflow":"latent workflow","prompt":"latent prompt"}}',
      )
      const bytes = new Uint8Array(8 + header.length)
      new DataView(bytes.buffer).setUint32(0, header.length, true)
      bytes.set(header, 8)

      expect(await getWorkflowDataFromFile(new File([bytes], name))).toEqual({
        workflow: 'latent workflow',
        prompt: 'latent prompt',
      })
    },
  )

  it('preserves the empty WebP workflow and prompt shape', async () => {
    const file = new File([new Uint8Array(12)], 'invalid.webp', {
      type: 'image/webp',
    })

    expect(await getWorkflowDataFromFile(file)).toEqual({
      workflow: undefined,
      prompt: undefined,
    })
  })

  it('returns undefined for malformed latent metadata', async () => {
    expect(
      await getWorkflowDataFromFile(
        new File([new Uint8Array(4)], 'invalid.latent'),
      ),
    ).toBeUndefined()
  })

  it('returns undefined for an unsupported file', async () => {
    expect(
      await getWorkflowDataFromFile(new File(['text'], 'test.txt')),
    ).toBeUndefined()
  })
})
