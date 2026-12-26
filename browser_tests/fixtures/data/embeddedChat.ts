import type { ObjectInfoResponse } from '@comfyorg/object-info-parser'

export const conversationFilename = 'embedded-chat-e2e'
export const chatModel = 'embedded-chat-fixture.safetensors'

export const embeddedChatNodes = {
  Chat: {
    name: 'Chat',
    display_name: 'Chat',
    category: 'text/chat',
    python_module: 'comfy_extras.nodes_chat',
    description: '',
    output_node: true,
    output: [],
    input: {
      required: {
        text: ['STRING', { forceInput: true }],
        filename: ['STRING', { default: '', socketless: true }],
      },
      optional: {
        filename_prefix: [
          'STRING',
          {
            default: 'chat/snapshot',
            socketless: true,
          },
        ],
        model_state: ['MODEL_STATE', {}],
        user_message: ['STRING', { forceInput: true }],
        metadata: ['STRING', { default: '{}', socketless: true }],
      },
    },
  },
  ChatInput: {
    name: 'ChatInput',
    display_name: 'Chat Input',
    category: 'text/chat',
    python_module: 'comfy_extras.nodes_chat',
    description: '',
    output_node: false,
    output: ['STRING', 'MODEL_STATE'],
    output_name: ['text', 'model_state'],
    input: { required: {} },
  },
  TextGenerateV2: {
    name: 'TextGenerateV2',
    display_name: 'Generate Text',
    category: 'text',
    python_module: 'comfy_extras.nodes_textgen',
    description: '',
    output_node: false,
    output: ['STRING', 'STRING', 'MODEL_STATE'],
    output_name: ['generated_text', 'thinking', 'model_state'],
    input: {
      required: {
        clip: ['CLIP', {}],
        prompt: ['STRING', { default: '', multiline: true }],
        max_length: ['INT', { default: 512, min: 1, max: 32768 }],
        sampling_mode: [
          'COMFY_DYNAMICCOMBO_V3',
          { options: [{ key: 'off', inputs: { required: {} } }] },
        ],
      },
      optional: {
        thinking: ['BOOLEAN', { default: false }],
        model_state: ['MODEL_STATE', {}],
      },
    },
  },
} satisfies ObjectInfoResponse
