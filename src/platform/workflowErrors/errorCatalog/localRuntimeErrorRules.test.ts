import { describe, expect, it } from 'vitest'

import { resolveRuntimeCatalogMatch } from './runtimeErrorMatcher'

// Golden corpus: real Desktop run-error messages (paths shortened), the most
// common per id by people affected over two weeks.
const LOCAL_CORPUS: {
  expected: string
  exceptionMessage: string
  exceptionType?: string
}[] = [
  { expected: 'run_cancelled', exceptionMessage: 'Task cancelled' },
  { expected: 'run_cancelled', exceptionMessage: 'Upload cancelled' },
  {
    expected: 'run_cancelled',
    exceptionMessage: 'Image selection was cancelled by user',
  },
  {
    expected: 'run_cancelled',
    exceptionMessage: 'TTS generation chunk 2/4 interrupted by user',
  },
  {
    expected: 'run_stopped_by_node',
    exceptionMessage:
      "Execution Blocked: Batch Load Image: batch complete — all 152 file(s) already have outputs in 'C:\\out'",
  },
  {
    expected: 'run_stopped_by_node',
    exceptionMessage: 'All CSV rows completed. Change reset_token to restart.',
  },
  {
    expected: 'model_compiler_error',
    exceptionMessage: 'aimdo memory compile error',
  },
  {
    expected: 'model_compiler_error',
    exceptionMessage: 'aimdo memory compile error: could not start recording',
  },
  {
    expected: 'out_of_memory',
    exceptionMessage:
      "CUDA error: out of memory\nSearch for `hipErrorOutOfMemory' in https://rocm.docs.amd.com for more information.",
  },
  {
    expected: 'out_of_memory',
    exceptionMessage: 'HIP kernel launch failed: out of memory',
  },
  {
    expected: 'out_of_memory',
    exceptionMessage:
      'MPS backend out of memory (MPS allocated: 17.10 GB, other allocations: 1.20 GB, max allowed: 18.13 GB).',
  },
  {
    expected: 'out_of_memory',
    exceptionMessage:
      'Allocation on device 0 would exceed allowed memory. (out of memory)\nCurrently allocated     : 0 bytes',
  },
  {
    expected: 'model_file_unreadable',
    exceptionMessage: 'hostbuf_file_reader_read failed',
  },
  {
    expected: 'model_file_unreadable',
    exceptionMessage: 'HostBuffer.read_file_slice failed',
  },
  {
    expected: 'model_file_unreadable',
    exceptionMessage:
      'The safetensors header is too large.\n\nFile path: C:\\models\\a.safetensors\n\nThe safetensors file is corrupt or invalid.',
  },
  {
    expected: 'model_file_unreadable',
    exceptionMessage:
      'Error while deserializing header: incomplete metadata, file not fully covered',
  },
  {
    expected: 'model_file_unreadable',
    exceptionMessage:
      'PytorchStreamReader failed reading zip archive: failed finding central directory',
  },
  {
    expected: 'model_file_unreadable',
    exceptionMessage:
      "Tensor 'model.layers.7.self_attn.q_proj.weight' extends past the end of the file.",
  },
  {
    expected: 'invalid_vae_input',
    exceptionMessage:
      'ERROR: VAE is invalid: None\n\nIf the VAE is from a checkpoint loader node your checkpoint does not contain a valid VAE model.',
  },
  {
    expected: 'invalid_clip_input',
    exceptionType: 'AttributeError',
    exceptionMessage: "'NoneType' object has no attribute 'tokenize'",
  },
  { expected: 'missing_model', exceptionMessage: 'IPAdapter model not found.' },
  {
    expected: 'missing_model',
    exceptionMessage: 'ClipVision model not found.',
  },
  {
    expected: 'content_blocked',
    exceptionMessage:
      "Gemini did not generate an image. Try rephrasing your prompt or changing the response modality to 'IMAGE+TEXT'.",
  },
  {
    expected: 'content_blocked',
    exceptionMessage:
      'API Error: Your request was rejected by the safety system. If you believe this is an error, contact us.',
  },
  {
    expected: 'model_incompatible',
    exceptionMessage: 'Cannot copy out of meta tensor; no data!',
  },
  {
    expected: 'model_incompatible',
    exceptionMessage:
      "Unexpected architecture type in GGUF file: 'qwen_image21'",
  },
  {
    expected: 'model_incompatible',
    exceptionMessage:
      'Error(s) in loading state_dict for T5:\n\tsize mismatch for shared.weight',
  },
  {
    expected: 'model_incompatible',
    exceptionMessage:
      'ERROR: Could not detect model type of: C:\\models\\a.ckpt',
  },
  {
    expected: 'tensor_shape_mismatch',
    exceptionMessage:
      'mat1 and mat2 shapes cannot be multiplied (512x2560 and 7680x3072)',
  },
  {
    expected: 'tensor_shape_mismatch',
    exceptionMessage:
      "shape '[1, 24, 1, 1, 24, 2, 42, 2]' is invalid for input of size 97920",
  },
  {
    expected: 'tensor_shape_mismatch',
    exceptionMessage:
      'The expanded size of the tensor (80) must match the existing size (160) at non-singleton dimension 4.',
  },
  {
    expected: 'tensor_shape_mismatch',
    exceptionMessage:
      'shape mismatch: value tensor of shape [405, 96] cannot be broadcast to indexing result of shape [1620, 96]',
  },
  {
    expected: 'tensor_shape_mismatch',
    exceptionMessage:
      'Given normalized_shape=[2560], expected input with shape [*, 2560], but got input of size[1, 77, 4096]',
  },
  {
    expected: 'tensor_shape_mismatch',
    exceptionMessage:
      'linear(): input and weight.T shapes cannot be multiplied (154x2048 and 768x320)',
  },
  {
    expected: 'tensor_shape_mismatch',
    exceptionMessage:
      'Expected weight to be of same shape as normalized_shape, but got weight of shape [136] and normalized_shape = [128]',
  },
  {
    expected: 'model_incompatible',
    exceptionMessage:
      'ERROR: controlnet file is invalid and does not contain a valid controlnet model.',
  },
  {
    expected: 'content_blocked',
    exceptionType: 'Exception',
    exceptionMessage:
      "API Error: The request was refused by the model's content policy. Retrying the same input will not succeed.",
  },
  {
    expected: 'content_blocked',
    exceptionType: 'Exception',
    exceptionMessage:
      'API Error: The request failed because the output image may contain sensitive information. Request id: 1',
  },
  {
    expected: 'content_blocked',
    exceptionType: 'Exception',
    exceptionMessage:
      'Polling aborted due to error: Task failed: {"asset_type": "Image", "error": {"code": "InputImageSensitiveContentDetected", "message": "The request failed because the input image may contain sensitive information."}}',
  },
  {
    expected: 'content_blocked',
    exceptionType: 'Exception',
    exceptionMessage:
      'The request failed because the output video may contain sensitive information.',
  },
  {
    expected: 'content_blocked',
    exceptionType: 'Exception',
    exceptionMessage:
      '视频生成失败：The request failed because the output audio may be related to copyright restrictions',
  },
  {
    expected: 'content_blocked',
    exceptionType: 'Exception',
    exceptionMessage:
      "The request failed because the input text 'content[0]' may contain sensitive information. Request id: 0217",
  },
  {
    expected: 'content_blocked',
    exceptionMessage:
      'seedream HTTP 400: {"error":{"code":"InputTextSensitiveContentDetected","message":"The request failed because the input text may contain sensitive information."}}',
  },
  {
    expected: 'content_blocked',
    exceptionMessage:
      'The request failed because the output audio may contain sensitive information.',
  },
  {
    expected: 'content_blocked',
    exceptionType: 'Exception',
    exceptionMessage:
      'The provider rejected the audio track this model generated for the video (possible copyright match). The video itself was fine. Turn off generate_audio to get a silent video, or adjust the prompt and try again.',
  },
  {
    expected: 'content_blocked',
    exceptionType: 'Exception',
    exceptionMessage:
      'Task failed: {"task": {"id": "1", "model": "MiniMax-H3", "status": "failed", "error": {"code": "1026", "message": "input new_sensitive, input text sensitive"}, "task_type": "generation"}}',
  },
  {
    expected: 'content_blocked',
    exceptionType: 'Exception',
    exceptionMessage:
      '{"task": {"id": "2", "model": "MiniMax-H3", "status": "failed", "error": {"code": "1027", "message": "output new_sensitive"}, "task_type": "generation"}}',
  },
  {
    expected: 'gpu_error',
    exceptionMessage:
      'CUDA error: no kernel image is available for execution on the device',
  },
  {
    expected: 'gpu_error',
    exceptionMessage:
      'CUDA error: HIPBLAS_STATUS_INVALID_VALUE when calling `hipblasLtMatmulAlgoGetHeuristic`',
  },
  {
    expected: 'gpu_error',
    exceptionMessage:
      'Trying to convert Float8_e4m3fn to the MPS backend but it does not have support for that dtype.',
  },
  {
    expected: 'disk_error',
    exceptionMessage: '[Errno 28] No space left on device',
  },
  {
    expected: 'file_not_found',
    exceptionMessage: "[Errno 2] No such file or directory: 'C:\\in\\a.png'",
  },
  {
    expected: 'missing_python_package',
    exceptionMessage: "No module named 'sageattention'",
  },
  {
    expected: 'network_error',
    exceptionMessage:
      "HTTPSConnectionPool(host='huggingface.co', port=443): Max retries exceeded with url: /x",
  },
  {
    expected: 'network_error',
    exceptionMessage:
      'Unable to connect to the API server due to local network issues. Please check your internet connection or proxy settings.',
  },
  {
    expected: 'network_error',
    exceptionType: 'comfy_api_nodes.util.common_exceptions.LocalNetworkError',
    exceptionMessage: 'Request to the API server did not complete',
  },
  {
    expected: 'node_code_error',
    exceptionMessage: "'NoneType' object has no attribute 'shape'",
  },
  {
    expected: 'node_code_error',
    exceptionMessage: 'too many values to unpack (expected 3)',
  },
  { expected: 'node_code_error', exceptionMessage: 'list index out of range' },
  {
    expected: 'node_code_error',
    exceptionType: 'KeyError',
    exceptionMessage: "'model.diffusion_model.input_blocks.0.0.weight'",
  },
]

