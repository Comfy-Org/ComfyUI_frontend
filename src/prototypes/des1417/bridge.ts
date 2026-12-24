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
  /** The person turned editing off (this also stops it) or on in ComfyUI. */
  editingAllowed: boolean
  activeWorkflow: string
}

export interface ComfyBridge {
  /**
   * Everything until `endRequest` is one request: one undo step. False when
   * the person turned editing off in ComfyUI, whatever the assistant allows.
   */
  beginRequest(workflow: string): boolean
  edit(workflow: string, ops: EditOp[]): void
  endRequest(): void
  /** Opens the workflow at the node. ComfyUI says so if the node is gone. */
  showNode(workflow: string, nodeId: number, label?: string): Promise<void>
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
