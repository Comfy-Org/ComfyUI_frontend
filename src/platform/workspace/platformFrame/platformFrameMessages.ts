import type {
  BuilderCompatibility,
  BuilderGuidance,
} from '@comfyorg/telemetry/types'

export interface BuilderState {
  type: 'builder-state'
  sessionId: string
  compatibility: BuilderCompatibility
  guidance: BuilderGuidance
  acted: boolean
  continued: boolean
}

export type FrameMessage =
  | BuilderState
  | { type: 'ready'; signedIn: false }
  | { type: 'ready'; signedIn: true; userId: string | null }
  | { type: 'token-wanted'; userId: string }
  | { type: 'step-shown'; step: 'models' }
  | { type: 'content-height'; height: number | null }
  | { type: 'limit-shown'; shown: boolean }
  | { type: 'dismiss' }
  | { type: 'escape' }
  | {
      type: 'build-started'
      kind: 'new' | 'update'
      buildId: string
      releaseId: string
      version: number
      deploymentId: string
      deploymentName: string
      buildName?: string
      models?: string[]
    }
  | {
      type: 'build-progress'
      releaseId: string
      step: number
      of: number
      label: string
    }
  | { type: 'build-failed'; releaseId: string; reason: string }
  | { type: 'deploy-sent'; releaseId: string; deploymentId: string }
  | { type: 'deployment-ready'; deploymentId: string; releaseId: string }
  | {
      type: 'deploy-failed'
      deploymentId: string
      releaseId: string
      reason: string
    }
  | { type: 'starter-credit'; releaseId: string; offer: unknown }

export interface HandedWorkflow {
  filename: string
  workflow: unknown
}

export type EditorMessage =
  | ({ type: 'workflow'; nonce: string } & HandedWorkflow)
  | { type: 'sign-in-token'; token: string }

type Fields = Record<string, unknown>

function isRecord(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function strings(data: Fields, ...keys: string[]): boolean {
  return keys.every((key) => typeof data[key] === 'string')
}

function counts(data: Fields, ...keys: string[]): boolean {
  return keys.every(
    (key) => typeof data[key] === 'number' && Number.isFinite(data[key]),
  )
}

function readReady(data: Fields): FrameMessage | null {
  if (data.signedIn === false) return { type: 'ready', signedIn: false }
  if (data.signedIn !== true) return null
  const userId = data.userId
  if (userId !== null && typeof userId !== 'string') return null
  return { type: 'ready', signedIn: true, userId }
}

function namedBuild(buildName: unknown): { buildName?: string } {
  const trimmed = typeof buildName === 'string' ? buildName.trim() : ''
  return trimmed ? { buildName: trimmed } : {}
}

function namedModels(models: unknown): { models?: string[] } {
  if (!Array.isArray(models)) return {}
  const names = [
    ...new Set(
      models
        .filter((name): name is string => typeof name === 'string')
        .map((name) => name.trim())
        .filter(Boolean),
    ),
  ]
  return names.length > 0 ? { models: names } : {}
}

function readBuildStarted(data: Fields): FrameMessage | null {
  const kind = data.kind
  if (kind !== 'new' && kind !== 'update') return null
  if (
    !strings(data, 'buildId', 'releaseId', 'deploymentId', 'deploymentName') ||
    !counts(data, 'version')
  )
    return null
  return {
    type: 'build-started',
    kind,
    buildId: String(data.buildId),
    releaseId: String(data.releaseId),
    version: Number(data.version),
    deploymentId: String(data.deploymentId),
    deploymentName: String(data.deploymentName),
    ...namedBuild(data.buildName),
    ...namedModels(data.models),
  }
}

function readContentHeight(data: Fields): FrameMessage | null {
  const height = data.height
  if (height === null) return { type: 'content-height', height }
  if (!counts(data, 'height') || Number(height) <= 0) return null
  return { type: 'content-height', height: Number(height) }
}

function readBuildProgress(data: Fields): FrameMessage | null {
  if (!strings(data, 'releaseId', 'label') || !counts(data, 'step', 'of'))
    return null
  return {
    type: 'build-progress',
    releaseId: String(data.releaseId),
    step: Number(data.step),
    of: Number(data.of),
    label: String(data.label),
  }
}

function readRelease(data: Fields): FrameMessage | null {
  const type = data.type
  if (type === 'build-failed') {
    if (!strings(data, 'releaseId', 'reason')) return null
    return {
      type,
      releaseId: String(data.releaseId),
      reason: String(data.reason),
    }
  }
  if (!strings(data, 'releaseId', 'deploymentId')) return null
  const releaseId = String(data.releaseId)
  const deploymentId = String(data.deploymentId)
  if (type === 'deploy-failed') {
    if (!strings(data, 'reason')) return null
    return { type, releaseId, deploymentId, reason: String(data.reason) }
  }
  if (type === 'deploy-sent' || type === 'deployment-ready')
    return { type, releaseId, deploymentId }
  return null
}

function isFrameValue<const T extends string>(
  value: unknown,
  ...choices: T[]
): value is T {
  return choices.some((choice) => choice === value)
}

function readBuilderState(data: Fields): BuilderState | null {
  const { sessionId, compatibility, guidance, acted, continued } = data
  if (
    typeof sessionId !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
      sessionId,
    )
  )
    return null
  if (
    !isFrameValue(compatibility, 'empty', 'supported', 'unsupported', 'unknown')
  )
    return null
  if (!isFrameValue(guidance, 'empty', 'cloud', 'none')) return null
  if (typeof acted !== 'boolean' || typeof continued !== 'boolean') return null
  return {
    type: 'builder-state',
    sessionId,
    compatibility,
    guidance,
    acted,
    continued,
  }
}

export function readFrameMessage(data: unknown): FrameMessage | null {
  if (!isRecord(data)) return null
  switch (data.type) {
    case 'builder-state':
      return readBuilderState(data)
    case 'ready':
      return readReady(data)
    case 'token-wanted':
      return strings(data, 'userId')
        ? { type: 'token-wanted', userId: String(data.userId) }
        : null
    case 'step-shown':
      return data.step === 'models'
        ? { type: 'step-shown', step: 'models' }
        : null
    case 'content-height':
      return readContentHeight(data)
    case 'limit-shown':
      return typeof data.shown === 'boolean'
        ? { type: 'limit-shown', shown: data.shown }
        : null
    case 'dismiss':
      return { type: 'dismiss' }
    case 'escape':
      return { type: 'escape' }
    case 'build-started':
      return readBuildStarted(data)
    case 'build-progress':
      return readBuildProgress(data)
    case 'starter-credit':
      return strings(data, 'releaseId')
        ? {
            type: 'starter-credit',
            releaseId: String(data.releaseId),
            offer: data.offer,
          }
        : null
    default:
      return readRelease(data)
  }
}
