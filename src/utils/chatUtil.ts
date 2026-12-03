import type { ComfyApiWorkflow } from '@comfyorg/graph-model/workflowSchema'

import { t } from '@/i18n'
import type { LGraphNode, LLink } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { ChatHistoryMessage, ChatMessage } from '@/schemas/chatSchema'

export type TranscriptMessage = ChatHistoryMessage & {
  replacements: ChatMessage['replacements']
  historical?: boolean
}

const generators = new Set(['TextGenerate', 'TextGenerateV2'])
const automaticLinks = new WeakSet<LLink>()

function isOutputSlot(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function linkSource(value: unknown, slot?: number) {
  if (!Array.isArray(value) || value.length !== 2) return
  const [id, index]: unknown[] = value
  if (!isOutputSlot(index) || index !== (slot ?? index)) return
  if (typeof id === 'number' || typeof id === 'string') return String(id)
}

function matchesOptionalLink(value: unknown, source: string, slot: number) {
  return value === undefined || linkSource(value, slot) === source
}

export function chatTurn(output: ComfyApiWorkflow, chatId: string) {
  const nodes = new Map(Object.entries(output))
  const chat = nodes.get(chatId)
  const generatorId = linkSource(chat?.inputs.text, 0)
  const generator =
    generatorId === undefined ? undefined : nodes.get(generatorId)
  if (
    !chat ||
    generatorId === undefined ||
    !generator ||
    !generators.has(generator.class_type)
  )
    return { ok: false, reason: 'generator' } as const
  const inputId = linkSource(generator.inputs.prompt, 0)
  if (inputId === undefined || nodes.get(inputId)?.class_type !== 'ChatInput')
    return { ok: false, reason: 'input' } as const
  if (
    !matchesOptionalLink(generator.inputs.model_state, inputId, 1) ||
    !matchesOptionalLink(chat.inputs.model_state, generatorId, 2) ||
    !matchesOptionalLink(chat.inputs.user_message, inputId, 0)
  )
    return { ok: false, reason: 'input' } as const
  const keep = new Set<string>()
  function visit(id: string) {
    if (keep.has(id)) return
    keep.add(id)
    for (const value of Object.values(nodes.get(id)?.inputs ?? {})) {
      const source = linkSource(value)
      if (source !== undefined) visit(source)
    }
  }
  visit(chatId)
  for (const id of keep)
    if (id !== inputId && nodes.get(id)?.class_type === 'ChatInput')
      return { ok: false, reason: 'input' } as const
  return {
    ok: true as const,
    generatorId,
    output: Object.fromEntries(
      Object.entries(output).filter(([id]) => keep.has(id))
    )
  }
}

function wireChatInput(
  target: LGraphNode,
  inputName: string,
  source: LGraphNode | null,
  outputSlot: number
) {
  const slot = target.findInputSlot(inputName)
  if (slot < 0) return
  const current = target.getInputLink(slot)
  if (
    current
      ? !canRewire(current, source?.id, outputSlot)
      : target.isInputConnected(slot)
  )
    return
  const link = source?.connect(outputSlot, target, slot)
  if (link) automaticLinks.add(link)
  else if (current && target.getInputLink(slot) === current)
    target.disconnectInput(slot)
}

function canRewire(
  link: LLink,
  id: LGraphNode['id'] | undefined,
  slot: number
) {
  return (
    automaticLinks.has(link) &&
    link.parentId == null &&
    (link.origin_id !== id || link.origin_slot !== slot)
  )
}

function connectedOutputZero(node: LGraphNode, slot: number) {
  return node.getInputLink(slot)?.origin_slot === 0
    ? node.getInputNode(slot)
    : null
}

function createChatInput(generator: LGraphNode, promptSlot: number) {
  const graph = generator.graph
  if (!graph || promptSlot < 0 || generator.isInputConnected(promptSlot)) return
  const input = LiteGraph.createNode('ChatInput')
  if (!input) return
  input.pos = [generator.pos[0] - 300, generator.pos[1]]
  graph.add(input)
  if (input.connect(0, generator, promptSlot)) return input
  graph.remove(input)
}

export function connectChat(node: LGraphNode) {
  const source = connectedOutputZero(node, node.findInputSlot('text'))
  const generator = source && generators.has(source.type) ? source : null
  const { chatInput, draft } = generator
    ? resolveChatInput(generator)
    : { chatInput: null, draft: '' }
  wireChatInput(node, 'model_state', chatInput ? generator : null, 2)
  wireChatInput(node, 'user_message', chatInput, 0)
  return draft
}

function resolveChatInput(generator: LGraphNode) {
  const slot = generator.findInputSlot('prompt')
  const created = createChatInput(generator, slot)
  const input = created ?? connectedOutputZero(generator, slot)
  const chatInput = input?.type === 'ChatInput' ? input : null
  wireChatInput(generator, 'model_state', chatInput, 1)
  const value =
    created && generator.widgets?.find(({ name }) => name === 'prompt')?.value
  return { chatInput, draft: typeof value === 'string' ? value : '' }
}

export function restoreMessages(
  history: ChatHistoryMessage[],
  current: TranscriptMessage[]
): TranscriptMessage[] {
  const byId = new Map(current.map((message) => [message.message_id, message]))
  return history.map((message) => ({
    ...message,
    historical: true,
    replacements: byId.get(message.message_id)?.replacements ?? []
  }))
}

export function upsertMessage(
  messages: TranscriptMessage[],
  message: TranscriptMessage
) {
  const index = messages.findIndex(
    ({ message_id }) => message_id === message.message_id
  )
  return index < 0
    ? [...messages, message]
    : messages.map((previous, i) => (i === index ? message : previous))
}

export function assistantPreview(
  raw: string,
  { thinking }: { thinking: boolean }
) {
  const marker = raw.indexOf('</think>')
  if (marker >= 0) return raw.slice(marker + 8).trimStart()
  return thinking || raw.trimStart().startsWith('<think>') ? '' : raw
}

export function messageParts(message: TranscriptMessage) {
  const points = Array.from(message.text)
  const parts: (
    | { key: string; text: string }
    | { key: string; items: ChatMessage['replacements'][number]['items'] }
  )[] = []
  let at = 0
  function text(end: number) {
    if (end <= at) return
    const raw = points.slice(at, end).join('')
    parts.push({
      key: `text:${at}`,
      text:
        message.kind === 'user'
          ? raw
          : raw.replace(
              /<image>[\s\S]*?(?:<\/image>|$)/g,
              message.historical ? t('chat.image') : t('chat.renderingImage')
            )
    })
  }
  for (const range of message.replacements) {
    if (range.end > points.length) break
    text(range.start)
    parts.push({ key: `media:${range.start}:${range.end}`, items: range.items })
    at = range.end
  }
  text(points.length)
  return parts
}
