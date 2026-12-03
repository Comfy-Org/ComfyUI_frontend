import { fromPartial } from '@total-typescript/shoehorn'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ComfyApiWorkflow } from '@comfyorg/graph-model/workflowSchema'
import { chatExtension } from '@/extensions/core/chat'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import * as appInstance from '@/scripts/appInstance'
import {
  assistantPreview,
  chatTurn,
  connectChat,
  messageParts,
  restoreMessages,
  upsertMessage
} from '@/utils/chatUtil'
import type { TranscriptMessage } from '@/utils/chatUtil'
import { graphToPrompt } from '@/utils/executionUtil'

vi.mock(import('@/composables/node/useChatNode'), () => ({
  useChatNode: vi.fn()
}))

function message(text: string): TranscriptMessage {
  return { message_id: 'reply', kind: 'assistant', text, replacements: [] }
}

class ChatInputNode extends LGraphNode {
  constructor() {
    super('Chat Input', 'ChatInput')
    this.comfyClass = 'ChatInput'
    this.addOutput('text', 'STRING')
    this.addOutput('model_state', 'MODEL_STATE')
  }
}

function addGenerator(graph: LGraph) {
  const generator = new LGraphNode('Generate Text', 'TextGenerateV2')
  generator.comfyClass = 'TextGenerateV2'
  generator.addInput('prompt', 'STRING')
  generator.addInput('model_state', 'MODEL_STATE')
  generator.addOutput('text', 'STRING')
  generator.addOutput('thinking', 'STRING')
  generator.addOutput('model_state', 'MODEL_STATE')
  graph.add(generator)
  return generator
}

function addChat(graph: LGraph) {
  const chat = new LGraphNode('Chat', 'Chat')
  chat.comfyClass = 'Chat'
  chat.addInput('text', 'STRING')
  chat.addInput('model_state', 'MODEL_STATE')
  chat.addInput('user_message', 'STRING')
  graph.add(chat)
  return chat
}

describe('chat graph', () => {
  beforeEach(() => LiteGraph.registerNodeType('ChatInput', ChatInputNode))

  it('keeps the Chat dependencies and inline-media branch, not unrelated outputs', () => {
    const output: ComfyApiWorkflow = {
      '1': {
        class_type: 'ChatInput',
        inputs: {},
        _meta: { title: 'Chat Input' }
      },
      '2': {
        class_type: 'TextGenerateV2',
        _meta: { title: 'Generate Text' },
        inputs: { prompt: ['1', 0], model_state: ['1', 1] }
      },
      '3': {
        class_type: 'Chat',
        _meta: { title: 'Chat' },
        inputs: { text: ['2', 0], 'media.media0': ['5', 0] }
      },
      '4': {
        class_type: 'RegexExtract',
        inputs: { string: ['2', 0] },
        _meta: { title: 'Extract Text' }
      },
      '5': {
        class_type: 'ImageBranch',
        inputs: { prompt: ['4', 1] },
        _meta: { title: 'Image Branch' }
      },
      '6': {
        class_type: 'SaveImage',
        inputs: {},
        _meta: { title: 'Save Image' }
      }
    }
    const turn = chatTurn(output, '3')
    assert(turn.ok)
    expect(Object.keys(turn.output)).toEqual(['1', '2', '3', '4', '5'])
    expect(turn.generatorId).toBe('2')
    expect(chatTurn({ '3': output['3'] }, '3')).toEqual({
      ok: false,
      reason: 'generator'
    })
  })

  it.for([
    {
      name: 'prompt from the wrong Chat Input output',
      generator: { prompt: ['1', 1] },
      chat: {}
    },
    {
      name: 'generator state from a different Chat Input',
      generator: { model_state: ['4', 1] },
      chat: {}
    },
    {
      name: 'a second Chat Input in a media branch',
      generator: {},
      chat: { 'media.media0': ['5', 0] }
    }
  ])('rejects $name before queuing', ({ generator, chat }) => {
    const output: ComfyApiWorkflow = {
      '1': { class_type: 'ChatInput', inputs: {} },
      '2': {
        class_type: 'TextGenerateV2',
        inputs: { prompt: ['1', 0], ...generator }
      },
      '3': { class_type: 'Chat', inputs: { text: ['2', 0], ...chat } },
      '4': { class_type: 'ChatInput', inputs: {} },
      '5': { class_type: 'ImageBranch', inputs: { prompt: ['4', 0] } }
    }

    expect(chatTurn(output, '3')).toEqual({ ok: false, reason: 'input' })
  })

  it('adds one Chat Input and serializes the complete turn with no back-edge', async () => {
    const graph = new LGraph()
    const generator = addGenerator(graph)
    generator.addWidget('text', 'prompt', 'existing draft', () => {})
    const chat = addChat(graph)
    generator.connect(0, chat, 'text')

    expect(connectChat(chat)).toBe('existing draft')
    expect(connectChat(chat)).toBe('')

    expect(graph.nodes).toHaveLength(3)
    const input = graph.nodes.find((node) => node.type === 'ChatInput')
    assert.exists(input)
    const { output } = await graphToPrompt(graph)
    expect(output[String(input.id)]).toMatchObject({
      inputs: {},
      _meta: { title: 'Chat Input' }
    })
    expect(output[String(generator.id)].inputs).toEqual({
      prompt: [String(input.id), 0],
      model_state: [String(input.id), 1]
    })
    expect(output[String(chat.id)].inputs).toEqual({
      text: [String(generator.id), 0],
      model_state: [String(generator.id), 2],
      user_message: [String(input.id), 0]
    })
  })

  it('drops old automatic dependencies from the turn after replacing the generator', async () => {
    const graph = new LGraph()
    const original = addGenerator(graph)
    const chat = addChat(graph)
    original.connect(0, chat, 'text')
    connectChat(chat)
    const replacement = addGenerator(graph)
    const input = new ChatInputNode()
    graph.add(input)
    input.connect(0, replacement, 'prompt')

    replacement.connect(0, chat, 'text')
    connectChat(chat)

    const { output } = await graphToPrompt(graph)
    const turn = chatTurn(output, String(chat.id))
    assert(turn.ok)
    expect(Object.keys(turn.output)).toEqual([
      String(chat.id),
      String(replacement.id),
      String(input.id)
    ])
  })

  it.for(['model_state', 'user_message'])(
    'preserves a manually reconnected %s link and rejects the stale turn',
    async (slot) => {
      const graph = new LGraph()
      const original = addGenerator(graph)
      const chat = addChat(graph)
      original.connect(0, chat, 'text')
      connectChat(chat)
      const slotIndex = chat.findInputSlot(slot)
      const wired = chat.getInputLink(slotIndex)
      const source = chat.getInputNode(slotIndex)
      assert.exists(wired)
      assert.exists(source)
      const manual = source.connect(wired.origin_slot, chat, slot)
      assert.exists(manual)
      const replacement = addGenerator(graph)
      replacement.connect(0, chat, 'text')

      connectChat(chat)

      expect(chat.getInputLink(slotIndex)).toBe(manual)
      const { output } = await graphToPrompt(graph)
      expect(chatTurn(output, String(chat.id))).toEqual({
        ok: false,
        reason: 'input'
      })
    }
  )

  it('wires Chat in a nested subgraph of the configured workflow, not the active workflow', async () => {
    const root = new LGraph()
    const outer = createTestSubgraph({ rootGraph: root })
    root.add(createTestSubgraphNode(outer))
    const inner = createTestSubgraph({ rootGraph: root })
    outer.add(createTestSubgraphNode(inner, { parentGraph: outer }))
    const generator = addGenerator(inner)
    const chat = addChat(inner)
    const app = fromPartial<ReturnType<typeof appInstance.useApp>>({
      graph: new LGraph(),
      configuringGraph: true
    })
    vi.spyOn(appInstance, 'useApp').mockReturnValue(app)
    chatExtension.nodeCreated?.(chat, app)
    generator.connect(0, chat, 'text')

    await chatExtension.afterConfigureGraph?.([], app, {
      graph: root,
      workflow: null
    })

    expect(generator.getInputNode(0)?.type).toBe('ChatInput')
    expect(inner.nodes).toHaveLength(3)
    expect(app.graph.nodes).toHaveLength(0)
    inner.remove(chat)
  })
})

