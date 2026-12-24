import type {
  EditOp,
  RunProgress,
  RunResult,
} from '@/prototypes/des1417/bridge'

/** A link to a node, shown inside assistant text. */
export interface NodeRef {
  nodeId: number
  label: string
}
export type Inline = string | NodeRef
type Block =
  | { p: Inline[] }
  | { list: Inline[][]; ordered?: boolean }
  | { image: string; alt: string }
export type Message = Block[]

export interface StoryContext {
  run: RunResult | null
  progress: RunProgress | null
}
/** The answers of the assistant's own approval prompt. */
export type ApprovalAnswer = 'once' | 'always' | 'denied'

type Said = Message | ((context: StoryContext) => Message)

export interface Reply {
  /** The suggestion, and the text the person sends. */
  say: string
  /** Typed text that also counts as this reply. */
  match: RegExp
  next?: Step[]
  /** Answers, then waits for another reply. */
  asksAgain?: boolean
}

export type Step =
  | { do: 'user'; replies: Reply[] }
  | { do: 'hideErrorNotice' }
  | { do: 'say'; message: Said }
  | { do: 'tool'; doing: string; done: string; ms: number }
  | { do: 'askToEdit'; denied: Message; askAgain: Reply }
  | { do: 'startEditing' }
  | { do: 'edit'; doing: string; done: string; ops: EditOp[] }
  | { do: 'doneEditing' }
  | {
      do: 'run'
      whileRunning: Reply[]
      stopped: Message
      refused: Message
    }
  | { do: 'openTab'; workflow: string; caption: string }
  | { do: 'wait'; ms: number }

export interface Scenario {
  id: string
  title: string
  /** The one workflow this request is about. */
  workflow: string
  steps: Step[]
}
