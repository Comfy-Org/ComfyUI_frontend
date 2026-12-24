import type { CursorMotionName } from '@/renderer/extensions/agentEdits/agentCursorMotion'

export type EditOp =
  | {
      kind: 'addNode'
      id: number
      type: string
      pos: [number, number]
      size?: [number, number]
    }
  | { kind: 'removeNode'; nodeId: number }
  | { kind: 'setWidget'; nodeId: number; name: string; value: string | number }
  | {
      kind: 'connect'
      from: number
      output: number
      to: number
      input: string
    }

export interface RunProgress {
  nodeId: string
  nodeTitle: string
  nodeType: string
  step?: number
  steps?: number
  startedAt: number
}

export type RunResult =
  | { outcome: 'finished'; seconds: number; image?: string }
  | { outcome: 'stopped' }
  | { outcome: 'refused'; errors: number }

export type AssistantId = 'claude' | 'codex'
export type NodeButtonTarget = 'comfy' | AssistantId
export type WidgetValue = string | number | null

/** What "Do it for me" copies with "Copy for assistant". */
export type CopySource =
  | { kind: 'workflow'; workflow: string }
  | { kind: 'errors' }

/** How ComfyUI looks when a scenario starts. The first workflow is in front. */
export interface ScenarioSetup {
  open: string[]
  lastRun?: 'failed' | 'finished'
  /** How each run's image looks, in order. */
  images?: ('dark' | 'normal')[]
  connected?: AssistantId[]
  loadsSlowly?: boolean
  showsNodeButton?: boolean
}

export interface BridgeEvents {
  /** The person turned editing off (this also stops it) or on in ComfyUI. */
  editingAllowed: boolean
}

/** What the mock assistant and the demo controls can do in ComfyUI. */
export interface ComfyBridge {
  prepare(setup: ScenarioSetup): Promise<void>
  /** Starts one undo step. False when editing is turned off in ComfyUI. */
  beginRequest(workflow: string): boolean
  edit(workflow: string, ops: EditOp[]): void
  endRequest(): void
  /** Opens the workflow at the node. ComfyUI says so if the node is gone. */
  showNode(workflow: string, nodeId: number, label?: string): Promise<void>
  selectedNodes(workflow: string): { nodeId: number; title: string }[]
  widgetValue(workflow: string, nodeId: number, name: string): WidgetValue
  nodeTitle(workflow: string, nodeId: number): string | null
  undoSteps(workflow: string): number
  run(workflow: string): Promise<RunResult>
  /** Follows the run that is going, whoever started it. */
  followRun(): Promise<RunResult>
  stopRun(): void
  runProgress(): RunProgress | null
  /** Closes the "issues found" notice. The errors stay on the nodes. */
  hideErrorNotice(workflow: string): void
  errorCount(workflow: string): number
  activeWorkflow(): string
  /** Opens a workflow in a tab, and makes it first when it is a new one. */
  openWorkflow(workflow: string): Promise<void>
  /** The text of the person's last "Copy for assistant". */
  copiedText(): string | null
  forgetCopied(): void
  nodeButtonTarget(): NodeButtonTarget
  setConnected(assistants: AssistantId[]): void
  isEditingOff(assistant: AssistantId): boolean
  setWorking(assistant: AssistantId, workflow: string, working: boolean): void

  /** The rest does what the person can do in ComfyUI, for "Do it for me". */
  selectNodes(workflow: string, nodeIds: number[]): void
  editAsPerson(workflow: string, ops: EditOp[]): void
  undo(workflow: string): Promise<void>
  startRunAsPerson(): void
  copyForAssistant(source: CopySource): Promise<void>
  /** Selects the nodes and uses Copy from their menu. */
  copyNodes(workflow: string, nodeIds: number[]): void
  setEditingAllowed(assistant: AssistantId, allowed: boolean): void
  chooseForNodeButton(target: NodeButtonTarget): void
  clickNodeButton(): Promise<void>

  setTheme(theme: 'dark' | 'light'): Promise<void>
  setSpeed(speed: number): void
  setWaitingForAnswer(waiting: boolean): void
  setShowWaitingDot(shown: boolean): void
  setCursorMotion(motion: CursorMotionName): void
  on<K extends keyof BridgeEvents>(
    event: K,
    listener: (value: BridgeEvents[K]) => void,
  ): void
}

declare global {
  interface Window {
    des1417Bridge?: ComfyBridge
  }
}
