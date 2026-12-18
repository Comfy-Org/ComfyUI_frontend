import { useTelemetry } from '@comfyorg/telemetry'
import type {
  MissingModelsAction,
  MissingModelsSurface
} from '@comfyorg/telemetry/types'

import { getQueuedExecutionSnapshot } from '@/platform/telemetry/utils/getExecutionContext'

function activeWorkflowAttribution() {
  try {
    const snapshot = getQueuedExecutionSnapshot()
    return {
      is_template: snapshot.is_template,
      ...(snapshot.workflow_name !== undefined && {
        workflow_name: snapshot.workflow_name
      }),
      ...(snapshot.search_id && { search_id: snapshot.search_id }),
      ...(snapshot.search_session_id && {
        search_session_id: snapshot.search_session_id
      })
    }
  } catch {
    return { is_template: false }
  }
}

export function getMissingModelsRunOnCloudAttribution() {
  const attribution = activeWorkflowAttribution()
  if (!attribution.workflow_name && !attribution.search_id) return {}
  return {
    ...(attribution.workflow_name !== undefined && {
      workflow_name: attribution.workflow_name,
      is_template: attribution.is_template
    }),
    ...(attribution.search_id && { search_id: attribution.search_id }),
    ...(attribution.search_session_id && {
      search_session_id: attribution.search_session_id
    })
  }
}

export function trackMissingModelsImpression(options: {
  surface: MissingModelsSurface
  missingModelCount: number
  downloadableCount: number
  gatedCount: number
}): void {
  if (options.missingModelCount <= 0) return
  const telemetry = useTelemetry()
  if (!telemetry) return

  telemetry.trackMissingModelsShown({
    surface: options.surface,
    missing_model_count: options.missingModelCount,
    downloadable_count: options.downloadableCount,
    gated_count: options.gatedCount,
    ...activeWorkflowAttribution()
  })
}

const KNOWN_MODEL_DIRECTORIES: ReadonlySet<string> = new Set([
  'checkpoints',
  'loras',
  'vae',
  'vae_approx',
  'controlnet',
  't2i_adapter',
  'clip',
  'clip_vision',
  'text_encoders',
  'diffusion_models',
  'unet',
  'upscale_models',
  'latent_upscale_models',
  'embeddings',
  'hypernetworks',
  'style_models',
  'gligen',
  'photomaker',
  'model_patches',
  'audio_encoders',
  'background_removal',
  'frame_interpolation',
  'geometry_estimation',
  'optical_flow',
  'detection',
  'sams',
  'sam2',
  'ipadapter',
  'animatediff_models',
  'animatediff_motion_lora',
  'configs',
  'diffusers',
  'classifiers',
  'ultralytics',
  'insightface',
  'facerestore_models',
  'inpaint',
  'onnx'
])

function sanitizeModelDirectory(
  directory: string | null | undefined
): string | undefined {
  if (!directory) return undefined
  return KNOWN_MODEL_DIRECTORIES.has(directory) ? directory : undefined
}

export function trackMissingModelsUserAction(options: {
  surface: MissingModelsSurface
  action: MissingModelsAction
  missingModelCount?: number
  modelDirectory?: string | null
  isGated?: boolean
}): void {
  const telemetry = useTelemetry()
  if (!telemetry) return

  const safeModelDirectory = sanitizeModelDirectory(options.modelDirectory)

  telemetry.trackMissingModelsAction({
    surface: options.surface,
    action: options.action,
    ...(options.missingModelCount !== undefined && {
      missing_model_count: options.missingModelCount
    }),
    ...(safeModelDirectory !== undefined && {
      model_directory: safeModelDirectory
    }),
    ...(options.isGated !== undefined && { is_gated: options.isGated }),
    ...activeWorkflowAttribution()
  })
}
