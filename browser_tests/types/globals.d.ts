import '@/types'

import type { LGraph } from '@/lib/litegraph/src/LGraph'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { LiteGraphGlobal } from '@/lib/litegraph/src/LiteGraphGlobal'
import type { ComfyApp } from '@/scripts/app'
import type { useWorkspaceStore } from '@/stores/workspaceStore'
import type { ExtensionManager } from '@/types/extensionTypes'
import type { App } from 'vue'

export interface TestGraphAccess {
  _nodes_by_id: Partial<Record<string, LGraphNode>>
}

interface AppReadiness {
  featureFlagsReceived: boolean
  apiInitialized: boolean
  appInitialized: boolean
}

export interface TabSwitchLens {
  afterLoad: string[][]
  removed: string[]
}

export interface HeldGraphLoad {
  reached: boolean
  release: () => void
  abortedLoads: string[]
}

export interface LegacyGraphInstancePatches {
  bootOnNodeAdded: string[]
  overwriteOnNodeRemoved: string[]
  configure: number
  serialize: number
  clear: number
  beforeChange: number
  afterChange: number
  add: string[]
  remove: string[]
  stackedAfterChange: string[]
  safeOnNodeAdded: string[]
}

interface EcosystemSimulacraLifecycleEntry {
  hook: string
  configured: string | null
  active: string
}

export interface EcosystemSimulacra {
  lifecycle: EcosystemSimulacraLifecycleEntry[]
  registry: { graph: string; nodes: string[] } | null
  promptExecuted: string[]
  executed: string[]
  added: string[]
  removed: string[]
  timerErrors: string[]
  navigation: { groups: unknown[] }
  timersHeld: () => number
  releaseTimers: () => void
}

interface CapturedMessages {
  clientFeatureFlags: { type: string; data: Record<string, unknown> } | null
  serverFeatureFlags: Record<string, unknown> | null
}

interface PerfFrameState {
  frameRequestId: number
  lastTimestamp: number | null
  durationsMs: number[]
}

interface PerfLongtaskState {
  observer: PerformanceObserver
  tbtMs: number
}

declare global {
  interface HTMLElement {
    __vue_app__?: App
  }

  interface Window {
    app?: ComfyApp
    graph?: LGraph
    LiteGraph?: LiteGraphGlobal

    foo?: boolean
    TestCommand?: boolean
    changeCount?: number
    widgetValue?: unknown
    __commandExecutionCounts?: Record<string, number>
    __seededServerFlags?: Record<string, unknown>
    __perfFrameState?: PerfFrameState
    __perfLongtaskState?: PerfLongtaskState
    __legacyGraphInstancePatches?: LegacyGraphInstancePatches
    __ecosystemSimulacra?: EcosystemSimulacra
    __captureHostTelemetry?: (captured: {
      event: string
      properties: Record<string, unknown>
    }) => Promise<void>
    __pushHostAuthState?: (next: { status: 'signed_out' }) => unknown
    __captureHostErrorReport?: (captured: {
      message: string
      stack?: string
      properties: Record<string, unknown>
    }) => Promise<void>

    __capturedMessages?: CapturedMessages
    __appReadiness?: AppReadiness

    __ws__?: Record<string, WebSocket>

    __tabSwitchLens?: TabSwitchLens
    __heldGraphLoad?: HeldGraphLoad
    __mountedNodeIds?: Set<string>

    __mountedNodeObserver?: MutationObserver
    __agentRecoveryGraph?: LGraph
  }

  const app: ComfyApp | undefined
  const graph: LGraph | undefined
  const LiteGraph: LiteGraphGlobal | undefined
}

export type WorkspaceStore = ReturnType<typeof useWorkspaceStore> &
  ExtensionManager
