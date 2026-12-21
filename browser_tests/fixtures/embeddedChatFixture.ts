import type {
  ExecutedWsMessage,
  ExecutingWsMessage,
  ExecutionStartWsMessage,
  ExecutionSuccessWsMessage,
  FeatureFlagsWsMessage,
  StatusWsMessage,
} from '@comfyorg/api-client/executionTypes'
import type { PromptResponse } from '@comfyorg/api-client/types'
import { zComfyApiWorkflow } from '@comfyorg/graph-model/workflowSchema'
import {
  comfyExpect as expect,
  comfyPageFixture,
} from '@e2e/fixtures/ComfyPage'
import {
  chatModel,
  conversationFilename,
  embeddedChatNodes,
} from '@e2e/fixtures/data/embeddedChat'
import {
  routeObjectInfoFromSetupApi,
  setComboInputOptions,
} from '@e2e/fixtures/utils/objectInfo'
import type { BrowserContext, Page, WebSocketRoute } from '@playwright/test'
import { z } from 'zod'

import type {
  ChatHistoryMessage,
  ChatMessage,
  ChatWaiter,
} from '@/renderer/extensions/embeddedChat/chatSchema'
import {
  zChatInputClosed,
  zChatMetadata,
} from '@/renderer/extensions/embeddedChat/chatSchema'

const zPrompt = z.object({
  client_id: z.string(),
  prompt_id: z.uuid(),
  prompt: zComfyApiWorkflow,
})

const zInput = zChatInputClosed.omit({ node_id: true }).extend({
  client_id: z.string(),
  text: z.string(),
})

const chatId = '3'
const generatorId = '2'
const progressTextEvent = 3

