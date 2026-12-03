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

function linkSource(value: unknown, slot?: number) {
  if (!Array.isArray(value) || value.length !== 2) return
  const [id, index]: unknown[] = value
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) return
  if (slot !== undefined && index !== slot) return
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
  if (current) {
    if (!automaticLinks.has(current) || current.parentId != null) return
    if (current.origin_id === source?.id && current.origin_slot === outputSlot)
      return
  } else if (target.isInputConnected(slot)) {
    return
  }
  const link = source?.connect(outputSlot, target, slot)
  if (link) automaticLinks.add(link)
  else if (current && target.getInputLink(slot) === current)
    target.disconnectInput(slot)
}

export function connectChat(node: LGraphNode) {
  const graph = node.graph
  if (!graph) return ''
  const textSlot = node.findInputSlot('text')
  const source = node.getInputNode(textSlot)
  const generator =
    source &&
    generators.has(source.type) &&
    node.getInputLink(textSlot)?.origin_slot === 0
      ? source
      : null
  const promptSlot = generator?.findInputSlot('prompt') ?? -1
  const promptLink = generator?.getInputLink(promptSlot)
  let input =
    promptLink?.origin_slot === 0 ? generator?.getInputNode(promptSlot) : null
  let draft = ''
  if (generator && promptSlot >= 0 && !generator.isInputConnected(promptSlot)) {
    const value = generator.widgets?.find(
      ({ name }) => name === 'prompt'
    )?.value
    const candidate = LiteGraph.createNode('ChatInput')
    if (candidate) {
      candidate.pos = [generator.pos[0] - 300, generator.pos[1]]
      graph.add(candidate)
      if (candidate.connect(0, generator, promptSlot)) {
        input = candidate
        draft = typeof value === 'string' ? value : ''
      } else {
        graph.remove(candidate)
      }
    }
  }
  const chatInput = input?.type === 'ChatInput' ? input : null
  if (generator) wireChatInput(generator, 'model_state', chatInput, 1)
  wireChatInput(node, 'model_state', chatInput ? generator : null, 2)
  wireChatInput(node, 'user_message', chatInput, 0)
  return draft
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
