import type {
  ComfyApiWorkflow,
  ComfyWorkflowJSON,
} from '@comfyorg/graph-model/workflowSchema'

import { readFileAsArrayBuffer } from '@/utils/fileUtil'
import { parseJsonWithNonFinite } from '@/utils/jsonUtil'

const NULL = '\0'
const MPEG_FRAME_SYNC = [0xff, 0xfb]
const ID3V2_TAG = [0x49, 0x44, 0x33]

function startsWithBytes(bytes: Uint8Array, prefix: number[]) {
  return prefix.every((byte, i) => bytes[i] === byte)
}

function readNullTerminatedJson(header: string, key: string) {
  const frameStart = header.indexOf(`${key}${NULL}{`)
  if (frameStart === -1) return undefined
  const jsonStart = frameStart + key.length + NULL.length
  const jsonEnd = header.indexOf(`}${NULL}`, jsonStart)
  if (jsonEnd === -1) return undefined
  return header.slice(jsonStart, jsonEnd + 1)
}

export async function getMp3Metadata(file: File) {
  const arrayBuffer = await readFileAsArrayBuffer(file)
  if (!arrayBuffer) return { prompt: undefined, workflow: undefined }
  const sig_bytes = new Uint8Array(arrayBuffer, 0, 3)
  if (
    !startsWithBytes(sig_bytes, MPEG_FRAME_SYNC) &&
    !startsWithBytes(sig_bytes, ID3V2_TAG)
  )
    console.error('Invalid file signature.')
  let header = ''
  while (header.length < arrayBuffer.byteLength) {
    const page = String.fromCharCode(
      ...new Uint8Array(
        arrayBuffer,
        header.length,
        Math.min(4096, arrayBuffer.byteLength - header.length),
      ),
    )
    header += page
    if (page.match('\u00ff\u00fb')) break
  }
  let workflow: ComfyWorkflowJSON | undefined
  let prompt: ComfyApiWorkflow | undefined
  const prompt_s = readNullTerminatedJson(header, 'prompt')
  if (prompt_s) {
    try {
      prompt = parseJsonWithNonFinite<ComfyApiWorkflow>(prompt_s)
    } catch (e) {
      console.error('Failed to parse MP3 prompt metadata', e)
    }
  }
  const workflow_s = readNullTerminatedJson(header, 'workflow')
  if (workflow_s) {
    try {
      workflow = parseJsonWithNonFinite<ComfyWorkflowJSON>(workflow_s)
    } catch (e) {
      console.error('Failed to parse MP3 workflow metadata', e)
    }
  }
  return { prompt, workflow }
}
