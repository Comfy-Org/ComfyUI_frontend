import type { components } from '@/types/comfyRegistryTypes'

export type Node = components['schemas']['Node']

export type ConflictType =
  | 'comfyui_version'
  | 'frontend_version'
  | 'import_failed'
  | 'os'
  | 'accelerator'
  | 'banned'
  | 'pending'

export interface NodeRequirements extends Node {
  installed_version: string
  is_enabled: boolean
  is_banned: boolean
  is_pending: boolean
  version_status?: string
}

export interface SystemEnvironment {
  comfyui_version?: string
  frontend_version?: string
  os?: string
  accelerator?: string
}

export interface ConflictDetectionResult {
  package_id: string
  package_name: string
  has_conflict: boolean
  conflicts: ConflictDetail[]
  is_compatible: boolean
}

export interface ConflictDetail {
  type: ConflictType
  current_value: string
  required_value: string
}

export interface ConflictDetectionResponse {
  success: boolean
  error_message?: string
  results: ConflictDetectionResult[]
  detected_system_environment?: Partial<SystemEnvironment>
}

interface ImportFailureDetail {
  error?: string
  traceback?: string
}

export type ImportFailureMap = Record<string, ImportFailureDetail | null>