describe('chat transcript', () => {
  it('hides reasoning while streaming and uses a final reply to replace its preview', () => {
    expect(assistantPreview('private reasoning', { thinking: true })).toBe('')
    expect(assistantPreview('<think>private', { thinking: false })).toBe('')
    expect(assistantPreview('private</think>\nhello', { thinking: true })).toBe(
      'hello'
    )
    const messages = upsertMessage([message('hel')], message('hello'))
    expect(messages).toEqual([message('hello')])
  })

  it('uses Python code-point offsets for inline media after an emoji', () => {
    const value = message('Look 😀 <image>cat</image> done')
    value.replacements = [
      {
        start: 7,
        end: 25,
        items: [
          { kind: 'image', filename: 'cat.png', subfolder: '', type: 'temp' }
        ]
      }
    ]
    expect(messageParts(value)).toEqual([
      { key: 'text:0', text: 'Look 😀 ' },
      { key: 'media:7:25', items: value.replacements[0].items },
      { key: 'text:25', text: ' done' }
    ])
  })

  it('restores saved text, drops unsaved entries and preserves available live media', () => {
    const current = message('<image>cat</image>')
    current.replacements = [
      {
        start: 0,
        end: 18,
        items: [
          { kind: 'image', filename: 'cat.png', subfolder: '', type: 'temp' }
        ]
      }
    ]
    const question = {
      message_id: 'question',
      kind: 'user' as const,
      text: 'Show me a cat'
    }
    const history = [
      question,
      { message_id: 'reply', kind: 'assistant' as const, text: current.text }
    ]
    const unsaved = { ...message('unsaved'), message_id: 'unsaved' }
    expect(restoreMessages(history, [current, unsaved])).toEqual([
      { ...question, historical: true, replacements: [] },
      { ...current, historical: true }
    ])
    const [, restoredReply] = restoreMessages(history, [unsaved])
    expect(messageParts(restoredReply)).toEqual([
      { key: 'text:0', text: '[Image]' }
    ])
  })

  it('shows a placeholder for unfinished assistant media without changing user text', () => {
    expect(messageParts(message('before <image>unfinished'))).toEqual([
      { key: 'text:0', text: 'before ⏳ Rendering image…' }
    ])
    expect(
      messageParts({ ...message('<image>literal'), kind: 'user' })
    ).toEqual([{ key: 'text:0', text: '<image>literal' }])
  })
})
