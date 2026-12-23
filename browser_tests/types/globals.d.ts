import '@/types'
import type { RawPromptEvent } from '@e2e/fixtures/customNode/promptEventScope'
import type { App } from 'vue'

import type { LGraph } from '@/lib/litegraph/src/LGraph'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { LiteGraphGlobal } from '@/lib/litegraph/src/LiteGraphGlobal'
import type { ComfyApp } from '@/scripts/app'
import type { useWorkspaceStore } from '@/stores/workspaceStore'
import type { ExtensionManager } from '@/types/extensionTypes'

/**
 * Helper type for accessing nodes by ID in browser tests.
 * Provides typed access to graph internals without requiring `any`.
 */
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

    // Test-specific globals used for assertions
    foo?: boolean
    TestCommand?: boolean
    changeCount?: number
    widgetValue?: unknown
    value?: unknown
    __portalOpens?: string[]
    __commandExecutionCounts?: Record<string, number>
    __cnEvents?: RawPromptEvent[]
    __cnPairCursor?: string
    __cnSelfCheckTimer?: ReturnType<typeof setInterval>
    __cnTapInstalled?: boolean
    __graphReadyHeartbeat?: boolean
    __seededServerFlags?: Record<string, unknown>
    __perfFrameState?: PerfFrameState
    __perfLongtaskState?: PerfLongtaskState
    __legacyGraphInstancePatches?: LegacyGraphInstancePatches
    __ecosystemSimulacra?: EcosystemSimulacra
    __captureHostTelemetry?: (captured: {
      event: string
      properties: Record<string, unknown>
    }) => Promise<void>
    /**
     * Pushes a host auth state change through the mocked Desktop bridge.
     * @see browser_tests/fixtures/hostSessionPartnerNodeFixture.ts
     */
    __pushHostAuthState?: (next: { status: 'signed_out' }) => unknown
    __captureHostErrorReport?: (captured: {
      message: string
      stack?: string
      properties: Record<string, unknown>
    }) => Promise<void>

    // Feature flags test globals
    __capturedMessages?: CapturedMessages
    __appReadiness?: AppReadiness

    /**
     * WebSocket store used by test fixtures for mocking WebSocket connections.
     * @see browser_tests/fixtures/ws.ts
     */
    __ws__?: Record<string, WebSocket>

    /**
     * Node ids observed at two moments of a workflow tab return: right after
     * the canvas was rebuilt from the tab's snapshot, and every node removed
     * from the live graph since the observer was installed.
     * @see browser_tests/tests/agent/agentHumanAddTabSwitch.spec.ts
     */
    __tabSwitchLens?: TabSwitchLens
    /**
     * Gate installed by `holdNextGraphLoad`.
     * @see browser_tests/fixtures/agentTabChatTransitionsFixture.ts
     */
    __heldGraphLoad?: HeldGraphLoad
    /**
     * Every `data-node-id` the DOM has mounted since the recorder was
     * installed, so a test can tell "the node was rendered and then removed"
     * apart from "the node was never rendered".
     * @see browser_tests/tests/agent/agentClearedWorkflowStaysCleared.spec.ts
     */
    __mountedNodeIds?: Set<string>

    __mountedNodeObserver?: MutationObserver
    __agentRecoveryGraph?: LGraph
  }

  const app: ComfyApp | undefined
  const graph: LGraph | undefined
  const LiteGraph: LiteGraphGlobal | undefined
}

/**
 * Internal store type for browser test access.
 * Used to access properties not exposed via the public ExtensionManager interface.
 *
 * @example
 * ```ts
 * await page.evaluate(() => {
 *   ;(window.app!.extensionManager as WorkspaceStore).workflow.syncWorkflows()
 * })
 * ```
 */
export type WorkspaceStore = ReturnType<typeof useWorkspaceStore> &
  ExtensionManager
