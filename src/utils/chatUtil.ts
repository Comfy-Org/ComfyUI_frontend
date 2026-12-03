import type { ComfyApiWorkflow } from '@comfyorg/graph-model/workflowSchema'

import { t } from '@/i18n'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { ChatHistoryMessage, ChatMessage } from '@/schemas/chatSchema'

export type TranscriptMessage = ChatHistoryMessage & {
  replacements: ChatMessage['replacements']
  historical?: boolean
}

const generators = new Set(['TextGenerate', 'TextGenerateV2'])

export function chatTurn(output: ComfyApiWorkflow, chatId: string) {
  const nodes = new Map(Object.entries(output))
  const link = nodes.get(chatId)?.inputs.text
  const generatorId = Array.isArray(link) ? String(link[0]) : ''
  const generator = nodes.get(generatorId)
  if (!generator || !generators.has(generator.class_type))
    return { ok: false, reason: 'generator' } as const
  const inputLink = generator.inputs.prompt
  const inputId = Array.isArray(inputLink) ? String(inputLink[0]) : ''
  if (nodes.get(inputId)?.class_type !== 'ChatInput')
    return { ok: false, reason: 'input' } as const
  const keep = new Set<string>()
  function visit(id: string) {
    if (keep.has(id)) return
    keep.add(id)
    for (const value of Object.values(nodes.get(id)?.inputs ?? {}))
      if (Array.isArray(value) && typeof value[0] === 'string') visit(value[0])
  }
  visit(chatId)
  return {
    ok: true as const,
    generatorId,
    output: Object.fromEntries(
      Object.entries(output).filter(([id]) => keep.has(id))
    )
  }
}

export function connectChat(node: LGraphNode) {
  const graph = node.graph
  const generator = node.getInputNode(node.findInputSlot('text'))
  if (!graph || !generator || !generators.has(generator.type)) return ''
  const promptSlot = generator.findInputSlot('prompt')
  let input = generator.getInputNode(promptSlot)
  let draft = ''
  if (!input) {
    const value = generator.widgets?.find(
      ({ name }) => name === 'prompt'
    )?.value
    draft = typeof value === 'string' ? value : ''
    input = LiteGraph.createNode('ChatInput')
    if (!input) return ''
    input.pos = [generator.pos[0] - 300, generator.pos[1]]
    graph.add(input)
    input.connect(0, generator, promptSlot)
  }
  if (input.type !== 'ChatInput') return ''
  const stateSlot = generator.findInputSlot('model_state')
  if (stateSlot >= 0 && !generator.isInputConnected(stateSlot))
    input.connect(1, generator, stateSlot)
  const saveSlot = node.findInputSlot('model_state')
  if (!node.isInputConnected(saveSlot)) generator.connect(2, node, saveSlot)
  const userSlot = node.findInputSlot('user_message')
  if (!node.isInputConnected(userSlot)) input.connect(0, node, userSlot)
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