describe('resolveRuntimeCatalogMatch local ComfyUI errors', () => {
  it.for(LOCAL_CORPUS)(
    'reads "$exceptionMessage" as $expected',
    ({ expected, exceptionMessage, exceptionType }) => {
      expect(
        resolveRuntimeCatalogMatch({
          exceptionType: exceptionType ?? 'RuntimeError',
          exceptionMessage,
        }),
      ).toEqual({ catalogId: expected, detailsFallback: exceptionMessage })
    },
  )

  it('reads a MiniMax polling refusal as blocked content', () => {
    expect(
      resolveRuntimeCatalogMatch({
        exceptionType: 'Exception',
        exceptionMessage:
          'Polling aborted due to error: Task failed: {"task": {"id": "3", "model": "MiniMax-H3", "status": "failed", "error": {"code": "1027", "message": "output new_sensitive"}, "task_type": "generation"}}',
      })?.catalogId,
    ).toBe('content_blocked')
  })

  it('does not read a missing audio input as blocked content', () => {
    expect(
      resolveRuntimeCatalogMatch({
        exceptionType: 'Exception',
        exceptionMessage:
          'PreviewAudio: input audio is None (source video may have no audio track).',
      })?.catalogId,
    ).not.toBe('content_blocked')
  })

  it('matches case-insensitively', () => {
    expect(
      resolveRuntimeCatalogMatch({
        exceptionType: 'RuntimeError',
        exceptionMessage: 'NO SPACE LEFT ON DEVICE',
      })?.catalogId,
    ).toBe('disk_error')
  })

  it.for([
    {
      case: 'system RAM exhaustion, which names no GPU',
      message: 'Unable to allocate 3.00 GiB for an array with shape (1, 2)',
    },
    { case: 'a one-off custom node message', message: 'Seed must be odd' },
  ])('leaves $case uncataloged', ({ message }) => {
    expect(
      resolveRuntimeCatalogMatch({
        exceptionType: 'Exception',
        exceptionMessage: message,
      }),
    ).toBeUndefined()
  })

  it('keeps cloud host memory kills on the server id', () => {
    expect(
      resolveRuntimeCatalogMatch({
        exceptionType: 'OOMError',
        exceptionMessage:
          'This workflow ran out of memory on the server. Try a shorter video, lower resolution or smaller batch.',
      })?.catalogId,
    ).toBe('server_out_of_memory')
  })
})
