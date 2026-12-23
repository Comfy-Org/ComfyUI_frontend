import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { Asset } from '@comfyorg/ingest-types'

/**
 * Core-native asset shape: the ingest Asset plus the `loader_path` contract
 * field that `supports_model_type_tags` backends emit (see
 * `src/platform/assets/schemas/assetSchema.ts`).
 */
type CoreModelAsset = Asset & Pick<AssetItem, 'loader_path'>
function createModelAsset(
  overrides: Partial<Asset> = {},
): Asset & { hash?: string } {
  return {
    id: 'test-model-001',
    name: 'model.safetensors',
    hash: 'blake3:0000000000000000000000000000000000000000000000000000000000000000',
    size: 2_147_483_648,
    mime_type: 'application/octet-stream',
    tags: ['models', 'checkpoints'],
    can_modify: !overrides.is_immutable,
    created_at: '2025-01-15T10:00:00Z',
    updated_at: '2025-01-15T10:00:00Z',
    last_access_time: '2025-01-15T10:00:00Z',
    user_metadata: { base_model: 'sd15' },
    ...overrides,
  }
}

function createInputAsset(
  overrides: Partial<Asset> = {},
): Asset & { hash?: string } {
  return {
    id: 'test-input-001',
    name: 'input.png',
    hash: 'blake3:1111111111111111111111111111111111111111111111111111111111111111',
    size: 2_048_576,
    mime_type: 'image/png',
    tags: ['input'],
    can_modify: !overrides.is_immutable,
    created_at: '2025-03-01T09:00:00Z',
    updated_at: '2025-03-01T09:00:00Z',
    last_access_time: '2025-03-01T09:00:00Z',
    ...overrides,
  }
}

function createOutputAsset(
  overrides: Partial<Asset> = {},
): Asset & { hash?: string } {
  return {
    id: 'test-output-001',
    name: 'output_00001.png',
    hash: 'blake3:2222222222222222222222222222222222222222222222222222222222222222',
    size: 4_194_304,
    mime_type: 'image/png',
    tags: ['output'],
    can_modify: !overrides.is_immutable,
    created_at: '2025-03-10T12:00:00Z',
    updated_at: '2025-03-10T12:00:00Z',
    last_access_time: '2025-03-10T12:00:00Z',
    ...overrides,
  }
}
/**
 * A video generated through the Comfy Agent / cloud path: the assets API
 * only builds `preview_url`/`thumbnail_url` for images, so a video record
 * carries neither and the card must fall back to the file's own content URL.
 */
export const AGENT_VIDEO_ASSET: Asset = createOutputAsset({
  id: '11111111-1111-4111-a111-111111111111',
  name: 'agent_generated_video.mp4',
  job_id: '22222222-2222-4222-a222-222222222222',
  mime_type: 'video/mp4',
  size: 6_163,
  created_at: '2026-09-18T00:00:00.000Z',
  updated_at: '2026-09-18T00:00:00.000Z',
  last_access_time: '2026-09-18T00:00:00.000Z',
})

export const AGENT_AUDIO_ASSET: Asset = createOutputAsset({
  id: '33333333-3333-4333-a333-333333333333',
  hash: 'blake3:3333333333333333333333333333333333333333333333333333333333333333',
  name: 'agent_generated_audio.wav',
  mime_type: 'audio/wav',
  size: 24_044,
  created_at: '2026-09-18T00:00:00.000Z',
  updated_at: '2026-09-18T00:00:00.000Z',
  last_access_time: '2026-09-18T00:00:00.000Z',
})

const STALE_TEMP_FILENAME = 'ComfyUI_temp_thsmm_00001_.png'
export const STALE_TEMP_CARD_TEXT = STALE_TEMP_FILENAME.replace(/\.[^.]+$/, '')
export const STALE_TEMP_ASSET: Asset = createOutputAsset({
  id: '55555555-5555-4555-a555-555555555555',
  name: STALE_TEMP_FILENAME,
  job_id: '66666666-6666-4666-a666-666666666666',
  tags: ['output', 'temp'],
  size: 12_345,
  created_at: '2026-09-19T00:00:00.000Z',
  updated_at: '2026-09-19T00:00:00.000Z',
  last_access_time: '2026-09-19T00:00:00.000Z',
})

