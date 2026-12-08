import { assert, describe, expect, it } from 'vitest'

import type { AgentMessages } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import {
  toTurnId,
  zAgentMessages
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { normalizeAgentTranscript, openPendingAsk } from './agentTranscript'

const row = (
  seq: number,
  role: AgentMessages[number]['role'],
  turnId: string,
  text: string,
  id: string
): AgentMessages[number] => ({
  id,
  thread_id: 'thread-1',
  seq,
  role,
  status: 'complete',
  turn_id: turnId,
  content: { text }
})

describe('normalizeAgentTranscript', () => {
  it('restores a skill and adjacent workflow references in their original order from message text', () => {
    const message = row(1, 'user', 'turn-a', '', 'row-1')
    message.content = {
      text: 'Use [A](workflow://wf-a)[Use the saved skill /portrait](skill://portrait?description=Use%20defaults)[B](workflow://wf-b) today',
      workflow_references: [
        { workflow_id: 'wf-a', name: 'A' },
        { workflow_id: 'wf-b', name: 'B' }
      ]
    }
    const transcript = normalizeAgentTranscript([message])
    expect(transcript.userTexts.get(toTurnId('turn-a'))).toBe('Use  today')
    expect(transcript.userWorkflowReferences.get(toTurnId('turn-a'))).toEqual([
      { id: 'wf-a', name: 'A', textOffset: 4 },
      { id: 'wf-b', name: 'B', textOffset: 4 }
    ])
    expect(transcript).toMatchObject({
      userSkillReferences: new Map([
        [
          'turn-a',
          {
            name: 'portrait',
            description: 'Use defaults',
            textOffset: 4,
            workflowIndex: 1
          }
        ]
      ])
    })
  })

  it('restores inline reference positions from the persisted message text', () => {
    const message = row(1, 'user', 'turn-a', '', 'row-1')
    message.content = {
      text: 'Copy [A](workflow://wf-a) into [B](workflow://wf-b).',
      workflow_references: [
        { workflow_id: 'wf-a', name: 'A' },
        { workflow_id: 'wf-b', name: 'B', unavailable: true }
      ]
    }
    const transcript = normalizeAgentTranscript([message])

    expect(transcript.userTexts.get(toTurnId('turn-a'))).toBe('Copy  into .')
    expect(transcript.userWorkflowReferences.get(toTurnId('turn-a'))).toEqual([
      { id: 'wf-a', name: 'A', textOffset: 5 },
      { id: 'wf-b', name: 'B', unavailable: true, textOffset: 11 }
    ])
  })

  it('ignores empty workflow ids when restoring the latest target', () => {
    const target = {
      ...row(1, 'user', 'turn-a', 'Edit A', 'row-1'),
      workflow_id: 'wf-a'
    }
    const detached = {
      ...row(2, 'user', 'turn-b', 'Hello', 'row-2'),
      workflow_id: ''
    }
    expect(
      normalizeAgentTranscript([detached]).latestWorkflowId
    ).toBeUndefined()
    expect(normalizeAgentTranscript([target, detached]).latestWorkflowId).toBe(
      'wf-a'
    )
  })

  it('restores the latest workflow target from an assistant row when no user row exists', () => {
    const assistant = {
      ...row(1, 'assistant', 'turn-agent', 'Want me to wire it up?', 'row-1'),
      workflow_id: 'wf-agent-started'
    }
    expect(normalizeAgentTranscript([assistant]).latestWorkflowId).toBe(
      'wf-agent-started'
    )
  })
  it('orders rows by sequence and groups them by stable turn identity', () => {
    const transcript = normalizeAgentTranscript([
      row(4, 'assistant', 'turn-b', 'Second reply', 'row-4'),
      row(2, 'assistant', 'turn-a', 'First reply', 'row-2'),
      row(1, 'user', 'turn-a', 'First prompt', 'row-1'),
      row(3, 'user', 'turn-b', 'Second prompt', 'row-3')
    ])

    expect(transcript.messages.map((message) => message.id)).toEqual([
      'turn-a',
      'turn-b'
    ])
    expect(transcript.userTexts.get(toTurnId('turn-a'))).toBe('First prompt')
    expect(transcript.messages[0].parts).toEqual([
      { type: 'text', text: 'First reply', state: 'done' }
    ])
    expect(transcript.rowIds).toEqual(
      new Set(['row-1', 'row-2', 'row-3', 'row-4'])
    )
  })

  it('keeps message identity stable when persisted row ids change', () => {
    const first = normalizeAgentTranscript([
      row(1, 'user', 'turn-a', 'Prompt', 'user-row-v1'),
      row(2, 'assistant', 'turn-a', 'Reply', 'assistant-row-v1')
    ])
    const refreshed = normalizeAgentTranscript([
      row(1, 'user', 'turn-a', 'Prompt', 'user-row-v2'),
      row(2, 'assistant', 'turn-a', 'Reply', 'assistant-row-v2')
    ])

    expect(refreshed.messages[0].id).toBe(first.messages[0].id)
    expect(refreshed.messages[0].id).toBe('turn-a')
    expect(refreshed.assistantTurnIds).toEqual(new Set(['turn-a']))
  })

  it('keeps user-only turns while ignoring non-text transcript content', () => {
    const userOnly = row(1, 'user', 'turn-a', 'Prompt', 'row-1')
    const toolRow = row(2, 'tool', 'turn-a', '', 'row-2')
    toolRow.content = { result: { nodeCount: 2 } }

    const transcript = normalizeAgentTranscript([toolRow, userOnly])

    expect(transcript.messages).toEqual([
      {
        id: 'turn-a',
        role: 'assistant',
        parts: [],
        thinking: false,
        streaming: false
      }
    ])
    expect(transcript.userTexts.get(toTurnId('turn-a'))).toBe('Prompt')
    expect(transcript.assistantTurnIds).toEqual(new Set())
    expect(transcript.rowIds).toEqual(new Set(['row-1', 'row-2']))
  })

  it('keeps a streaming assistant row pending even without a run approval ask', () => {
    const streamingRow = {
      ...row(2, 'assistant', 'turn-a', 'Partial reply', 'assistant-row'),
      status: 'streaming' as const
    }

    const transcript = normalizeAgentTranscript([
      row(1, 'user', 'turn-a', 'Prompt', 'user-row'),
      streamingRow
    ])

    assert.exists(transcript.pending)
    expect(transcript.pending.messageId).toBe('assistant-row')
    expect(transcript.pending.message).toBe(transcript.messages[0])
    expect(transcript.messages[0]).toMatchObject({
      streaming: true,
      parts: [{ type: 'text', text: 'Partial reply', state: 'done' }]
    })
  })

  it('concatenates assistant rows in sequence order within a turn', () => {
    const transcript = normalizeAgentTranscript([
      row(3, 'assistant', 'turn-a', 'Second', 'row-3'),
      row(1, 'user', 'turn-a', 'Prompt', 'row-1'),
      row(2, 'assistant', 'turn-a', 'First', 'row-2')
    ])

    expect(transcript.messages[0].parts).toEqual([
      { type: 'text', text: 'First', state: 'done' },
      { type: 'text', text: 'Second', state: 'done' }
    ])
  })

  it('restores a user attachment preview from persisted content.attachments', () => {
    const message = row(1, 'user', 'turn-a', 'check this image', 'row-1')
    message.content = {
      text: 'check this image',
      attachments: ['ComfyUI_00002_.png'],
      attachment_refs: [
        { name: 'ComfyUI_00002_.png', id: 'asset-1', kind: 'image' }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.userAttachments.get(toTurnId('turn-a'))).toEqual([
      {
        name: 'ComfyUI_00002_.png',
        ref: 'ComfyUI_00002_.png',
        id: 'asset-1',
        kind: 'image'
      }
    ])
  })

  it('falls back to attachment_refs names when content.attachments is absent', () => {
    const message = row(1, 'user', 'turn-a', 'check this image', 'row-1')
    message.content = {
      text: 'check this image',
      attachment_refs: [{ name: 'ComfyUI_00002_.png', kind: 'image' }]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.userAttachments.get(toTurnId('turn-a'))).toEqual([
      { name: 'ComfyUI_00002_.png', ref: 'ComfyUI_00002_.png', kind: 'image' }
    ])
  })

  it('keeps an empty attachments list authoritative over stale refs', () => {
    const message = row(1, 'user', 'turn-a', 'no attachment', 'row-1')
    message.content = {
      attachments: [],
      attachment_refs: [{ name: 'stale.png', kind: 'image' }]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.userAttachments.get(toTurnId('turn-a'))).toBeUndefined()
  })

  it('uses a persisted display name without changing the storage ref', () => {
    const message = row(1, 'user', 'turn-a', '', 'row-1')
    message.content = {
      text: 'inspect this',
      attachments: ['content-hash'],
      attachment_refs: [
        {
          name: 'content-hash',
          display_name: 'Beach photo.png',
          id: 'asset-1',
          kind: 'image'
        }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.userAttachments.get(toTurnId('turn-a'))).toEqual([
      {
        name: 'Beach photo.png',
        ref: 'content-hash',
        id: 'asset-1',
        kind: 'image'
      }
    ])
  })

  it('leaves userAttachments empty for a turn with no attachment fields', () => {
    const message = row(1, 'user', 'turn-a', 'no attachments here', 'row-1')

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.userAttachments.has(toTurnId('turn-a'))).toBe(false)
  })

  it.for([
    {
      content: { attachments: [null, 17, 'first.png', 'second.mp4'] },
      expected: [
        { name: 'first.png', ref: 'first.png' },
        { name: 'second.mp4', ref: 'second.mp4' }
      ]
    },
    {
      content: {
        attachments: null,
        attachment_refs: [
          null,
          false,
          {},
          { name: 17 },
          { name: 'fallback.jpg' }
        ]
      },
      expected: [{ name: 'fallback.jpg', ref: 'fallback.jpg' }]
    },
    {
      content: { attachment_refs: { name: 'not-an-array.png' } },
      expected: undefined
    }
  ])(
    'ignores malformed attachment metadata: $content',
    ({ content, expected }) => {
      const message = row(1, 'user', 'turn-a', '', 'row-1')
      message.content = content

      const transcript = normalizeAgentTranscript([message])

      expect(transcript.userAttachments.get(toTurnId('turn-a'))).toEqual(
        expected
      )
    }
  )

  it.for([
    {
      label: 'several files in their recorded order',
      attachments: ['poster.png', 'clip.mp4', 'score.mp3'],
      expected: [
        { name: 'poster.png', ref: 'poster.png' },
        { name: 'clip.mp4', ref: 'clip.mp4' },
        { name: 'score.mp3', ref: 'score.mp3' }
      ]
    },
    {
      label: 'the same filename twice, uncollapsed',
      attachments: ['crop.png', 'crop.png'],
      expected: [
        { name: 'crop.png', ref: 'crop.png' },
        { name: 'crop.png', ref: 'crop.png' }
      ]
    }
  ])('restores $label', ({ attachments, expected }) => {
    const message = row(1, 'user', 'turn-a', 'use these', 'row-1')
    message.content = { text: 'use these', attachments }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.userAttachments.get(toTurnId('turn-a'))).toEqual(expected)
  })

  it('restores an attachment-only turn that carries no prompt text', () => {
    const message = row(1, 'user', 'turn-a', '', 'row-1')
    message.content = { attachments: ['silent.png'] }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.userTexts.get(toTurnId('turn-a'))).toBe('')
    expect(transcript.userAttachments.get(toTurnId('turn-a'))).toEqual([
      { name: 'silent.png', ref: 'silent.png' }
    ])
  })

  it("keeps a turn's attachments off a sibling turn that has none", () => {
    const withFile = row(1, 'user', 'turn-a', 'first', 'row-1')
    withFile.content = { text: 'first', attachments: ['only-here.png'] }

    const transcript = normalizeAgentTranscript([
      withFile,
      row(2, 'assistant', 'turn-a', 'Got it', 'row-2'),
      row(3, 'user', 'turn-b', 'second', 'row-3'),
      row(4, 'assistant', 'turn-b', 'Sure', 'row-4')
    ])

    expect(transcript.userAttachments).toEqual(
      new Map([['turn-a', [{ name: 'only-here.png', ref: 'only-here.png' }]]])
    )
  })

  /** PM-1643 / PM-717: metadata preserved in persisted attachment refs. */
  describe('persisted attachment resolution', () => {
    it('keeps the resolved asset id and media kind the server persisted on a ref', () => {
      const bareDigest = 'a'.repeat(64)
      const message = row(1, 'user', 'turn-a', 'check this clip', 'row-1')
      message.content = {
        text: 'check this clip',
        attachments: [bareDigest],
        attachment_refs: [{ name: bareDigest, id: 'asset-42', kind: 'video' }]
      }

      const transcript = normalizeAgentTranscript([message])

      expect(transcript.userAttachments.get(toTurnId('turn-a'))).toEqual([
        expect.objectContaining({ id: 'asset-42', kind: 'video' })
      ])
    })

    it('resolves a padded name against the trimmed ref the server stored', () => {
      const message = row(1, 'user', 'turn-a', 'check this clip', 'row-1')
      message.content = {
        text: 'check this clip',
        attachments: [' clip.dat '],
        attachment_refs: [{ name: 'clip.dat', id: 'asset-7', kind: 'video' }]
      }

      const transcript = normalizeAgentTranscript([message])

      expect(transcript.userAttachments.get(toTurnId('turn-a'))).toEqual([
        { name: ' clip.dat ', ref: ' clip.dat ', id: 'asset-7', kind: 'video' }
      ])
    })

    it('drops a blank name persisted under attachments', () => {
      const message = row(1, 'user', 'turn-a', '', 'row-1')
      message.content = { attachments: ['', '   ', 'real.png'] }

      const transcript = normalizeAgentTranscript([message])

      expect(transcript.userAttachments.get(toTurnId('turn-a'))).toEqual([
        { name: 'real.png', ref: 'real.png' }
      ])
    })
  })

  it('restores persisted tool calls as ToolPart entries ahead of the reply text', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      text: 'Done',
      tool_calls: [
        {
          id: 'audit-row-uuid-1',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'success',
          duration_ms: 420
        }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toEqual([
      {
        type: 'tool',
        callId: 'call-1',
        name: 'search_nodes',
        state: 'done',
        ok: true,
        durationMs: 420
      },
      { type: 'text', text: 'Done', state: 'done' }
    ])
  })

  it('skips malformed persisted thinking and keeps an entry whose call is missing after the calls', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      text: 'Done',
      thinking: [
        { text: 42 },
        { text: '   ' },
        { text: 'Looking it up.', tool_call_id: 'call-1' },
        { text: 'The audit row is gone.', tool_call_id: 'call-missing' }
      ],
      tool_calls: [
        {
          id: 'audit-row-uuid-1',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'success'
        }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toEqual([
      {
        type: 'thinking',
        text: 'Looking it up.',
        state: 'done',
        toolCallId: 'call-1'
      },
      {
        type: 'tool',
        callId: 'call-1',
        name: 'search_nodes',
        state: 'done',
        ok: true
      },
      {
        type: 'thinking',
        text: 'The audit row is gone.',
        state: 'done',
        toolCallId: 'call-missing'
      },
      { type: 'text', text: 'Done', state: 'done' }
    ])
  })

  it('BE-24672: keeps the truncated mark on a persisted thinking entry the server cut', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      text: 'Done',
      thinking: [
        { text: 'Whole round.' },
        { text: 'Cut round…', truncated: true },
        { text: 'Not cut.', truncated: false }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toEqual([
      { type: 'thinking', text: 'Whole round.', state: 'done' },
      { type: 'thinking', text: 'Cut round…', state: 'done', truncated: true },
      { type: 'thinking', text: 'Not cut.', state: 'done' },
      { type: 'text', text: 'Done', state: 'done' }
    ])
  })

  it('restores persisted thinking whose tool_call_id is an explicit null', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      text: 'Done',
      thinking: [{ text: 'Final round.', tool_call_id: null }]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toEqual([
      { type: 'thinking', text: 'Final round.', state: 'done' },
      { type: 'text', text: 'Done', state: 'done' }
    ])
  })

  it('keeps persisted thinking in order when an earlier entry names a call the transcript lacks', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      text: 'Done',
      thinking: [
        { text: 'Round one.', tool_call_id: 'call-missing' },
        { text: 'Round two.', tool_call_id: 'call-2' },
        { text: 'Final round.' }
      ],
      tool_calls: [
        {
          id: 'audit-row-uuid-2',
          tool_call_id: 'call-2',
          tool_name: 'add_node',
          status: 'success'
        }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(
      transcript.messages[0].parts.map((part) =>
        part.type === 'thinking' ? part.text : part.type
      )
    ).toEqual(['Round one.', 'Round two.', 'tool', 'Final round.', 'text'])
  })

  it('restores a persisted skill name', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      tool_calls: [
        {
          id: 'audit-row-uuid-1',
          tool_call_id: 'call-1',
          tool_name: 'load_skill',
          status: 'success',
          skill: 'comfy-director'
        }
      ]
    }

    const parsed = zAgentMessages.parse([message])

    expect(normalizeAgentTranscript(parsed).messages[0].parts[0]).toMatchObject(
      {
        skill: 'comfy-director'
      }
    )
  })

  it('retains a persisted tool call with a null skill', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      tool_calls: [
        {
          id: 'audit-row-uuid-1',
          tool_call_id: 'call-1',
          tool_name: 'load_skill',
          status: 'success',
          skill: null
        }
      ]
    }

    const parsed = zAgentMessages.parse([message])

    expect(normalizeAgentTranscript(parsed).messages[0].parts[0]).toEqual({
      type: 'tool',
      callId: 'call-1',
      name: 'load_skill',
      state: 'done',
      ok: true,
      durationMs: undefined
    })
  })

  it('keys callId on tool_call_id, matching what live frames key on', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      text: 'Done',
      tool_calls: [
        {
          id: 'audit-row-uuid-1',
          tool_call_id: 'provider-call-1',
          tool_name: 'search_nodes',
          status: 'success'
        }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toEqual([
      {
        type: 'tool',
        callId: 'provider-call-1',
        name: 'search_nodes',
        state: 'done',
        ok: true
      },
      { type: 'text', text: 'Done', state: 'done' }
    ])
  })

  it('falls back to id for callId when a row was recorded before tool_call_id existed', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      text: 'Done',
      tool_calls: [
        { id: 'audit-row-uuid-1', tool_name: 'search_nodes', status: 'success' }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toContainEqual(
      expect.objectContaining({ callId: 'audit-row-uuid-1' })
    )
  })

  describe('resolved_asks', () => {
    const askUser = {
      message_id: 'row-1',
      ask_id: 'ask-1',
      kind: 'ask_user',
      prompt: 'Replace your canvas?',
      options: [
        { id: 'replace', label: 'Replace' },
        { id: 'keep', label: 'Keep' }
      ],
      min_selections: 1,
      max_selections: 1,
      allow_other: false
    }
    const toolCall = (id: string) => ({
      id,
      tool_call_id: id,
      tool_name: 'edit_graph',
      status: 'success'
    })
    const finished = (
      resolvedAsks: unknown,
      status = 'complete'
    ): AgentMessages =>
      zAgentMessages.parse([
        {
          ...row(1, 'assistant', 'turn-a', 'Done', 'row-1'),
          status,
          content: {
            text: 'Done',
            tool_calls: [toolCall('call-1'), toolCall('call-2')]
          },
          resolved_asks: resolvedAsks
        }
      ])
    const shape = (history: AgentMessages) =>
      normalizeAgentTranscript(history).messages[0].parts.map((part) =>
        part.type === 'tool' ? part.callId : part.type
      )

    it('restores an answered card read-only where it sat live', () => {
      const history = finished([
        {
          ...askUser,
          status: 'answered',
          selected: ['keep'],
          after_tool_calls: 1
        }
      ])

      expect(shape(history)).toEqual(['call-1', 'askUser', 'call-2', 'text'])
      expect(
        normalizeAgentTranscript(history).messages[0].parts[1]
      ).toMatchObject({
        askId: 'ask-1',
        resolution: { status: 'answered', selected: ['keep'] }
      })
    })

    it.for(['cancelled', 'expired'])(
      'restores a %s card as closed, after the last tool without a position',
      (status) => {
        const history = finished([{ ...askUser, status, selected: null }])

        expect(shape(history)).toEqual(['call-1', 'call-2', 'askUser', 'text'])
        expect(
          normalizeAgentTranscript(history).messages[0].parts[2]
        ).toMatchObject({ resolution: { status: 'closed' } })
      }
    )

    it('keeps the free-text answer of a card that offered Other', () => {
      const history = finished([
        {
          ...askUser,
          allow_other: true,
          status: 'answered',
          selected: [],
          other_text: 'a red fox'
        }
      ])

      expect(
        normalizeAgentTranscript(history).messages[0].parts[2]
      ).toMatchObject({
        resolution: { status: 'answered', selected: [], otherText: 'a red fox' }
      })
    })

    it('restores a delete card with its outcome', () => {
      const history = finished([
        {
          ...askUser,
          kind: 'delete_approval',
          options: [
            { id: 'delete', label: 'Delete' },
            { id: 'keep', label: 'Keep' }
          ],
          context: { action: 'delete_nodes', nodes: [{ id: '4' }] },
          status: 'answered',
          selected: ['keep'],
          after_tool_calls: 2
        }
      ])

      expect(shape(history)).toEqual([
        'call-1',
        'call-2',
        'deleteApproval',
        'text'
      ])
      expect(
        normalizeAgentTranscript(history).messages[0].parts[2]
      ).toMatchObject({
        type: 'deleteApproval',
        resolution: { status: 'answered', selected: ['keep'] }
      })
    })

    it("places a card by the row's tool calls when one repeats an earlier row's", () => {
      const history = zAgentMessages.parse([
        {
          ...row(1, 'assistant', 'turn-a', 'First', 'row-1'),
          content: { text: 'First', tool_calls: [toolCall('call-a')] }
        },
        {
          ...row(2, 'assistant', 'turn-a', 'Done', 'row-2'),
          content: {
            text: 'Done',
            tool_calls: [toolCall('call-a'), toolCall('call-b')]
          },
          resolved_asks: [
            {
              ...askUser,
              message_id: 'row-2',
              status: 'answered',
              selected: ['keep'],
              after_tool_calls: 1
            }
          ]
        }
      ])

      expect(shape(history)).toEqual([
        'call-a',
        'text',
        'askUser',
        'call-b',
        'text'
      ])
    })

    it("places a later row's card among that row's own tool calls", () => {
      const history = zAgentMessages.parse([
        {
          ...row(1, 'assistant', 'turn-a', 'First', 'row-1'),
          content: { text: 'First', tool_calls: [toolCall('call-1')] }
        },
        {
          ...row(2, 'assistant', 'turn-a', 'Done', 'row-2'),
          content: { text: 'Done', tool_calls: [toolCall('call-2')] },
          resolved_asks: [
            {
              ...askUser,
              message_id: 'row-2',
              status: 'answered',
              selected: ['keep'],
              after_tool_calls: 0
            }
          ]
        }
      ])

      expect(shape(history)).toEqual([
        'call-1',
        'text',
        'askUser',
        'call-2',
        'text'
      ])
    })

    it('leaves out a run card, which keeps no card once answered', () => {
      const history = finished([
        {
          ...askUser,
          kind: 'run_approval',
          status: 'answered',
          selected: ['cancel']
        }
      ])

      expect(shape(history)).toEqual(['call-1', 'call-2', 'text'])
    })

    it('leaves out a run card on a live row too', () => {
      const history = finished(
        [
          {
            ...askUser,
            kind: 'run_approval',
            status: 'answered',
            selected: ['cancel']
          }
        ],
        'streaming'
      )

      expect(shape(history)).toEqual(['call-1', 'call-2', 'text'])
    })

    it('draws one card when the row lists the same ask as pending and as finished', () => {
      const [live] = finished(
        [{ ...askUser, status: 'answered', selected: ['keep'] }],
        'streaming'
      )
      live.pending_ask = zAgentMessages.parse([
        {
          ...row(1, 'assistant', 'turn-a', '', 'row-1'),
          pending_ask: askUser
        }
      ])[0].pending_ask

      const cards = normalizeAgentTranscript([live]).messages[0].parts.filter(
        (part) => part.type === 'askUser'
      )

      expect(cards).toMatchObject([
        { askId: 'ask-1', resolution: { status: 'answered' } }
      ])
    })

    const repeatingTurn = (resolvedAsks: unknown[]) =>
      zAgentMessages.parse([
        {
          ...row(1, 'assistant', 'turn-a', 'First', 'row-1'),
          content: { text: 'First', tool_calls: [toolCall('call-a')] }
        },
        {
          ...row(2, 'assistant', 'turn-a', 'Done', 'row-2'),
          content: {
            text: 'Done',
            tool_calls: [toolCall('call-a'), toolCall('call-b')]
          },
          resolved_asks: resolvedAsks
        }
      ])

    it('keeps a card that comes before a repeated call inside its own row', () => {
      const history = repeatingTurn([
        {
          ...askUser,
          ask_id: 'ask-1',
          message_id: 'row-2',
          status: 'answered',
          selected: ['keep'],
          after_tool_calls: 0
        },
        {
          ...askUser,
          ask_id: 'ask-2',
          message_id: 'row-2',
          status: 'cancelled',
          selected: null
        }
      ])

      expect(shape(history)).toEqual([
        'call-a',
        'text',
        'askUser',
        'call-b',
        'askUser',
        'text'
      ])
    })

    it('treats an ask the row lists as finished as no longer open for recovery', () => {
      const [live] = finished(
        [
          {
            ...askUser,
            kind: 'run_approval',
            status: 'answered',
            selected: ['run']
          }
        ],
        'streaming'
      )
      live.pending_ask = zAgentMessages.parse([
        {
          ...row(1, 'assistant', 'turn-a', '', 'row-1'),
          pending_ask: { ...askUser, kind: 'run_approval' }
        }
      ])[0].pending_ask

      expect(openPendingAsk(live)).toBeUndefined()
      expect(
        openPendingAsk({ ...live, resolved_asks: undefined })
      ).toMatchObject({
        ask_id: 'ask-1'
      })
    })

    it('drops an open run card the row also lists as finished', () => {
      const runCard = {
        ...askUser,
        kind: 'run_approval',
        options: [
          { id: 'run', label: 'Run' },
          { id: 'cancel', label: 'Cancel' }
        ]
      }
      const [live] = finished(
        [{ ...runCard, status: 'answered', selected: ['run'] }],
        'streaming'
      )
      live.pending_ask = zAgentMessages.parse([
        {
          ...row(1, 'assistant', 'turn-a', '', 'row-1'),
          pending_ask: runCard
        }
      ])[0].pending_ask

      expect(shape([live])).toEqual(['call-1', 'call-2', 'text'])
    })

    it("keeps a later row's card after the earlier row's text when the later row has no tool calls", () => {
      const history = zAgentMessages.parse([
        {
          ...row(1, 'assistant', 'turn-a', 'First', 'row-1'),
          content: { text: 'First', tool_calls: [toolCall('call-1')] }
        },
        {
          ...row(2, 'assistant', 'turn-a', 'Done', 'row-2'),
          resolved_asks: [
            {
              ...askUser,
              message_id: 'row-2',
              status: 'answered',
              selected: ['keep'],
              after_tool_calls: 0
            }
          ]
        }
      ])

      expect(shape(history)).toEqual(['call-1', 'text', 'askUser', 'text'])
    })

    it('drops a bad entry and keeps the rest of the history', () => {
      const history = finished([
        { ask_id: 'broken' },
        { ...askUser, status: 'answered', selected: ['keep'] }
      ])

      expect(shape(history)).toEqual(['call-1', 'call-2', 'askUser', 'text'])
      expect(shape(finished({ not: 'a list' }))).toEqual([
        'call-1',
        'call-2',
        'text'
      ])
    })

    it('shows a finished card beside the open one on a live row', () => {
      const [live] = finished(
        [{ ...askUser, status: 'answered', selected: ['keep'] }],
        'streaming'
      )
      live.pending_ask = zAgentMessages.parse([
        {
          ...row(1, 'assistant', 'turn-a', '', 'row-1'),
          pending_ask: { ...askUser, ask_id: 'ask-2' }
        }
      ])[0].pending_ask

      const { parts } = normalizeAgentTranscript([live]).messages[0]

      expect(
        parts.flatMap((part) =>
          part.type === 'askUser' ? [[part.askId, part.resolution?.status]] : []
        )
      ).toEqual([
        ['ask-1', 'answered'],
        ['ask-2', undefined]
      ])
    })
  })

  it('omits tool parts entirely when a message carries no tool_calls', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toEqual([
      { type: 'text', text: 'Done', state: 'done' }
    ])
  })

  it('restores multiple tool calls per message in order', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      text: 'Done',
      tool_calls: [
        {
          id: 'audit-1',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'success'
        },
        {
          id: 'audit-2',
          tool_call_id: 'call-2',
          tool_name: 'add_node',
          status: 'error'
        }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toEqual([
      {
        type: 'tool',
        callId: 'call-1',
        name: 'search_nodes',
        state: 'done',
        ok: true
      },
      {
        type: 'tool',
        callId: 'call-2',
        name: 'add_node',
        state: 'done',
        ok: false
      },
      { type: 'text', text: 'Done', state: 'done' }
    ])
  })

  it('clamps a restored pending/running tool call to done+ok:false with no live transport', () => {
    const message = row(1, 'assistant', 'turn-a', '', 'row-1')
    message.content = {
      tool_calls: [
        {
          id: 'audit-1',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'running'
        }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toEqual([
      {
        type: 'tool',
        callId: 'call-1',
        name: 'search_nodes',
        state: 'done',
        ok: false
      }
    ])
  })

  it('keeps a pending/running tool call streaming when its row is the live run_approval ask', () => {
    const message = row(1, 'assistant', 'turn-a', '', 'row-1')
    message.status = 'streaming'
    message.content = {
      tool_calls: [
        {
          id: 'audit-1',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'running'
        }
      ]
    }
    message.pending_ask = {
      message_id: 'row-1',
      ask_id: 'ask-1',
      kind: 'run_approval',
      prompt: 'Run it?',
      options: [],
      min_selections: 1,
      max_selections: 1,
      allow_other: false
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toContainEqual({
      type: 'tool',
      callId: 'call-1',
      name: 'search_nodes',
      state: 'streaming'
    })
    expect(transcript.pending?.messageId).toBe('row-1')
  })

  const pendingAsk = (kind: string) => ({
    message_id: 'row-1',
    ask_id: 'ask-1',
    kind,
    prompt: 'Which style?',
    options: [
      { id: 'oil', label: 'Oil' },
      { id: 'ink', label: 'Ink', description: 'Fine lines' }
    ],
    min_selections: 1,
    max_selections: 2,
    allow_other: true
  })

  it.for([
    {
      name: 'an ask_user card',
      ask: pendingAsk('ask_user'),
      part: expect.objectContaining({ type: 'askUser', askId: 'ask-1' })
    },
    {
      name: 'a notice for an unknown kind',
      ask: pendingAsk('something_new'),
      part: { type: 'askUnavailable', askId: 'ask-1' }
    }
  ])('restores $name and keeps the turn live', ({ ask, part }) => {
    const message = row(1, 'assistant', 'turn-a', '', 'row-1')

    const transcript = normalizeAgentTranscript(
      zAgentMessages.parse([
        { ...message, status: 'streaming', pending_ask: ask }
      ])
    )

    expect(transcript.messages[0].parts).toEqual([part])
    expect(transcript.messages[0].streaming).toBe(true)
    expect(transcript.pending?.messageId).toBe('row-1')
  })

  it('keeps one authoritative card when multiple rows repeat the same ask', () => {
    const first = row(1, 'assistant', 'turn-a', '', 'row-1')
    const second = row(2, 'assistant', 'turn-a', '', 'row-2')

    const transcript = normalizeAgentTranscript(
      zAgentMessages.parse([
        { ...first, status: 'streaming', pending_ask: pendingAsk('ask_user') },
        { ...second, status: 'streaming', pending_ask: pendingAsk('ask_user') }
      ])
    )

    expect(
      transcript.messages[0].parts.filter((part) => part.type === 'askUser')
    ).toHaveLength(1)
  })

  it('drops a pending ask_user card from a streaming row a later turn retired', () => {
    const asked = row(1, 'assistant', 'turn-a', '', 'row-1')
    const transcript = normalizeAgentTranscript([
      zAgentMessages.parse([
        { ...asked, status: 'streaming', pending_ask: pendingAsk('ask_user') }
      ])[0],
      row(2, 'user', 'turn-b', 'next', 'row-2'),
      row(3, 'assistant', 'turn-b', 'all done', 'row-3')
    ])

    expect(transcript.messages[0].parts).toEqual([])
  })

  // PM-1776 / PM-1682: the counterpart of the clamp above. A server row that
  // is still `streaming` is the best snapshot signal available to a client
  // hydrating mid-turn, so it restores a live turn, ask or no ask.
  it('restores a row the server still reports as streaming as the live turn', () => {
    const message = row(1, 'assistant', 'turn-a', '', 'row-1')
    message.status = 'streaming'

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.pending?.messageId).toBe('row-1')
    expect(transcript.messages[0].streaming).toBe(true)
  })

  // The pair below fixes which trailing row counts as "a later turn started".
  // `StartTurn` writes a turn's user and assistant rows in one transaction, so
  // a started turn always has an assistant row; a trailing row without one
  // belongs to no turn the server ever began, and treating it as one would put
  // the thread back in PM-1776's state -- no indicator, and a send answered
  // with 409.
  it('keeps a streaming row that only a later assistant-less row follows', () => {
    const live = row(1, 'assistant', 'turn-a', '', 'row-1')
    live.status = 'streaming'

    const transcript = normalizeAgentTranscript([
      live,
      row(2, 'user', 'turn-b', 'next', 'row-2')
    ])

    expect(transcript.pending?.messageId).toBe('row-1')
    expect(transcript.messages[0].streaming).toBe(true)
  })

  it('ignores a streaming row an older turn left behind', () => {
    const stale = row(1, 'assistant', 'turn-a', '', 'row-1')
    stale.status = 'streaming'

    const transcript = normalizeAgentTranscript([
      stale,
      row(2, 'user', 'turn-b', 'next', 'row-2'),
      row(3, 'assistant', 'turn-b', 'all done', 'row-3')
    ])

    expect(transcript.pending).toBeUndefined()
    expect(transcript.messages.map((message) => message.streaming)).toEqual([
      false,
      false
    ])
  })

  // A turn's own later row retires it just as a later turn does. Rows of one
  // turn share a message, so the turn-level check above cannot see this: the
  // stale row's `pending` still points at the message the newest turn owns.
  it('ignores a streaming row a later row of the same turn completed', () => {
    const started = row(1, 'assistant', 'turn-a', '', 'row-1')
    started.status = 'streaming'

    const transcript = normalizeAgentTranscript([
      started,
      row(2, 'assistant', 'turn-a', 'all done', 'row-2')
    ])

    expect(transcript.pending).toBeUndefined()
    expect(transcript.messages[0].streaming).toBe(false)
    expect(transcript.messages[0].parts).toEqual([
      { type: 'text', text: 'all done', state: 'done' }
    ])
  })

  it('keeps the pending ask attached to an earlier row of the live turn', () => {
    const first = row(1, 'assistant', 'turn-a', '', 'row-1')
    first.status = 'streaming'
    first.pending_ask = {
      message_id: 'row-1',
      ask_id: 'ask-available',
      kind: 'run_approval',
      prompt: 'Run it?',
      options: [],
      min_selections: 1,
      max_selections: 1,
      allow_other: false
    }
    const second = row(2, 'assistant', 'turn-a', '', 'row-2')
    second.status = 'streaming'
    second.pending_ask = {
      ...first.pending_ask,
      message_id: 'row-2',
      ask_id: 'ask-latest'
    }
    const latest = row(3, 'assistant', 'turn-a', '', 'row-3')
    latest.status = 'streaming'

    const transcript = normalizeAgentTranscript([first, second, latest])

    expect(transcript.pending?.message.streaming).toBe(true)
    expect(transcript.messages[0].parts).toEqual([
      expect.objectContaining({ askId: 'ask-latest' })
    ])
  })

  // Only a transport can resolve an ask, and a demoted row is not getting one.
  // Kept, the card renders enabled and answering it posts against a turn that
  // is no longer active -- a button that silently does nothing.
  it('drops the approval card from a streaming row a later turn retired', () => {
    const asked = row(1, 'assistant', 'turn-a', '', 'row-1')
    asked.status = 'streaming'
    asked.pending_ask = {
      message_id: 'row-1',
      ask_id: 'ask-1',
      kind: 'run_approval',
      prompt: 'Run it?',
      options: [],
      min_selections: 1,
      max_selections: 1,
      allow_other: false
    }

    const transcript = normalizeAgentTranscript([
      asked,
      row(2, 'user', 'turn-b', 'next', 'row-2'),
      row(3, 'assistant', 'turn-b', 'all done', 'row-3')
    ])

    expect(transcript.pending).toBeUndefined()
    expect(transcript.messages[0].parts).toEqual([])
  })

  it.for(['success', 'error'] as const)(
    'maps terminal tool-call status %s to ok matching status === success',
    (status) => {
      const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
      message.content = {
        text: 'Done',
        tool_calls: [
          {
            id: 'audit-1',
            tool_call_id: 'call-1',
            tool_name: 'search_nodes',
            status
          }
        ]
      }

      const transcript = normalizeAgentTranscript([message])

      expect(transcript.messages[0].parts).toContainEqual({
        type: 'tool',
        callId: 'call-1',
        name: 'search_nodes',
        state: 'done',
        ok: status === 'success'
      })
    }
  )

  it.for([Infinity, -Infinity, -1])(
    'omits durationMs for a non-finite or negative duration_ms (%s) without dropping the entry',
    (durationMs) => {
      const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
      message.content = {
        text: 'Done',
        tool_calls: [
          {
            id: 'audit-1',
            tool_call_id: 'call-1',
            tool_name: 'search_nodes',
            status: 'success',
            duration_ms: durationMs
          }
        ]
      }

      const transcript = normalizeAgentTranscript([message])

      expect(transcript.messages[0].parts).toContainEqual({
        type: 'tool',
        callId: 'call-1',
        name: 'search_nodes',
        state: 'done',
        ok: true
      })
    }
  )

  it('drops the whole tool-call entry when duration_ms is NaN, matching the live schema (z.number()) rejecting it', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      text: 'Done',
      tool_calls: [
        {
          id: 'audit-1',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'success',
          duration_ms: NaN
        }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toEqual([
      { type: 'text', text: 'Done', state: 'done' }
    ])
  })

  it('accepts a non-integer duration_ms, matching the live path leniency', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      text: 'Done',
      tool_calls: [
        {
          id: 'audit-1',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'success',
          duration_ms: 420.5
        }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toContainEqual({
      type: 'tool',
      callId: 'call-1',
      name: 'search_nodes',
      state: 'done',
      ok: true,
      durationMs: 420.5
    })
  })

  it('treats the older ok status alias the same as success', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      text: 'Done',
      tool_calls: [
        {
          id: 'audit-1',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'ok'
        }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toContainEqual({
      type: 'tool',
      callId: 'call-1',
      name: 'search_nodes',
      state: 'done',
      ok: true
    })
  })

  it('dedupes a repeated callId within one row, keeping the last entry at the first position', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      text: 'Done',
      tool_calls: [
        {
          id: 'audit-1',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'success'
        },
        {
          id: 'audit-2',
          tool_call_id: 'call-2',
          tool_name: 'add_node',
          status: 'success'
        },
        {
          id: 'audit-3',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'success',
          duration_ms: 420
        }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toEqual([
      {
        type: 'tool',
        callId: 'call-1',
        name: 'search_nodes',
        state: 'done',
        ok: true,
        durationMs: 420
      },
      {
        type: 'tool',
        callId: 'call-2',
        name: 'add_node',
        state: 'done',
        ok: true
      },
      { type: 'text', text: 'Done', state: 'done' }
    ])
  })

  it.for<[string, { tool_calls: unknown }]>([
    ['a non-array value', { tool_calls: 'not-an-array' }],
    ['non-object entries', { tool_calls: [null, 17, 'a-string'] }],
    [
      'an entry without an id',
      { tool_calls: [{ tool_name: 'no_id', status: 'success' }] }
    ],
    [
      'an entry without a tool name',
      {
        tool_calls: [
          { id: 'call-1', tool_call_id: 'call-1', status: 'success' }
        ]
      }
    ],
    ['an empty list', { tool_calls: [] }]
  ])('ignores malformed tool_calls metadata: %s', ([, content]) => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      text: 'Done',
      ...content
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toEqual([
      { type: 'text', text: 'Done', state: 'done' }
    ])
  })

  it('dedupes a repeated callId across two assistant rows of the same turn', () => {
    const first = row(1, 'assistant', 'turn-a', '', 'row-1')
    first.content = {
      tool_calls: [
        {
          id: 'audit-1',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'success'
        }
      ]
    }
    const second = row(2, 'assistant', 'turn-a', 'Done', 'row-2')
    second.content = {
      text: 'Done',
      tool_calls: [
        {
          id: 'audit-2',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'error',
          duration_ms: 900
        }
      ]
    }

    const transcript = normalizeAgentTranscript([first, second])

    expect(transcript.messages[0].parts).toEqual([
      {
        type: 'tool',
        callId: 'call-1',
        name: 'search_nodes',
        state: 'done',
        ok: true
      },
      { type: 'text', text: 'Done', state: 'done' }
    ])
  })

  it('upgrades a stale clamped-failure part when a later row in the turn settles the same call', () => {
    const first = row(1, 'assistant', 'turn-a', '', 'row-1')
    first.content = {
      tool_calls: [
        {
          id: 'audit-1',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'running'
        }
      ]
    }
    const second = row(2, 'assistant', 'turn-a', 'Done', 'row-2')
    second.content = {
      text: 'Done',
      tool_calls: [
        {
          id: 'audit-2',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'success',
          duration_ms: 900
        }
      ]
    }

    const transcript = normalizeAgentTranscript([first, second])

    expect(transcript.messages[0].parts).toEqual([
      {
        type: 'tool',
        callId: 'call-1',
        name: 'search_nodes',
        state: 'done',
        ok: true,
        durationMs: 900
      },
      { type: 'text', text: 'Done', state: 'done' }
    ])
  })

  it('does not let a later non-terminal row override an already-terminal part for the same call (Cursor review finding 1 on #19621, negative case)', () => {
    const first = row(1, 'assistant', 'turn-a', '', 'row-1')
    first.content = {
      tool_calls: [
        {
          id: 'audit-1',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'success'
        }
      ]
    }
    const second = row(2, 'assistant', 'turn-a', 'Done', 'row-2')
    second.status = 'streaming'
    second.content = {
      text: 'Done',
      tool_calls: [
        {
          id: 'audit-2',
          tool_call_id: 'call-1',
          tool_name: 'search_nodes',
          status: 'running'
        }
      ]
    }

    const transcript = normalizeAgentTranscript([first, second])

    expect(transcript.messages[0].parts).toEqual([
      {
        type: 'tool',
        callId: 'call-1',
        name: 'search_nodes',
        state: 'done',
        ok: true
      },
      { type: 'text', text: 'Done', state: 'done' }
    ])
  })

  it('falls back to id for callId when tool_call_id is an empty string', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      text: 'Done',
      tool_calls: [
        {
          id: 'audit-row-uuid-1',
          tool_call_id: '',
          tool_name: 'search_nodes',
          status: 'success'
        }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toContainEqual(
      expect.objectContaining({ callId: 'audit-row-uuid-1' })
    )
  })

  it('does not collide two entries that both have an empty-string tool_call_id onto the same callId', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      text: 'Done',
      tool_calls: [
        {
          id: 'audit-1',
          tool_call_id: '',
          tool_name: 'search_nodes',
          status: 'success'
        },
        {
          id: 'audit-2',
          tool_call_id: '',
          tool_name: 'add_node',
          status: 'success'
        }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(
      transcript.messages[0].parts.filter((part) => part.type === 'tool')
    ).toHaveLength(2)
  })

  it('drops an id-only tool-call entry on a live row rather than seeding it under the audit id', () => {
    const message = row(1, 'assistant', 'turn-a', '', 'row-1')
    message.status = 'streaming'
    message.content = {
      tool_calls: [
        {
          id: 'audit-row-uuid-1',
          tool_name: 'search_nodes',
          status: 'running'
        }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toEqual([])
  })

  it('still falls back to id on a non-live (restored) row, since nothing will ever seed the real tool_call_id later', () => {
    const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
    message.content = {
      text: 'Done',
      tool_calls: [
        { id: 'audit-row-uuid-1', tool_name: 'search_nodes', status: 'success' }
      ]
    }

    const transcript = normalizeAgentTranscript([message])

    expect(transcript.messages[0].parts).toContainEqual(
      expect.objectContaining({ callId: 'audit-row-uuid-1' })
    )
  })

  it.for([
    { id: 'audit-1', tool_call_id: 'call-1', tool_name: 'search_nodes' },
    {
      id: 'audit-1',
      tool_call_id: 'call-1',
      tool_name: 'search_nodes',
      status: null
    }
  ])(
    'still produces a ToolPart for a persisted tool call entry missing status or carrying status: null: $status',
    (toolCall) => {
      const message = row(1, 'assistant', 'turn-a', 'Done', 'row-1')
      message.content = {
        text: 'Done',
        tool_calls: [toolCall]
      }

      const transcript = normalizeAgentTranscript([message])

      expect(transcript.messages[0].parts).toContainEqual(
        expect.objectContaining({
          type: 'tool',
          callId: 'call-1',
          name: 'search_nodes',
          state: 'done'
        })
      )
    }
  )

  it('does not fail the whole history load through zAgentMessages.parse() when one tool-call entry is malformed (regression for agent_history_load_failed)', () => {
    // A raw wire payload, not the pre-typed `row()` fixture: this goes
    // through the real `zAgentMessages.parse()` boundary that
    // `agentRestClient.ts`'s `getMessages()` calls (and which throws, not
    // safeParse). Before the fix, `content.tool_calls` was typed as
    // `z.array(zToolCallSummary)`, so the single malformed entry below
    // (missing `tool_name`) would have thrown during `.parse()` and failed
    // the ENTIRE array -- every row, not just this one entry.
    const rawHistory: unknown = [
      {
        id: 'row-1',
        thread_id: 'thread-1',
        seq: 1,
        role: 'user',
        status: 'complete',
        turn_id: 'turn-a',
        content: { text: 'Search for upscalers' }
      },
      {
        id: 'row-2',
        thread_id: 'thread-1',
        seq: 2,
        role: 'assistant',
        status: 'complete',
        turn_id: 'turn-a',
        content: {
          text: 'Done',
          tool_calls: [
            // Malformed: no tool_name, so it can never become a ToolPart --
            // this one entry should degrade, not the whole load.
            { id: 'audit-bad', tool_call_id: 'call-bad', status: 'success' },
            {
              id: 'audit-good',
              tool_call_id: 'call-good',
              tool_name: 'search_nodes',
              status: 'success'
            }
          ]
        }
      }
    ]

    let parsed: AgentMessages | undefined
    expect(() => {
      parsed = zAgentMessages.parse(rawHistory)
    }).not.toThrow()
    expect(parsed).toHaveLength(2)

    const transcript = normalizeAgentTranscript(parsed!)

    // The whole history loaded: both turns' content is present.
    expect(transcript.userTexts.get(toTurnId('turn-a'))).toBe(
      'Search for upscalers'
    )
    // Only the malformed entry degraded -- the valid sibling tool call and
    // the reply text still rendered.
    expect(transcript.messages[0].parts).toEqual([
      {
        type: 'tool',
        callId: 'call-good',
        name: 'search_nodes',
        state: 'done',
        ok: true
      },
      { type: 'text', text: 'Done', state: 'done' }
    ])
  })

  it('restores available and unavailable references without changing the latest workflow target', () => {
    const first = row(1, 'user', 'turn-a', 'Compare these', 'row-1')
    first.workflow_id = 'wf-target-a'
    first.content = {
      text: 'Compare these',
      workflow_references: [
        { workflow_id: 'wf-reference', name: 'Reference' },
        {
          workflow_id: 'wf-unavailable',
          name: 'My upscaler',
          unavailable: true
        }
      ]
    }
    const latest = row(3, 'user', 'turn-b', 'Now edit B', 'row-3')
    latest.workflow_id = 'wf-target-b'

    const transcript = normalizeAgentTranscript([
      latest,
      row(2, 'assistant', 'turn-a', 'Done', 'row-2'),
      first
    ])

    expect(transcript).toMatchObject({ latestWorkflowId: 'wf-target-b' })
    expect(transcript).toMatchObject({
      userWorkflowReferences: new Map([
        [
          'turn-a',
          [
            { id: 'wf-reference', name: 'Reference' },
            { id: 'wf-unavailable', name: 'My upscaler', unavailable: true }
          ]
        ]
      ])
    })
  })
})
