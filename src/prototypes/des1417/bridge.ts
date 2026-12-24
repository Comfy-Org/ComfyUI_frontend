/** What the mock assistant can do in ComfyUI, and what ComfyUI tells it back. */

export type EditOp =
  | {
      kind: 'addNode'
      id: number
      type: string
      pos: [number, number]
      size?: [number, number]
    }
  | { kind: 'setWidget'; nodeId: number; name: string; value: string | number }
  | {
      kind: 'connect'
      from: number
      output: number
      to: number
      input: string
    }

export type EditPermission = 'allowed' | 'denied'
export type NodeLinkResult = 'shown' | 'nodeDeleted' | 'workflowMissing'

export interface RunProgress {
  nodeId: string
  nodeTitle: string
  step?: number
  steps?: number
  startedAt: number
}

export type RunResult =
  | { outcome: 'finished'; seconds: number; image?: string }
  | { outcome: 'stopped' }
  | { outcome: 'refused'; errors: number }

export interface BridgeEvents {
  /** The person stopped the editing, or took the permission back. */
  stopEditing: undefined
  activeWorkflow: string
}

export interface ComfyBridge {
  requestEditPermission(workflow: string): Promise<EditPermission>
  /** Presses Allow for the person, when the story plays by itself. */
  allowEditing(): void
  /** Everything until `endRequest` is one request: one undo step. */
  beginRequest(workflow: string): void
  edit(workflow: string, ops: EditOp[]): void
  endRequest(): void
  showNode(workflow: string, nodeId: number): Promise<NodeLinkResult>
  run(workflow: string): Promise<RunResult>
  stopRun(): void
  runProgress(): RunProgress | null
  /** Closes the "issues found" notice. The errors stay on the nodes. */
  hideErrorNotice(workflow: string): void
  errorCount(workflow: string): number
  activeWorkflow(): string
  openWorkflow(workflow: string): Promise<void>
  setTheme(theme: 'dark' | 'light'): Promise<void>
  setSpeed(speed: number): void
  setWaitingForAnswer(waiting: boolean): void
  setShowWaitingDot(shown: boolean): void
  on<K extends keyof BridgeEvents>(
    event: K,
    listener: (value: BridgeEvents[K]) => void,
  ): void
}

declare global {
  interface Window {
    /** Set in ComfyUI's frame once both workflows are open. */
    des1417Bridge?: ComfyBridge
  }
}