export const STABLE_CHECKPOINT: Asset = createModelAsset({
  id: 'test-checkpoint-001',
  name: 'sd_xl_base_1.0.safetensors',
  size: 6_938_078_208,
  tags: ['models', 'checkpoints'],
  user_metadata: {
    base_model: 'sdxl',
    description: 'Stable Diffusion XL Base 1.0',
  },
  created_at: '2025-01-15T10:30:00Z',
  updated_at: '2025-01-15T10:30:00Z',
})

export const UNSUPPORTED_QWEN_TTS: Asset = {
  ...STABLE_CHECKPOINT,
  id: 'test-qwen-tts-001',
  name: 'Qwen3-TTS-12Hz-0.6B-CustomVoice.safetensors',
  tags: ['models', 'qwen-tts/Qwen3-TTS-12Hz-0.6B-CustomVoice'],
}

export const STABLE_CHECKPOINT_2: Asset = createModelAsset({
  id: 'test-checkpoint-002',
  name: 'v1-5-pruned-emaonly.safetensors',
  size: 4_265_146_304,
  tags: ['models', 'checkpoints'],
  user_metadata: {
    base_model: 'sd15',
    description: 'Stable Diffusion 1.5 Pruned EMA-Only',
  },
  created_at: '2025-01-20T08:00:00Z',
  updated_at: '2025-01-20T08:00:00Z',
})

export const STABLE_LORA: Asset = createModelAsset({
  id: 'test-lora-001',
  name: 'detail_enhancer_v1.2.safetensors',
  size: 184_549_376,
  tags: ['models', 'loras'],
  user_metadata: {
    base_model: 'sdxl',
    description: 'Detail Enhancement LoRA',
  },
  created_at: '2025-02-20T14:00:00Z',
  updated_at: '2025-02-20T14:00:00Z',
})

function createCoreModelAsset(
  overrides: Partial<CoreModelAsset> = {},
): CoreModelAsset {
  return { ...createModelAsset(), ...overrides }
}

export const MODEL_TYPE_CHECKPOINT_NESTED: CoreModelAsset =
  createCoreModelAsset({
    id: 'mt-checkpoint-001',
    name: 'sd_xl_base_1.0.safetensors',
    tags: ['models', 'model_type:checkpoints'],
    loader_path: 'SDXL/sd_xl_base_1.0.safetensors',
    created_at: '2025-01-15T10:30:00Z',
    updated_at: '2025-01-15T10:30:00Z',
  })

export const MODEL_TYPE_CHECKPOINT_ROOT: CoreModelAsset = createCoreModelAsset({
  id: 'mt-checkpoint-002',
  name: 'v1-5-pruned-emaonly.safetensors',
  tags: ['models', 'model_type:checkpoints'],
  loader_path: 'v1-5-pruned-emaonly.safetensors',
  created_at: '2025-01-20T08:00:00Z',
  updated_at: '2025-01-20T08:00:00Z',
})

export const MODEL_TYPE_CHECKPOINT_GGUF: CoreModelAsset = createCoreModelAsset({
  id: 'mt-checkpoint-003',
  name: 'flux_quantized.gguf',
  tags: ['models', 'model_type:checkpoints'],
  loader_path: 'flux_quantized.gguf',
  created_at: '2025-02-01T09:00:00Z',
  updated_at: '2025-02-01T09:00:00Z',
})

export const MODEL_TYPE_CHECKPOINT_SCANNED: CoreModelAsset =
  createCoreModelAsset({
    id: 'mt-checkpoint-004',
    name: 'freshly_scanned.safetensors',
    tags: ['models', 'model_type:checkpoints'],
    loader_path: 'freshly_scanned.safetensors',
    created_at: '2025-02-10T09:00:00Z',
    updated_at: '2025-02-10T09:00:00Z',
  })

