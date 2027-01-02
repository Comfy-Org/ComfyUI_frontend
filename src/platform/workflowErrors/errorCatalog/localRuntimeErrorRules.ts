import {
  CONTENT_BLOCKED_CATALOG_ID,
  DISK_ERROR_CATALOG_ID,
  FILE_NOT_FOUND_CATALOG_ID,
  GPU_ERROR_CATALOG_ID,
  IMAGE_ALPHA_CHANNEL_CATALOG_ID,
  INVALID_CLIP_INPUT_CATALOG_ID,
  INVALID_VAE_INPUT_CATALOG_ID,
  MISSING_MODEL_CATALOG_ID,
  MISSING_PYTHON_PACKAGE_CATALOG_ID,
  MODEL_COMPILER_ERROR_CATALOG_ID,
  MODEL_FILE_UNREADABLE_CATALOG_ID,
  MODEL_INCOMPATIBLE_CATALOG_ID,
  NETWORK_ERROR_CATALOG_ID,
  NODE_CODE_ERROR_CATALOG_ID,
  OUT_OF_MEMORY_CATALOG_ID,
  RUN_CANCELED_CATALOG_ID,
  RUN_STOPPED_BY_NODE_CATALOG_ID,
  TENSOR_SHAPE_MISMATCH_CATALOG_ID,
} from './catalogIds'

// Rules for errors raised inside a local ComfyUI process (Desktop and
// self-hosted). Unlike the cloud messages in runtimeErrorMatcher.ts, these come
// from torch, Python and custom nodes, so wording varies by version: match
// case-insensitively on the stable fragment. Add a rule by how many people hit
// a message, not how many runs. Order matters: the first match wins.
interface LocalRuntimeRule {
  catalogId: string
  patterns?: RegExp[]
  exceptionTypes?: string[]
}

