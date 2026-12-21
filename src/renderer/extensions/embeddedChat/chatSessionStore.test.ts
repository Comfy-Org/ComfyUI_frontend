import { render } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { api } from '@/scripts/api'
import * as appInstance from '@/scripts/appInstance'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import type { QueuePromptOptions } from '@/types/comfy'

import type { ChatController } from './chatSessionStore'
import { useChatSessionStore } from './chatSessionStore'

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0))

const mocks = {
  fetchApi: vi.fn<typeof api.fetchApi>(),
  queuePrompt: vi.fn(),
  cancelJob: vi.fn<typeof api.cancelJob>(),
}

function emit(name: string, detail: unknown) {
  EventTarget.prototype.dispatchEvent.call(
    api,
    new CustomEvent(name, { detail }),
  )
}

beforeEach(() => {
  useNodeDefStore().updateNodeDefs([
    {
      name: 'Chat',
      display_name: 'Chat',
      category: 'test',
      python_module: 'comfy_extras.nodes_chat',
      description: '',
      output: [],
      output_node: true,
      input: {},
    },
  ])
  mocks.fetchApi.mockImplementation(async () => Response.json([]))
  vi.spyOn(api, 'fetchApi').mockImplementation(mocks.fetchApi)
  vi.spyOn(api, 'cancelJob').mockImplementation(mocks.cancelJob)
  const originalClientId = api.clientId
  api.clientId = 'rattus'
  return () => {
    api.clientId = originalClientId
  }
})

function setup(
  initialFilename = 'chat',
  initialMetadata = JSON.stringify({
    conversation_name: 'chat',
    message_index: 0,
  }),
) {
  const graph = new LGraph()
  const app = fromPartial<ReturnType<typeof appInstance.useApp>>({
    rootGraph: graph,
    configuringGraph: false,
    queuePrompt: async (_number, _batch, options?: QueuePromptOptions) => {
      const submission = options?.submission
      if (!submission) throw new Error('Missing chat submission')
      const [inputId, generatorId, chatId] = graph.nodes.map(({ id }) =>
        String(id),
      )
      const output = submission.prepare({
        [inputId]: { class_type: 'ChatInput', inputs: {} },
        [generatorId]: {
          class_type: 'TextGenerateV2',
          inputs: { prompt: [inputId, 0], model_state: [inputId, 1] },
        },
        [chatId]: {
          class_type: 'Chat',
          inputs: {
            filename: filename.value,
            filename_prefix: filenamePrefix.value,
            metadata: metadata.value,
            text: [generatorId, 0],
            model_state: [generatorId, 2],
            user_message: [inputId, 0],
          },
        },
        '99': { class_type: 'SaveImage', inputs: {} },
      })
      if (output) {
        try {
          await mocks.queuePrompt(submission.promptId, output)
        } catch {
          submission.settle('unknown')
          return false
        }
      }
      submission.settle(output ? 'accepted' : 'rejected')
      return !!output
    },
  })
  const appSpy = vi.spyOn(appInstance, 'useApp').mockReturnValue(app)
  const source = new LGraphNode('Chat Input')
  source.type = 'ChatInput'
  source.addOutput('text', 'STRING')
  source.addOutput('state', 'MODEL_STATE')
  const generator = new LGraphNode('Generate Text')
  generator.type = 'TextGenerateV2'
  generator.addInput('prompt', 'STRING')
  generator.addInput('model_state', 'MODEL_STATE')
  generator.addOutput('text', 'STRING')
  generator.addOutput('thinking', 'STRING')
  generator.addOutput('state', 'MODEL_STATE')
  class ChatNode extends LGraphNode {}
  const chat = new ChatNode('Chat')
  chat.type = 'Chat'
  chat.comfyClass = 'Chat'
  chat.serialize_widgets = true
  chat.addInput('text', 'STRING')
  chat.addInput('model_state', 'MODEL_STATE')
  chat.addInput('user_message', 'STRING')
  const filename = chat.addWidget('text', 'filename', initialFilename, () => {})
  const filenamePrefix = chat.addWidget(
    'text',
    'filename_prefix',
    'storage/snapshot',
    () => {},
  )
  const metadata = chat.addWidget('text', 'metadata', initialMetadata, () => {})
  const store = useChatSessionStore()
  graph.add(source)
  graph.add(generator)
  graph.add(chat)
  source.connect(0, generator, 0)
  source.connect(1, generator, 1)
  generator.connect(0, chat, 0)
  generator.connect(2, chat, 1)
  source.connect(0, chat, 2)
  let session: ChatController | undefined
  const wrapper = render(
    defineComponent({
      setup() {
        session = store.getSession(graph.id, chat.id)
        return {}
      },
      template: '<div />',
    }),
    {
      global: {
        plugins: [
          createI18n({ legacy: false, locale: 'en', messages: { en: {} } }),
        ],
      },
    },
  )
  if (!session) throw new Error('Chat did not mount')
  return {
    session,
    wrapper,
    filename,
    filenamePrefix,
    metadata,
    chat,
    generator,
    source,
    graph,
    appSpy,
  }
}