/** An orphan: tagged and categorized, but unloadable (`loader_path: null`). */
export const MODEL_TYPE_CHECKPOINT_ORPHAN: CoreModelAsset =
  createCoreModelAsset({
    id: 'mt-checkpoint-005',
    name: 'orphaned_checkpoint.safetensors',
    tags: ['models', 'model_type:checkpoints'],
    loader_path: null,
    created_at: '2025-02-15T09:00:00Z',
    updated_at: '2025-02-15T09:00:00Z',
  })

/**
 * The loader_path cutover window: a backend that already reports
 * `supports_model_type_tags` but whose loader_path writer has not run yet,
 * so walked assets carry the namespaced tag with no loader_path at all.
 */
export const MODEL_TYPE_CHECKPOINT_PRE_CUTOVER: CoreModelAsset =
  createCoreModelAsset({
    id: 'mt-checkpoint-006',
    name: 'pre_cutover_checkpoint.safetensors',
    tags: ['models', 'model_type:checkpoints'],
    created_at: '2025-02-18T09:00:00Z',
    updated_at: '2025-02-18T09:00:00Z',
  })

/**
 * A legacy bare-tagged asset (no `model_type:` prefix) that still carries a
 * `loader_path`, mimicking a `model_type:`-capable backend that has not
 * finished re-tagging every asset. Asset grouping must fall back to bare-tag
 * grouping for it instead of dropping it from the sidebar.
 */
export const MODEL_TYPE_CHECKPOINT_LEGACY_TAG: CoreModelAsset =
  createCoreModelAsset({
    id: 'mt-checkpoint-007',
    name: 'legacy_tagged_checkpoint.safetensors',
    tags: ['models', 'checkpoints'],
    loader_path: 'legacy_tagged_checkpoint.safetensors',
    created_at: '2025-02-22T09:00:00Z',
    updated_at: '2025-02-22T09:00:00Z',
  })

/**
 * An asset caught mid-migration: it already carries the authoritative
 * `model_type:checkpoints` tag alongside its pre-migration bare-tag twin
 * (`checkpoints`), plus an unrelated leftover bare tag (`loras`) that happens
 * to match another real folder. A `model_type:`-covered asset must group by
 * its `model_type:` tags alone, so it lands in `checkpoints` exactly once and
 * never cross-lists into `loras`.
 */
export const MODEL_TYPE_CHECKPOINT_MID_RETAG: CoreModelAsset =
  createCoreModelAsset({
    id: 'mt-checkpoint-008',
    name: 'mid_retag_checkpoint.safetensors',
    tags: ['models', 'model_type:checkpoints', 'checkpoints', 'loras'],
    loader_path: 'mid_retag_checkpoint.safetensors',
    created_at: '2025-02-23T09:00:00Z',
    updated_at: '2025-02-23T09:00:00Z',
  })

export const MODEL_TYPE_LORA: CoreModelAsset = createCoreModelAsset({
  id: 'mt-lora-001',
  name: 'detail_enhancer_v1.2.safetensors',
  tags: ['models', 'model_type:loras'],
  loader_path: 'detail_enhancer_v1.2.safetensors',
  created_at: '2025-02-20T14:00:00Z',
  updated_at: '2025-02-20T14:00:00Z',
})

export const MODEL_TYPE_LORA_README: CoreModelAsset = createCoreModelAsset({
  id: 'mt-lora-002',
  name: 'README.txt',
  mime_type: 'text/plain',
  size: 2_048,
  tags: ['models', 'model_type:loras'],
  loader_path: 'README.txt',
  created_at: '2025-02-20T14:00:00Z',
  updated_at: '2025-02-20T14:00:00Z',
})

export const STABLE_INPUT_IMAGE: Asset = createInputAsset({
  id: 'test-input-001',
  name: 'reference_photo.png',
  size: 2_048_576,
  mime_type: 'image/png',
  tags: ['input'],
  created_at: '2025-03-01T09:00:00Z',
  updated_at: '2025-03-01T09:00:00Z',
})

