import { z } from 'zod'

export const zChatMetadata = z
  .object({
    conversation_name: z.string().refine((name) => !!name.trim()),
    message_index: z.number().int().nonnegative(),
  })
  .passthrough()

export const zSavedChatState = z.object({
  filename: z.string(),
  subfolder: z.string(),
  type: z.enum(['input', 'output']),
  metadata: zChatMetadata,
})

export const zChatHistoryMessage = z.object({
  message_id: z.string(),
  kind: z.enum(['user', 'assistant']),
  text: z.string(),
})

const zChatMedia = z.object({
  kind: z.enum(['image', 'audio', 'video']),
  filename: z.string(),
  subfolder: z.string(),
  type: z.enum(['temp', 'output', 'input']),
})

export const zChatMessage = zChatHistoryMessage.extend({
  prompt_id: z.string(),
  node_id: z.string(),
  replacements: z.array(
    z.object({
      start: z.number().int().nonnegative(),
      end: z.number().int().nonnegative(),
      items: z.array(zChatMedia),
    }),
  ),
})

export const zChatWaiter = z.object({
  prompt_id: z.string(),
  request_id: z.string(),
  node_id: z.string(),
  input_node_id: z.string(),
  generator_node_id: z.string(),
  filename: z.string(),
  history: z.array(zChatHistoryMessage),
})

export const zChatInputClosed = z.object({
  prompt_id: z.string(),
  request_id: z.string(),
  node_id: z.string(),
})

export type ChatMessage = z.infer<typeof zChatMessage>
export type ChatWaiter = z.infer<typeof zChatWaiter>
export type ChatMedia = z.infer<typeof zChatMedia>
export type ChatHistoryMessage = z.infer<typeof zChatHistoryMessage>
