import { t } from '@/i18n'

import type { ChatHistoryMessage, ChatMessage } from './chatSchema'

export type TranscriptMessage = ChatHistoryMessage & {
  replacements: ChatMessage['replacements']
  historical?: boolean
}

export function restoreMessages(
  history: ChatHistoryMessage[],
  current: TranscriptMessage[],
): TranscriptMessage[] {
  const byId = new Map(current.map((message) => [message.message_id, message]))
  return history.map((message) => ({
    ...message,
    historical: true,
    replacements: byId.get(message.message_id)?.replacements ?? [],
  }))
}

export function upsertMessage(
  messages: TranscriptMessage[],
  message: TranscriptMessage,
) {
  const index = messages.findIndex(
    ({ message_id }) => message_id === message.message_id,
  )
  return index < 0
    ? [...messages, message]
    : messages.map((previous, i) => (i === index ? message : previous))
}

export function assistantPreview(
  raw: string,
  { thinking }: { thinking: boolean },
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
              message.historical ? t('chat.image') : t('chat.renderingImage'),
            ),
    })
  }
  for (const range of message.replacements) {
    if (
      range.start < at ||
      range.end <= range.start ||
      range.end > points.length
    )
      continue
    text(range.start)
    parts.push({ key: `media:${range.start}:${range.end}`, items: range.items })
    at = range.end
  }
  text(points.length)
  return parts
}