export const STABLE_OUTPUT: Asset = createOutputAsset({
  id: 'test-output-001',
  name: 'ComfyUI_00001_.png',
  size: 4_194_304,
  mime_type: 'image/png',
  tags: ['output'],
  created_at: '2025-03-10T12:00:00Z',
  updated_at: '2025-03-10T12:00:00Z',
})

const CHECKPOINT_NAMES = [
  'sd_xl_base_1.0.safetensors',
  'v1-5-pruned-emaonly.safetensors',
  'sd_xl_refiner_1.0.safetensors',
  'dreamshaper_8.safetensors',
  'realisticVision_v51.safetensors',
  'deliberate_v3.safetensors',
  'anything_v5.safetensors',
  'counterfeit_v3.safetensors',
  'revAnimated_v122.safetensors',
  'majicmixRealistic_v7.safetensors',
]

const LORA_NAMES = [
  'detail_enhancer_v1.2.safetensors',
  'add_detail_v2.safetensors',
  'epi_noiseoffset_v2.safetensors',
  'lcm_lora_sdxl.safetensors',
  'film_grain_v1.safetensors',
  'sharpness_fix_v2.safetensors',
  'better_hands_v1.safetensors',
  'smooth_skin_v3.safetensors',
  'color_pop_v1.safetensors',
  'bokeh_effect_v2.safetensors',
]

const INPUT_NAMES = [
  'reference_photo.png',
  'mask_layer.png',
  'clip_720p.mp4',
  'depth_map.png',
  'control_pose.png',
  'sketch_input.jpg',
  'inpainting_mask.png',
  'style_reference.png',
  'batch_001.png',
  'batch_002.png',
]

const EXTENSION_MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
}

function getMimeType(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? ''
  return EXTENSION_MIME_MAP[ext] ?? 'application/octet-stream'
}

/**
 * Generate N deterministic model assets of a given category.
 * Uses sequential IDs and fixed names for screenshot stability.
 */
export function generateModels(
  count: number,
  category: 'checkpoints' | 'loras' | 'vae' | 'embeddings' = 'checkpoints',
): Asset[] {
  const names = category === 'loras' ? LORA_NAMES : CHECKPOINT_NAMES
  return Array.from({ length: Math.min(count, names.length) }, (_, i) =>
    createModelAsset({
      id: `gen-${category}-${String(i + 1).padStart(3, '0')}`,
      name: names[i % names.length],
      size: 2_000_000_000 + i * 500_000_000,
      tags: ['models', category],
      user_metadata: { base_model: i % 2 === 0 ? 'sdxl' : 'sd15' },
      created_at: `2025-01-${String(15 + i).padStart(2, '0')}T10:00:00Z`,
      updated_at: `2025-01-${String(15 + i).padStart(2, '0')}T10:00:00Z`,
    }),
  )
}

/**
 * Generate N deterministic input file assets.
 */
export function generateInputFiles(count: number): Asset[] {
  return Array.from({ length: Math.min(count, INPUT_NAMES.length) }, (_, i) => {
    const name = INPUT_NAMES[i % INPUT_NAMES.length]
    return createInputAsset({
      id: `gen-input-${String(i + 1).padStart(3, '0')}`,
      name,
      size: 1_000_000 + i * 500_000,
      mime_type: getMimeType(name),
      tags: ['input'],
      created_at: `2025-03-${String(1 + i).padStart(2, '0')}T09:00:00Z`,
      updated_at: `2025-03-${String(1 + i).padStart(2, '0')}T09:00:00Z`,
    })
  })
}

/**
 * Generate N deterministic output assets.
 */
export function generateOutputAssets(count: number): Asset[] {
  return Array.from({ length: count }, (_, i) =>
    createOutputAsset({
      id: `gen-output-${String(i + 1).padStart(3, '0')}`,
      name: `ComfyUI_${String(i + 1).padStart(5, '0')}_.png`,
      size: 3_000_000 + i * 200_000,
      mime_type: 'image/png',
      tags: ['output'],
      created_at: `2025-03-10T${String((12 + Math.floor(i / 60)) % 24).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00Z`,
      updated_at: `2025-03-10T${String((12 + Math.floor(i / 60)) % 24).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00Z`,
    }),
  )
}