function createEmbeddedChatServer() {
  const clientId = crypto.randomUUID()
  let socket: WebSocketRoute | undefined
  let waiter: ChatWaiter | undefined
  let userMessage: ChatHistoryMessage | undefined
  const histories = new Map<string, ChatHistoryMessage[]>()
  const snapshots = new Map<string, z.infer<typeof zChatMetadata>>()
  let submittedMetadata: z.infer<typeof zChatMetadata> | undefined
  const prompts = new Set<string>()

  function send(type: string, data: object) {
    if (!socket) throw new Error(`No Chat WebSocket for ${type}`)
    socket.send(JSON.stringify({ type, data }))
  }

  async function installWebSocket(context: BrowserContext) {
    await context.routeWebSocket(/\/ws(\?|$)/, (connection) => {
      socket = connection
      send('status', {
        status: { exec_info: { queue_remaining: 0 } },
        sid: clientId,
      } satisfies StatusWsMessage)
      connection.onMessage(() => {
        send('feature_flags', {} satisfies FeatureFlagsWsMessage)
      })
    })
  }

  async function installHttp(page: Page) {
    await routeObjectInfoFromSetupApi(page, (definitions) => {
      Object.assign(definitions, embeddedChatNodes)
      setComboInputOptions(definitions, 'CLIPLoader', 'clip_name', [chatModel])
    })

    await page.route(/\/api\/chat\/history\?/, async (route) => {
      const filename = new URL(route.request().url()).searchParams.get(
        'filename',
      )
      await route.fulfill({ json: histories.get(filename ?? '') ?? [] })
    })

    await page.route('**/api/chat/files', (route) =>
      route.fulfill({
        json: [...snapshots],
      }),
    )

    await page.route('**/api/prompt', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      const { client_id, prompt_id, prompt } = zPrompt.parse(
        route.request().postDataJSON(),
      )
      expect(client_id).toBe(clientId)
      expect(prompts.has(prompt_id)).toBe(false)
      expect(waiter).toBeUndefined()
      prompts.add(prompt_id)

      const generator = prompt[generatorId]
      const chat = prompt[chatId]
      const source = generator.inputs.prompt
      const inputId = Array.isArray(source) ? String(source[0]) : ''
      expect(prompt[inputId]?.class_type).toBe('ChatInput')
      expect(generator).toMatchObject({
        class_type: 'TextGenerateV2',
        inputs: {
          prompt: [inputId, 0],
          model_state: [inputId, 1],
          clip: ['1', 0],
        },
      })
      expect(chat).toMatchObject({
        class_type: 'Chat',
        inputs: {
          text: [generatorId, 0],
          model_state: [generatorId, 2],
          user_message: [inputId, 0],
          filename_prefix: 'chat/snapshot',
        },
      })
      submittedMetadata = zChatMetadata.parse(
        JSON.parse(String(chat.inputs.metadata)),
      )
      expect(submittedMetadata.conversation_name).toBe(conversationFilename)
      expect(submittedMetadata.message_index).toBe(prompts.size)

      waiter = {
        prompt_id,
        request_id: `request-${prompts.size}`,
        node_id: chatId,
        input_node_id: inputId,
        generator_node_id: generatorId,
        filename: String(chat.inputs.filename),
        history: histories.get(String(chat.inputs.filename)) ?? [],
      }
      await route.fulfill({
        json: {
          prompt_id,
          number: prompts.size,
          node_errors: {},
        } satisfies PromptResponse,
      })
      send('execution_start', {
        prompt_id,
        timestamp: Date.now(),
      } satisfies ExecutionStartWsMessage)
      send('chat.waiting', waiter)
    })

    await page.route('**/api/chat/input', async (route) => {
      const { client_id, prompt_id, request_id, text } = zInput.parse(
        route.request().postDataJSON(),
      )
      expect(client_id).toBe(clientId)
      expect(waiter).toMatchObject({ prompt_id, request_id })
      expect(userMessage).toBeUndefined()
      userMessage = {
        message_id: `${prompt_id}:${chatId}:user`,
        kind: 'user',
        text,
      }
      send('chat.output', {
        ...userMessage,
        node_id: chatId,
        prompt_id,
        replacements: [],
      } satisfies ChatMessage)
      await route.fulfill({ json: { request_id } })
      send('chat.input_closed', { prompt_id, request_id, node_id: chatId })
    })
  }

  return {
    installHttp,
    installWebSocket,
    stream(text: string) {
      if (!socket || !userMessage) throw new Error('Chat is not generating')
      const node = Buffer.from(generatorId)
      const header = Buffer.alloc(8)
      header.writeUInt32BE(progressTextEvent, 0)
      header.writeUInt32BE(node.length, 4)
      socket.send(Buffer.concat([header, node, Buffer.from(text)]))
    },
    finish(reply: (history: ChatHistoryMessage[]) => string) {
      if (!waiter || !userMessage || !submittedMetadata)
        throw new Error('Chat input was not received')
      const { prompt_id, history } = waiter
      const savedFilename = `snapshot_${String(prompts.size).padStart(5, '0')}_.safetensors`
      const filename = `chat/${savedFilename} [output]`
      const assistant: ChatHistoryMessage = {
        message_id: `${prompt_id}:${chatId}:assistant:0`,
        kind: 'assistant',
        text: reply(history),
      }
      histories.set(filename, [...history, userMessage, assistant])
      snapshots.set(filename, submittedMetadata)
      const output: ChatMessage = {
        ...assistant,
        prompt_id,
        node_id: chatId,
        replacements: [],
      }
      waiter = undefined
      userMessage = undefined
      send('chat.output', output)
      send('executed', {
        prompt_id,
        node: chatId,
        display_node: chatId,
        output: {
          chat: [output],
          files: [
            {
              filename: savedFilename,
              subfolder: 'chat',
              type: 'output',
              metadata: submittedMetadata,
            },
          ],
        },
      } satisfies ExecutedWsMessage)
      send('execution_success', {
        prompt_id,
        timestamp: Date.now(),
      } satisfies ExecutionSuccessWsMessage)
      send('executing', { prompt_id, node: null } satisfies ExecutingWsMessage)
    },
  }
}

export const embeddedChatFixture = comfyPageFixture.extend<{
  chatServer: ReturnType<typeof createEmbeddedChatServer>
}>({
  page: async ({ page, chatServer }, use) => {
    await chatServer.installHttp(page)
    await use(page)
  },
  chatServer: async ({ context }, use) => {
    const chatServer = createEmbeddedChatServer()
    await chatServer.installWebSocket(context)
    await use(chatServer)
  },
})
