import type {
  ComfyBridge,
  EditOp,
  RunProgress,
  RunResult,
  ScenarioSetup,
} from '@/prototypes/des1417/bridge'

/** A link in assistant text, to a node or to a whole workflow. */
export interface NodeRef {
  nodeId?: number
  /** The scenario's own workflow when left out. */
  workflow?: string
  label: string
}
export type Inline = string | NodeRef | { code: string }
type Block =
  | { p: Inline[] }
  | { list: Inline[][]; ordered?: boolean }
  | { image: string; alt: string }
export type Message = Block[]

export interface StoryContext {
  comfy: ComfyBridge
  run: RunResult | null
  progress: RunProgress | null
}
/** The answers of the assistant's own approval prompt. */
export type ApprovalAnswer = 'once' | 'always' | 'denied'

/** Fixed, or worked out from what ComfyUI shows at that moment. */
export type Live<T> = T | ((context: StoryContext) => T)

export interface Reply {
  /** The suggestion, and the text the person sends. */
  say: string
  /** Its name in the assistant's option picker, when not the same. */
  title?: string
  /** The line under it in the assistant's option picker. */
  detail?: string
  /** Its place in the assistant's own reply box or option picker. */
  answers?: 'yes' | 'no' | 'other'
  /** Typed text that also counts as this reply. */
  match: RegExp
  next?: Step[]
  /** Answers, then waits for another reply. */
  asksAgain?: boolean
  /** Sends what the person copied in ComfyUI above the text. */
  pastes?: boolean
}

/** A question the assistant asks with its own UI. */
export type Prompt =
  | { kind: 'choice'; question: string }
  | { kind: 'yesNo'; status: string; question: string }

/** Something the person does in ComfyUI. */
export interface PersonTask {
  hint: string
  act: Act
  isDone: IsDone
}

/** The connection, in the assistant's own list of servers. */
export type ServerStatus = 'failed' | 'connecting' | 'connected'

export type Step =
  | {
      do: 'user'
      replies: Reply[]
      prompt?: Prompt
      /** Another way to go on. Replies that paste wait until it is done. */
      orTask?: PersonTask
    }
  | ({ do: 'person' } & PersonTask)
  | { do: 'hideErrorNotice' }
  | { do: 'say'; message: Live<Message> }
  | {
      do: 'tool'
      doing: string
      done: string
      ms: number
      act?: Act
      fails?: boolean
    }
  | { do: 'askToEdit'; denied: Message; askAgain: Reply }
  | { do: 'startEditing'; workflow?: string }
  | {
      do: 'edit'
      doing: string
      done: Live<string>
      ops: Live<EditOp[]>
    }
  | { do: 'doneEditing' }
  | {
      do: 'run'
      whileRunning: Reply[]
      stopped: Message
      refused: Message
    }
  | { do: 'followRun'; whileRunning: Reply[]; stopped: Message }
  | { do: 'openTab'; workflow: string; caption: string }
  | { do: 'reconnect' }
  | { do: 'wait'; ms: number }

type Act = (comfy: ComfyBridge) => void | Promise<void>
type IsDone = (comfy: ComfyBridge) => boolean

export interface Scenario {
  id: string
  /** Says what the person does. */
  title: string
  group: 'main' | 'ask' | 'change' | 'copy' | 'connection'
  tag?: 'Optional' | 'Later'
  /** The one workflow this request is about. */
  workflow: string
  setup: ScenarioSetup
  steps: Step[]
}
