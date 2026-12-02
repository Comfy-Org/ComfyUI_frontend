import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { ComfyApiWorkflow } from '@/platform/workflow/validation/schemas/workflowSchema'
import {
  assistantPreview,
  chatTurn,
  connectChat,
  messageParts,
  restoreMessages,
  upsertMessage
} from '@/utils/chatUtil'
import type { TranscriptMessage } from '@/utils/chatUtil'

beforeEach(() => setActivePinia(createPinia()))

function message(text: string): TranscriptMessage {
  return { message_id: 'reply', kind: 'assistant', text, replacements: [] }
}

describe('chat graph', () => {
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
    expect(Object.keys(chatTurn(output, '3').output)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5'
    ])
    expect(chatTurn(output, '3').generatorId).toBe('2')
    expect(() => chatTurn({ '3': output['3'] }, '3')).toThrow('Generate Text')
  })

  it('adds Chat Input and state links once without a back-edge or renamed nodes', () => {
    const graph = new LGraph()
    const generator = new LGraphNode('Generate Text')
    generator.type = 'TextGenerateV2'
    generator.addInput('prompt', 'STRING')
    generator.addInput('model_state', 'MODEL_STATE')
    generator.addOutput('text', 'STRING')
    generator.addOutput('thinking', 'STRING')
    generator.addOutput('state', 'MODEL_STATE')
    generator.addWidget('text', 'prompt', 'existing draft', () => {})
    const chat = new LGraphNode('Chat')
    chat.addInput('text', 'STRING')
    chat.addInput('model_state', 'MODEL_STATE')
    chat.addInput('user_message', 'STRING')
    graph.add(generator)
    graph.add(chat)
    generator.connect(0, chat, 0)
    const input = new LGraphNode('Chat Input')
    input.type = 'ChatInput'
    input.addOutput('text', 'STRING')
    input.addOutput('model_state', 'MODEL_STATE')
    const create = vi.spyOn(LiteGraph, 'createNode').mockReturnValue(input)
    expect(connectChat(chat)).toBe('existing draft')
    connectChat(chat)
    expect(create).toHaveBeenCalledOnce()
    expect(graph.nodes).toHaveLength(3)
    expect(generator.getInputNode(0)).toBe(input)
    expect(generator.getInputNode(1)).toBe(input)
    expect(chat.getInputNode(1)).toBe(generator)
    expect(chat.getInputNode(2)).toBe(input)
    expect(input.inputs).toHaveLength(0)
  })
})

describe('chat transcript', () => {
  it('hides reasoning while streaming and uses a final reply to replace its preview', () => {
    expect(assistantPreview('private reasoning', true)).toBe('')
    expect(assistantPreview('<think>private', false)).toBe('')
    expect(assistantPreview('private</think>\nhello', true)).toBe('hello')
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
    const history = [
      { message_id: 'reply', kind: 'assistant' as const, text: current.text }
    ]
    expect(restoreMessages(history, [current])[0].replacements).toBe(
      current.replacements
    )
    const restored = restoreMessages(history, [message('unsaved')])
    expect(messageParts(restored[0])).toEqual([
      { key: 'text:0', text: '[Image]' }
    ])
    expect(messageParts(message('before <image>unfinished'))).toEqual([
      { key: 'text:0', text: 'before ⏳ Rendering image…' }
    ])
    expect(
      messageParts({ ...message('<image>literal'), kind: 'user' })
    ).toEqual([{ key: 'text:0', text: '<image>literal' }])
  })
})