describe('embedded Chat lifecycle', () => {
  it.for(['background workflow', 'lost acknowledgment'] as const)(
    'answers and completes the original turn after %s',
    async (scenario) => {
      const { session, chat, source, generator, wrapper, appSpy } = setup()
      await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
      if (scenario === 'lost acknowledgment')
        mocks.queuePrompt.mockRejectedValueOnce(new Error('Connection lost'))
      session.draft.value = 'original message'
      await session.send()
      if (scenario === 'background workflow') {
        wrapper.unmount()
        appSpy.mockReturnValue(fromPartial({ rootGraph: new LGraph() }))
      }
      const promptId: string = mocks.queuePrompt.mock.calls[0][0]
      emit('chat.waiting', {
        prompt_id: promptId,
        request_id: 'first-request',
        node_id: String(chat.id),
        input_node_id: String(source.id),
        generator_node_id: String(generator.id),
        filename: 'chat',
        history: [],
      })
      await vi.waitFor(() => expect(session.draft.value).toBe(''))
      expect(mocks.fetchApi).toHaveBeenCalledWith(
        '/chat/input',
        expect.objectContaining({
          body: JSON.stringify({
            prompt_id: promptId,
            request_id: 'first-request',
            client_id: 'rattus',
            text: 'original message',
          }),
        }),
      )
      emit('execution_success', { prompt_id: promptId })
      await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
      expect(mocks.queuePrompt).toHaveBeenCalledOnce()
      expect(mocks.cancelJob).not.toHaveBeenCalled()
    },
  )

  it('ignores a late history response after changing files and clears history and draft on Reset', async () => {
    let resolveOld!: (value: Response) => void
    const oldResponse = new Promise<Response>((resolve) => {
      resolveOld = resolve
    })
    mocks.fetchApi.mockImplementation((url: string) => {
      if (url.includes('filename=chat')) return oldResponse
      if (url.includes('filename=other'))
        return Promise.resolve(
          Response.json([
            { message_id: 'other', kind: 'assistant', text: 'other chat' },
          ]),
        )
      return Promise.resolve(Response.json([]))
    })
    const { session, wrapper, filename } = setup()
    await vi.waitFor(() =>
      expect(mocks.fetchApi).toHaveBeenCalledWith(
        '/chat/history?filename=chat',
        undefined,
      ),
    )
    filename.value = 'other'
    await vi.waitFor(() =>
      expect(session.messages.value.map(({ text }) => text)).toEqual([
        'other chat',
      ]),
    )
    resolveOld(
      Response.json([
        { message_id: 'stale', kind: 'assistant', text: 'old chat' },
      ]),
    )
    await flushPromises()
    expect(session.messages.value.map(({ text }) => text)).toEqual([
      'other chat',
    ])
    session.draft.value = 'discard'
    mocks.fetchApi.mockClear()
    session.reset()
    expect(session.messages.value).toEqual([])
    expect(session.draft.value).toBe('')
    expect(filename.value).toBe('')
    await flushPromises()
    expect(mocks.fetchApi).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('keeps a reset conversation empty after refreshing saved files and serializes that choice', async () => {
    const originalMetadata = JSON.stringify({
      conversation_name: 'chat',
      message_index: 8,
    })
    const { session, filename, metadata, graph, chat } = setup(
      'saved.safetensors [output]',
      originalMetadata,
    )
    await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
    mocks.fetchApi.mockImplementation(async () =>
      Response.json([
        ['saved.safetensors [output]', JSON.parse(originalMetadata)],
      ]),
    )
    session.reset()
    await session.refreshFiles()
    expect(filename.value).toBe('')
    expect(session.messages.value).toEqual([])
    expect(
      graph.serialize().nodes.find(({ id }) => String(id) === String(chat.id))
        ?.widgets_values,
    ).toEqual(['', 'storage/snapshot', originalMetadata])
    const restored = setup('', String(metadata.value))
    await restored.session.refreshFiles()
    expect(restored.filename.value).toBe('')
    expect(restored.session.conversationName.value).toBe('chat')
    session.draft.value = 'start again'
    await session.send()
    const submitted = mocks.queuePrompt.mock.calls[0][1][String(chat.id)]
    expect(submitted.inputs).toMatchObject({
      filename: '',
      filename_prefix: 'storage/snapshot',
    })
    expect(JSON.parse(String(submitted.inputs.metadata))).toEqual({
      conversation_name: 'chat',
      message_index: 9,
    })
  })

  it('lists only recognizable chats, deduplicates labels and selects by metadata index, not filename', async () => {
    mocks.fetchApi.mockImplementation(async (url) =>
      Response.json(
        url === '/chat/files'
          ? [
              [
                'z_99999_.safetensors [output]',
                { conversation_name: 'Trip', message_index: 9 },
              ],
              [
                'restored.safetensors [output]',
                { conversation_name: 'Trip', message_index: 2 },
              ],
              [
                'a.safetensors [input]',
                { conversation_name: 'Trip', message_index: 10 },
              ],
              [
                'work.safetensors',
                { conversation_name: 'Work', message_index: 1 },
              ],
              ['chat/Looks~20valid_100000_.safetensors [output]', {}],
              ['other.safetensors', { custom: true }],
              [
                'bad-index.safetensors',
                { conversation_name: 'Negative', message_index: -1 },
              ],
              ['missing-index.safetensors', { conversation_name: 'Missing' }],
              [
                'bad-type.safetensors',
                { conversation_name: 'String', message_index: '10' },
              ],
              [
                'blank.safetensors',
                { conversation_name: '   ', message_index: 0 },
              ],
              ['bad.safetensors', null],
            ]
          : [],
      ),
    )
    const { session, filename, filenamePrefix } = setup(
      'restored.safetensors [output]',
      JSON.stringify({ conversation_name: 'Trip', message_index: 2 }),
    )
    await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
    await session.refreshFiles()
    expect(filename.value).toBe('restored.safetensors [output]')
    expect(session.chatNames.value).toEqual(['Trip', 'Work'])
    session.selectChat('Trip')
    expect(filename.value).toBe('a.safetensors [input]')
    expect(filenamePrefix.value).toBe('storage/snapshot')
    expect(session.conversationName.value).toBe('Trip')
  })

  it('keeps a fresh conversation empty until its latest saved file is selected explicitly', async () => {
    mocks.fetchApi.mockImplementation(async (url) =>
      Response.json(
        url === '/chat/files'
          ? [
              [
                'earlier.safetensors [output]',
                { conversation_name: 'chat-001', message_index: 2 },
              ],
              [
                'latest.safetensors [output]',
                { conversation_name: 'chat-001', message_index: 10 },
              ],
            ]
          : [],
      ),
    )
    const { session, filename } = setup('', '{}')
    await session.refreshFiles()
    expect(filename.value).toBe('')
    session.selectChat('chat-001')
    expect(filename.value).toBe('latest.safetensors [output]')
  })

  it('restores metadata for the exact selected file without switching to a newer snapshot', async () => {
    mocks.fetchApi.mockImplementation(async (url) =>
      Response.json(
        url === '/chat/files'
          ? [
              [
                'selected.safetensors',
                { conversation_name: 'Trip', message_index: 2 },
              ],
              [
                'newer.safetensors',
                { conversation_name: 'Trip', message_index: 10 },
              ],
            ]
          : [],
      ),
    )
    const { session, filename, metadata } = setup('selected.safetensors', '{}')
    await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
    await session.refreshFiles()
    expect(filename.value).toBe('selected.safetensors')
    expect(session.conversationName.value).toBe('Trip')
    expect(JSON.parse(String(metadata.value))).toEqual({
      conversation_name: 'Trip',
      message_index: 2,
    })
  })

  it('continues an exact restored file without waiting for file discovery', async () => {
    let respond!: (value: Response) => void
    const listing = new Promise<Response>((resolve) => {
      respond = resolve
    })
    mocks.fetchApi.mockImplementation(async (url) =>
      url === '/chat/files' ? listing : Response.json([]),
    )
    const { session, filename, chat } = setup(
      'chat/Trip_00005_.safetensors [output]',
      JSON.stringify({
        conversation_name: 'Trip',
        message_index: 5,
        custom: { keep: true },
      }),
    )
    await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
    expect(filename.value).toBe('chat/Trip_00005_.safetensors [output]')
    expect(session.conversationName.value).toBe('Trip')
    session.draft.value = 'continue from here'
    await session.send()
    const submitted = mocks.queuePrompt.mock.calls[0][1][String(chat.id)]
    expect(submitted.inputs).toMatchObject({
      filename: 'chat/Trip_00005_.safetensors [output]',
      filename_prefix: 'storage/snapshot',
    })
    expect(JSON.parse(String(submitted.inputs.metadata))).toEqual({
      conversation_name: 'Trip',
      message_index: 6,
      custom: { keep: true },
    })
    respond(
      Response.json([
        [
          'chat/Trip_00012_.safetensors [output]',
          { conversation_name: 'Trip', message_index: 12 },
        ],
      ]),
    )
    await flushPromises()
    expect(filename.value).toBe('chat/Trip_00005_.safetensors [output]')
  })

  it.for([
    'New conversation',
    '%year% / * ~',
    '.',
    '..',
    'Trip 🌸',
    'name~2Fname',
  ] as const)('persists the label %s only in metadata', async (name) => {
    const { session, filename, chat, graph } = setup()
    await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
    mocks.fetchApi.mockClear()
    session.createChat(name)
    expect(filename.value).toBe('')
    expect(session.conversationName.value).toBe(name)
    expect(session.chatNames.value).toContain(name)
    expect(session.messages.value).toEqual([])
    expect(
      graph.serialize().nodes.find(({ id }) => String(id) === String(chat.id))
        ?.widgets_values,
    ).toEqual([
      '',
      'storage/snapshot',
      JSON.stringify({ conversation_name: name, message_index: 0 }),
    ])
    await flushPromises()
    expect(mocks.fetchApi).not.toHaveBeenCalled()
    session.draft.value = 'hello'
    await session.send()
    const submitted = mocks.queuePrompt.mock.calls[0][1][String(chat.id)]
    expect(submitted.inputs).toMatchObject({
      filename: '',
      filename_prefix: 'storage/snapshot',
    })
    expect(JSON.parse(String(submitted.inputs.metadata))).toEqual({
      conversation_name: name,
      message_index: 1,
    })
  })

  it('keeps its own saved output across a stale listing and serializes the new snapshot', async () => {
    const { session, chat, filename, graph } = setup()
    await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
    let respond!: (value: Response) => void
    const listing = new Promise<Response>((resolve) => {
      respond = resolve
    })
    mocks.fetchApi.mockImplementation(async (url) =>
      url === '/chat/files' ? listing : Response.json([]),
    )
    const refreshing = session.refreshFiles()
    session.draft.value = 'hello'
    await session.send()
    const promptId: string = mocks.queuePrompt.mock.calls[0][0]
    const output = {
      chat: [],
      files: [
        {
          filename: 'chat_00001_.safetensors',
          subfolder: 'chat',
          type: 'output',
          metadata: { conversation_name: 'chat', message_index: 1 },
        },
      ],
    }
    emit('executed', {
      prompt_id: 'another-workflow',
      node: String(chat.id),
      output,
    })
    expect(filename.value).toBe('chat')
    emit('executed', { prompt_id: promptId, node: String(chat.id), output })
    expect(filename.value).toBe('chat/chat_00001_.safetensors [output]')
    expect(
      graph.serialize().nodes.find(({ id }) => String(id) === String(chat.id))
        ?.widgets_values,
    ).toEqual([
      'chat/chat_00001_.safetensors [output]',
      'storage/snapshot',
      JSON.stringify({ conversation_name: 'chat', message_index: 1 }),
    ])
    respond(
      Response.json([
        [
          'chat/chat_00000_.safetensors [output]',
          { conversation_name: 'chat', message_index: 0 },
        ],
      ]),
    )
    await refreshing
    emit('execution_success', { prompt_id: promptId })
    await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
    session.selectChat('chat')
    expect(filename.value).toBe('chat/chat_00001_.safetensors [output]')
  })

  it('recovers a saved snapshot from job outputs after missing its executed event', async () => {
    const { session, chat, filename } = setup()
    await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
    session.draft.value = 'hello'
    await session.send()
    const promptId: string = mocks.queuePrompt.mock.calls[0][0]
    mocks.fetchApi.mockImplementation(async (url) => {
      if (url === `/jobs/${promptId}`)
        return Response.json({
          status: 'completed',
          outputs: {
            [String(chat.id)]: {
              files: [
                {
                  filename: 'chat_00001_.safetensors',
                  subfolder: 'chat',
                  type: 'output',
                  metadata: { conversation_name: 'chat', message_index: 1 },
                },
              ],
            },
          },
        })
      return Response.json([])
    })
    emit('reconnected', {})
    await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
    expect(filename.value).toBe('chat/chat_00001_.safetensors [output]')
  })

  it('submits a queued message once, filters previews by generator and prompt, and preserves final inline media', async () => {
    const { session, chat, source, generator, graph, wrapper } = setup()
    await flushPromises()
    const chatId = String(chat.id),
      generatorId = String(generator.id),
      inputId = String(source.id)
    let promptId = ''
    mocks.queuePrompt.mockImplementation((id: string) => {
      promptId = id
      const waiter = {
        prompt_id: id,
        request_id: 'request',
        node_id: chatId,
        input_node_id: inputId,
        generator_node_id: generatorId,
        filename: 'chat',
        history: [],
      }
      emit('chat.waiting', waiter)
      emit('chat.waiting', waiter)
    })
    session.draft.value = 'hello'
    await Promise.all([session.send(), session.send()])
    await flushPromises()
    expect(mocks.queuePrompt).toHaveBeenCalledOnce()
    expect(Object.keys(mocks.queuePrompt.mock.calls[0][1])).not.toContain('99')
    expect(session.draft.value).toBe('')
    expect(
      mocks.fetchApi.mock.calls.filter(([url]) => url === '/chat/input'),
    ).toHaveLength(1)
    api.dispatchCustomEvent('progress_text', {
      nodeId: generatorId,
      prompt_id: 'other',
      text: 'wrong',
    })
    emit('progress_text', {
      nodeId: '99',
      prompt_id: promptId,
      text: 'wrong generator',
    })
    expect(session.messages.value).toEqual([])
    api.dispatchCustomEvent('progress_text', {
      nodeId: generatorId,
      prompt_id: promptId,
      text: 'private</think>reply',
    })
    expect(session.messages.value[0].text).toBe('reply')
    const replacements = [
      {
        start: 0,
        end: 18,
        items: [
          {
            kind: 'image' as const,
            filename: 'cat.png',
            subfolder: '',
            type: 'temp' as const,
          },
        ],
      },
    ]
    emit('chat.output', {
      node_id: chatId,
      prompt_id: promptId,
      message_id: `${promptId}:${chatId}:assistant:0`,
      kind: 'assistant',
      text: '<image>cat</image>',
      replacements,
    })
    expect(session.messages.value).toHaveLength(1)
    expect(session.messages.value[0].replacements).toEqual(replacements)
    wrapper.unmount()
    expect(mocks.cancelJob).not.toHaveBeenCalled()
    mocks.cancelJob.mockResolvedValueOnce({ cancelled: true })
    graph.remove(chat)
    expect(mocks.cancelJob).toHaveBeenCalledExactlyOnceWith(promptId)
    api.dispatchCustomEvent('progress_text', {
      nodeId: generatorId,
      prompt_id: promptId,
      text: 'late',
    })
    expect(session.messages.value[0].text).toBe('<image>cat</image>')
  })

  it('handles a terminal event before the HTTP response and never adopts an unknown waiter', async () => {
    const { session, chat, generator, source } = setup()
    await flushPromises()
    const waiter = {
      prompt_id: 'another-workflow',
      request_id: 'same-node',
      node_id: String(chat.id),
      input_node_id: String(source.id),
      generator_node_id: String(generator.id),
      filename: 'chat',
      history: [],
    }
    emit('chat.waiting', waiter)
    expect(session.run.value.phase).toBe('idle')
    mocks.queuePrompt.mockImplementation((promptId: string) => {
      emit('execution_error', { prompt_id: promptId })
    })
    session.draft.value = 'keep this draft'
    await session.send()
    expect(session.run.value.phase).toBe('idle')
    expect(session.draft.value).toBe('keep this draft')
  })

  it('releases a cancelled queued turn without an execution event', async () => {
    const { session } = setup()
    await flushPromises()
    mocks.queuePrompt.mockResolvedValue(undefined)
    mocks.cancelJob.mockResolvedValue({ cancelled: true })
    session.draft.value = 'first'
    await session.send()
    expect(session.run.value.phase).toBe('turn')
    await session.stop()
    expect(session.canSend.value).toBe(true)
  })

  it('sends the first message if Stop is refused after its waiter arrives', async () => {
    const { session, chat, source, generator } = setup()
    await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
    let refuse!: (result: { cancelled: boolean }) => void
    const cancellation = new Promise<{ cancelled: boolean }>((resolve) => {
      refuse = resolve
    })
    mocks.cancelJob.mockReturnValueOnce(cancellation)
    mocks.fetchApi.mockImplementation(async (url: string) => {
      if (url.startsWith('/jobs/'))
        return Response.json({ status: 'in_progress' })
      if (url === '/chat/input') return Response.json({ request_id: 'first' })
      return Response.json([])
    })
    session.draft.value = 'first message'
    await session.send()
    const promptId: string = mocks.queuePrompt.mock.calls[0][0]
    const stopping = session.stop()
    emit('chat.waiting', {
      prompt_id: promptId,
      request_id: 'first',
      node_id: String(chat.id),
      input_node_id: String(source.id),
      generator_node_id: String(generator.id),
      filename: 'chat',
      history: [],
    })
    expect(session.draft.value).toBe('first message')
    refuse({ cancelled: false })
    await stopping
    await vi.waitFor(() => expect(session.draft.value).toBe(''))
  })

  it.for(['unchanged', 'edited back'] as const)(
    'settles accepted input after the turn finishes with an %s draft',
    async (draftState) => {
      const { session, chat, source, generator } = setup()
      await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
      let respond!: (response: Response) => void
      const input = new Promise<Response>((resolve) => {
        respond = resolve
      })
      mocks.fetchApi.mockImplementation(async (url: string) =>
        url === '/chat/input' ? input : Response.json([]),
      )
      session.draft.value = 'hello'
      await session.send()
      const promptId: string = mocks.queuePrompt.mock.calls[0][0]
      emit('chat.waiting', {
        prompt_id: promptId,
        request_id: 'first-request',
        node_id: String(chat.id),
        input_node_id: String(source.id),
        generator_node_id: String(generator.id),
        filename: 'chat',
        history: [],
      })
      if (draftState === 'edited back') {
        session.draft.value = 'temporary edit'
        session.draft.value = 'hello'
      }
      emit('execution_interrupted', { prompt_id: promptId })
      expect(session.canSend.value).toBe(false)
      respond(Response.json({ request_id: 'first-request' }))
      await vi.waitFor(() =>
        expect(session.draft.value).toBe(
          draftState === 'unchanged' ? '' : 'hello',
        ),
      )
      if (draftState === 'edited back')
        await vi.waitFor(() => expect(session.canSend.value).toBe(true))
    },
  )

  it('cancels a late waiter after Stop releases the draft and the node is removed', async () => {
    const { session, chat, source, generator, graph } = setup()
    await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
    mocks.queuePrompt.mockRejectedValueOnce(new Error('Connection lost'))
    mocks.cancelJob
      .mockResolvedValueOnce({ cancelled: false })
      .mockResolvedValueOnce({ cancelled: true })
    mocks.fetchApi.mockImplementation(async (url: string) =>
      url.startsWith('/jobs/')
        ? new Response(null, { status: 404 })
        : Response.json([]),
    )
    session.draft.value = 'keep this draft'
    await session.send()
    const promptId: string = mocks.queuePrompt.mock.calls[0][0]
    expect(session.canSend.value).toBe(false)
    await session.stop()
    expect(session.canSend.value).toBe(true)
    expect(session.draft.value).toBe('keep this draft')
    graph.remove(chat)
    emit('chat.waiting', {
      prompt_id: promptId,
      request_id: 'late-request',
      node_id: String(chat.id),
      input_node_id: String(source.id),
      generator_node_id: String(generator.id),
      filename: 'chat',
      history: [],
    })
    expect(mocks.cancelJob.mock.calls).toEqual([[promptId], [promptId]])
    expect(
      mocks.fetchApi.mock.calls.some(([url]) => url === '/chat/input'),
    ).toBe(false)
    expect(mocks.queuePrompt).toHaveBeenCalledOnce()
  })

  it('ignores unscoped progress after reconnect until an execution starts on the new socket', async () => {
    const { session, generator } = setup()
    await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
    session.draft.value = 'first'
    await session.send()
    const promptId: string = mocks.queuePrompt.mock.calls[0][0]
    const nodeId = String(generator.id)
    emit('execution_start', { prompt_id: promptId })
    emit('progress_text', { nodeId, text: 'my reply' })
    expect(session.messages.value.map(({ text }) => text)).toEqual(['my reply'])

    emit('reconnecting', null)
    emit('reconnected', null)
    emit('progress_text', { nodeId, text: 'other job' })
    expect(session.messages.value.map(({ text }) => text)).toEqual(['my reply'])

    emit('progress_text', { nodeId, prompt_id: promptId, text: 'my update' })
    expect(session.messages.value.map(({ text }) => text)).toEqual([
      'my update',
    ])
  })

  it('unlocks an accepted turn after reconnect confirms that the job is gone', async () => {
    const { session } = setup()
    await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
    session.draft.value = 'keep this draft'
    await session.send()
    expect(session.canSend.value).toBe(false)

    mocks.fetchApi.mockImplementation(async (url: string) =>
      url.startsWith('/jobs/')
        ? new Response(null, { status: 404 })
        : Response.json([]),
    )
    emit('reconnecting', null)
    emit('reconnected', null)
    await vi.waitFor(() => expect(session.canSend.value).toBe(true))
    expect(session.draft.value).toBe('keep this draft')
  })

  it.for(['closed request', 'unseen request'] as const)(
    'handles a reconnect snapshot with a %s',
    async (scenario) => {
      const { session, chat, generator, source, filename } = setup()
      await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
      let respond!: (response: Response) => void
      const snapshot = new Promise<Response>((resolve) => {
        respond = resolve
      })
      mocks.fetchApi.mockImplementation((url: string) => {
        if (url.startsWith('/chat/waiting?')) return snapshot
        if (url === '/chat/input')
          return Promise.resolve(Response.json({ request_id: 'waiting' }))
        return Promise.resolve(Response.json([]))
      })
      mocks.queuePrompt.mockResolvedValue(undefined)
      session.draft.value = 'first'
      await session.send()
      const promptId: string = mocks.queuePrompt.mock.calls[0][0]
      const waiter = {
        prompt_id: promptId,
        request_id: 'waiting',
        node_id: String(chat.id),
        input_node_id: String(source.id),
        generator_node_id: String(generator.id),
        filename: 'chat',
        history: [],
      }
      filename.value = 'next-conversation'
      void session.loadHistory(true)
      emit('chat.input_closed', waiter)
      emit('reconnected', null)
      await vi.waitFor(() =>
        expect(mocks.fetchApi).toHaveBeenCalledWith(
          '/chat/waiting?client_id=rattus',
          undefined,
        ),
      )
      const requestId = scenario === 'closed request' ? 'waiting' : 'unseen'
      respond(
        Response.json([
          {
            ...waiter,
            request_id: requestId,
            history: [
              {
                message_id: 'from-snapshot',
                kind: 'assistant',
                text: 'snapshot reply',
              },
            ],
          },
        ]),
      )
      if (scenario === 'unseen request') {
        await vi.waitFor(() => expect(session.draft.value).toBe(''))
        expect(session.messages.value.map(({ text }) => text)).toEqual([
          'snapshot reply',
        ])
      } else {
        await flushPromises()
        expect(session.draft.value).toBe('first')
        expect(session.messages.value).toEqual([])
      }
    },
  )

  it('retires a missed waiter on reconnect and picks up completion on the next queue update', async () => {
    const { session, chat, generator, source } = setup()
    await vi.waitFor(() => expect(session.run.value.phase).toBe('idle'))
    let jobStatus = 'in_progress'
    mocks.fetchApi.mockImplementation(async (url: string) => {
      if (url === '/chat/input') return new Response(null, { status: 404 })
      if (url.startsWith('/jobs/')) return Response.json({ status: jobStatus })
      return Response.json([])
    })
    session.draft.value = 'first'
    await session.send()
    const promptId: string = mocks.queuePrompt.mock.calls[0][0]
    emit('chat.waiting', {
      prompt_id: promptId,
      request_id: 'lost-close',
      node_id: String(chat.id),
      input_node_id: String(source.id),
      generator_node_id: String(generator.id),
      filename: 'chat',
      history: [],
    })
    await vi.waitFor(() => expect(session.canSend.value).toBe(true))
    session.draft.value = 'next turn'
    emit('reconnected', null)
    await vi.waitFor(() => expect(session.canSend.value).toBe(false))
    await flushPromises()
    jobStatus = 'completed'
    emit('status', { status: { exec_info: { queue_remaining: 0 } } })
    await vi.waitFor(() => expect(session.canSend.value).toBe(true))
    expect(session.draft.value).toBe('next turn')
  })
})