/**
 * Two outputs of one job, which the panel groups into a single card with the
 * second output behind the "See more outputs" stack.
 *
 * `unflattenOutputAssets` picks the LAST previewable asset in created-at order
 * as the card's representative, so `MULTI_OUTPUT_SECOND` is what the collapsed
 * card shows and `MULTI_OUTPUT_FIRST` is what expanding the stack reveals.
 * Names are short enough to survive `truncateFilename`'s 20-character rule, so
 * a test can anchor on the rendered filename.
 *
 * Exists for the nested-output drag path (PM-1157/PM-1158): a drag from a
 * nested row must carry that row's own output, not the representative's.
 */
export const MULTI_OUTPUT_JOB_ID = '77777777-7777-4777-a777-777777777777'

export const MULTI_OUTPUT_FIRST: Asset = createOutputAsset({
  id: '88888888-8888-4888-a888-888888888888',
  name: 'out_one.png',
  job_id: MULTI_OUTPUT_JOB_ID,
  mime_type: 'image/png',
  created_at: '2026-09-18T00:00:00.000Z',
  updated_at: '2026-09-18T00:00:00.000Z',
  last_access_time: '2026-09-18T00:00:00.000Z',
})

export const MULTI_OUTPUT_SECOND: Asset = createOutputAsset({
  id: '99999999-9999-4999-a999-999999999999',
  name: 'out_two.png',
  job_id: MULTI_OUTPUT_JOB_ID,
  mime_type: 'image/png',
  created_at: '2026-09-18T00:00:01.000Z',
  updated_at: '2026-09-18T00:00:01.000Z',
  last_access_time: '2026-09-18T00:00:01.000Z',
})

export const TEMP_STACK_JOB_ID = 'abababab-abab-4bab-abab-abababababab'

export const TEMP_STACK_SAVED: Asset = createOutputAsset({
  id: 'acacacac-acac-4cac-acac-acacacacacac',
  name: 'stack_saved.png',
  hash: 'blake3:acacacacacacacacacacacacacacacacacacacacacacacacacacacacacacacac',
  job_id: TEMP_STACK_JOB_ID,
  created_at: '2026-10-20T00:00:00.000Z',
  updated_at: '2026-10-20T00:00:00.000Z',
  last_access_time: '2026-10-20T00:00:00.000Z',
})

export const TEMP_STACK_PREVIEW: Asset = createOutputAsset({
  id: 'adadadad-adad-4dad-adad-adadadadadad',
  name: 'stack_temp.png',
  hash: 'blake3:adadadadadadadadadadadadadadadadadadadadadadadadadadadadadadadad',
  job_id: TEMP_STACK_JOB_ID,
  tags: ['output', 'temp'],
  created_at: '2026-10-20T00:00:01.000Z',
  updated_at: '2026-10-20T00:00:01.000Z',
  last_access_time: '2026-10-20T00:00:01.000Z',
})

export const SAME_NAME_JOB_ID = 'c0c0c0c0-c0c0-40c0-a0c0-c0c0c0c0c0c0'
export const SAME_NAME_FILENAME = 'twin_00001_.png'

export const SAME_NAME_SAVED: Asset = createOutputAsset({
  id: 'c1c1c1c1-c1c1-41c1-a1c1-c1c1c1c1c1c1',
  name: SAME_NAME_FILENAME,
  hash: 'blake3:c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1',
  job_id: SAME_NAME_JOB_ID,
  created_at: '2026-10-25T00:00:00.000Z',
  updated_at: '2026-10-25T00:00:00.000Z',
  last_access_time: '2026-10-25T00:00:00.000Z',
})