const LOCAL_RUNTIME_RULES: LocalRuntimeRule[] = [
  {
    // Not failures: the user stopped the run, or a custom node ended it.
    catalogId: RUN_CANCELED_CATALOG_ID,
    patterns: [
      /^task cancelled\b/i,
      /^upload cancelled\b/i,
      /\bselection was cancelled by user\b/i,
      /\bpicker cancelled\b/i,
      /\binterrupted by user\b/i,
      /\bcancelled from live queue\b/i,
    ],
  },
  {
    catalogId: RUN_STOPPED_BY_NODE_CATALOG_ID,
    patterns: [
      /\bbatch complete\b/i,
      /\ball csv rows completed\b/i,
      /\bno more rows in the csv\b/i,
      /\bno more files to process\b/i,
      /\bimages processed\. done!/i,
    ],
  },
  {
    // comfy-aimdo's compile step failing, not memory full: "reduce and run
    // again" would be the wrong advice.
    catalogId: MODEL_COMPILER_ERROR_CATALOG_ID,
    patterns: [/\baimdo memory compile error\b/i],
  },
  {
    catalogId: OUT_OF_MEMORY_CATALOG_ID,
    patterns: [
      /\bMPS backend out of memory\b/i,
      /\bHIP out of memory\b/i,
      /\bhipErrorOutOfMemory\b/i,
      /\bHIP kernel launch failed: out of memory\b/i,
      /\ballocation on device \d+ would exceed allowed memory\b/i,
    ],
  },
  {
    // Corrupt or half-downloaded model files.
    catalogId: MODEL_FILE_UNREADABLE_CATALOG_ID,
    patterns: [
      /\bsafetensors header is (too large|incomplete)\b/i,
      /\berror while deserializing header\b/i,
      /\bextends past the end of the file\b/i,
      /\bPytorchStreamReader failed reading zip archive\b/i,
      /\bis not a loadable checkpoint\b/i,
      /\binvalid load key\b/i,
      /\bhostbuf_file_reader_read failed\b/i,
      /\bHostBuffer\.read_file_slice failed\b/i,
    ],
  },
  {
    catalogId: INVALID_VAE_INPUT_CATALOG_ID,
    patterns: [/^ERROR: VAE is invalid: None\b/i],
  },
  {
    // CLIP text encoders handed no CLIP model.
    catalogId: INVALID_CLIP_INPUT_CATALOG_ID,
    patterns: [/^'NoneType' object has no attribute 'tokenize'/i],
  },
  {
    // Runtime loaders such as "IPAdapter model not found."
    catalogId: MISSING_MODEL_CATALOG_ID,
    patterns: [/^[\w .-]{1,40} model not found\.?\s*$/i],
  },
  {
    catalogId: CONTENT_BLOCKED_CATALOG_ID,
    patterns: [
      /\bdid not generate an image\b/i,
      /\brejected by the safety system\b/i,
      /\bcontent-moderated\b/i,
      /\bblocked the request\. reason: safety\b/i,
      /\bfailed safety check\b/i,
      /\bcontent safety filter\b/i,
      /\brefused by the model's content policy\b/i,
      /\b(?:input|output) (?:image|video|audio|text(?: '[^']{1,40}')?) may contain sensitive information\b/i,
      /\bmay be related to copyright restrictions\b/i,
      /\brejected the audio track\b/i,
      /\b(?:input|output) new_sensitive\b/i,
    ],
  },
  {
    catalogId: MODEL_INCOMPATIBLE_CATALOG_ID,
    patterns: [
      /\berror\(s\) in loading state_dict\b/i,
      /\bcould not detect model type\b/i,
      /\bunknown model architecture\b/i,
      /\bcannot copy out of meta tensor\b/i,
      /\barchitecture type in GGUF file\b/i,
      /\bmixing scaled FP8 with GGUF\b/i,
      /\bcontrolnet file is invalid\b/i,
    ],
  },
  {
    catalogId: IMAGE_ALPHA_CHANNEL_CATALOG_ID,
    patterns: [/^Unexpected numpy array shape (`?)\(\d+,\s*\d+,\s*4\)\1$/i],
  },
  {
    // Usually models from different families mixed in one graph.
    catalogId: TENSOR_SHAPE_MISMATCH_CATALOG_ID,
    patterns: [
      /\bshapes cannot be multiplied\b/i,
      /\bbut got input of size\b/i,
      /\bto be of same shape as normalized_shape\b/i,
      /\bmust match the size of tensor\b/i,
      /\bis invalid for input of size\b/i,
      /\bexpanded size of the tensor\b/i,
      /\bcannot be broadcast\b/i,
      /\bnot broadcastable\b/i,
      /\bexpected size for first two dimensions\b/i,
      /\bexpected .{1,80} to have \d+ channels\b/i,
      /\bexpects conditioning with\b/i,
    ],
  },
  {
    // GPU and driver errors other than running out of memory.
    catalogId: GPU_ERROR_CATALOG_ID,
    patterns: [
      /\bCUDA error\b/i,
      /\bHIP error\b/i,
      /\b(cuda|hip)Error\w+/i,
      /\bdevice-side assert/i,
      /\bAcceleratorError\b/i,
      /\b(HIP|CU)BLAS_STATUS_/i,
      /\bno kernel image is available\b/i,
      /\bto the MPS backend but it does not have support\b/i,
    ],
  },
  {
    catalogId: DISK_ERROR_CATALOG_ID,
    patterns: [
      /\bno space left on device\b/i,
      /\[Errno 28\]/i,
      /\bnot enough space on the disk\b/i,
    ],
  },
  {
    catalogId: FILE_NOT_FOUND_CATALOG_ID,
    exceptionTypes: ['FileNotFoundError'],
    patterns: [
      /\[Errno 2\] No such file or directory\b/i,
      /\[WinError [23]\]/i,
    ],
  },
  {
    catalogId: MISSING_PYTHON_PACKAGE_CATALOG_ID,
    exceptionTypes: ['ModuleNotFoundError'],
    patterns: [/\bNo module named ['"]/i],
  },
  {
    catalogId: NETWORK_ERROR_CATALOG_ID,
    exceptionTypes: [
      'requests.exceptions.ConnectionError',
      'requests.exceptions.SSLError',
      'requests.exceptions.ConnectTimeout',
      'requests.exceptions.ReadTimeout',
      'urllib3.exceptions.MaxRetryError',
      'comfy_api_nodes.util.common_exceptions.LocalNetworkError',
    ],
    patterns: [
      /\bconnection (refused|reset|aborted)\b/i,
      /\bmax retries exceeded\b/i,
      /\bread timed out\b/i,
      /\bcertificate verify failed\b/i,
      /\bgetaddrinfo failed\b/i,
      /\btemporary failure in name resolution\b/i,
      /\bdue to local network issues\b/i,
    ],
  },
  {
    // Last resort: a Python bug inside a node with no clear user fix. The
    // dialog names the node so the user knows which pack to report.
    catalogId: NODE_CODE_ERROR_CATALOG_ID,
    exceptionTypes: [
      'TypeError',
      'IndexError',
      'KeyError',
      'AttributeError',
      'NameError',
      'UnboundLocalError',
      'ZeroDivisionError',
      'NotImplementedError',
    ],
    patterns: [
      /^'NoneType' object\b/i,
      /^object of type 'NoneType'/i,
      /^(list|tuple|string) index out of range\b/i,
      /^(too many|not enough) values to unpack\b/i,
      /\bmissing \d+ required positional argument/i,
    ],
  },
]

export function resolveLocalRuntimeCatalogId(
  exceptionType: string,
  message: string,
): string | undefined {
  for (const rule of LOCAL_RUNTIME_RULES) {
    if (rule.exceptionTypes?.includes(exceptionType)) return rule.catalogId
    if (rule.patterns?.some((pattern) => pattern.test(message)))
      return rule.catalogId
  }
  return undefined
}