export const SAME_NAME_PREVIEW: Asset = createOutputAsset({
  id: 'c2c2c2c2-c2c2-42c2-a2c2-c2c2c2c2c2c2',
  name: SAME_NAME_FILENAME,
  hash: 'blake3:c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2',
  job_id: SAME_NAME_JOB_ID,
  tags: ['output', 'temp'],
  created_at: '2026-10-25T00:00:01.000Z',
  updated_at: '2026-10-25T00:00:01.000Z',
  last_access_time: '2026-10-25T00:00:01.000Z',
})

export const FLAT_TEMP_ASSET: Asset = createOutputAsset({
  id: 'aeaeaeae-aeae-4eae-aeae-aeaeaeaeaeae',
  name: 'flat_temp.png',
  hash: 'blake3:aeaeaeaeaeaeaeaeaeaeaeaeaeaeaeaeaeaeaeaeaeaeaeaeaeaeaeaeaeaeaeae',
  tags: ['output', 'temp'],
  created_at: '2026-10-21T00:00:00.000Z',
  updated_at: '2026-10-21T00:00:00.000Z',
  last_access_time: '2026-10-21T00:00:00.000Z',
})

export const TEMP_FOLDER_JOB_ID = 'afafafaf-afaf-4faf-afaf-afafafafafaf'

export const TEMP_FOLDER_SAVED: Asset = createOutputAsset({
  id: 'b0b0b0b0-b0b0-40b0-b0b0-b0b0b0b0b0b0',
  name: 'folder_saved.png',
  hash: 'blake3:b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0',
  job_id: TEMP_FOLDER_JOB_ID,
  created_at: '2026-10-22T00:00:00.000Z',
  updated_at: '2026-10-22T00:00:00.000Z',
  last_access_time: '2026-10-22T00:00:00.000Z',
})

/** Names its folder only in `user_metadata.subfolder`; the job is the top-level `job_id`. */
export const TEMP_FOLDER_PREVIEW: Asset = createOutputAsset({
  id: 'b1b1b1b1-b1b1-41b1-b1b1-b1b1b1b1b1b1',
  name: 'folder_temp.png',
  hash: 'blake3:b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1',
  job_id: TEMP_FOLDER_JOB_ID,
  tags: ['output', 'temp'],
  user_metadata: { subfolder: 'previews' },
  created_at: '2026-10-22T00:00:01.000Z',
  updated_at: '2026-10-22T00:00:01.000Z',
  last_access_time: '2026-10-22T00:00:01.000Z',
})

/** Names its folder only in `user_metadata.subfolder`; the job is the top-level `job_id`. */
export const TEMP_FOLDER_SINGLE: Asset = createOutputAsset({
  id: 'b2b2b2b2-b2b2-42b2-b2b2-b2b2b2b2b2b2',
  name: 'single_temp.png',
  hash: 'blake3:b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2',
  job_id: 'b3b3b3b3-b3b3-43b3-b3b3-b3b3b3b3b3b3',
  tags: ['output', 'temp'],
  user_metadata: { subfolder: 'previews' },
  created_at: '2026-10-23T00:00:00.000Z',
  updated_at: '2026-10-23T00:00:00.000Z',
  last_access_time: '2026-10-23T00:00:00.000Z',
})

/** No job; names its folder only in `user_metadata.subfolder`. */
export const FLAT_FOLDER_TEMP_ASSET: Asset = createOutputAsset({
  id: 'b5b5b5b5-b5b5-45b5-b5b5-b5b5b5b5b5b5',
  name: 'flat_folder.png',
  hash: 'blake3:b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5',
  tags: ['output', 'temp'],
  user_metadata: { subfolder: 'previews' },
  created_at: '2026-10-24T00:00:00.000Z',
  updated_at: '2026-10-24T00:00:00.000Z',
  last_access_time: '2026-10-24T00:00:00.000Z',
})

/** A minimal listed asset with a fresh timestamp and an `/api/view` preview. */
export function createListedAsset(
  id: string,
  name: string,
  tags: string[],
): Asset {
  const createdAt = new Date().toISOString()
  return {
    id,
    name,
    tags,
    can_modify: true,
    preview_url: `/api/view?filename=${name}&type=input`,
    created_at: createdAt,
    updated_at: createdAt,
  }
}
