import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'

import {
  RESULT_MS,
  WORK_MS,
  ask,
  changeSummary,
  closeSurface,
  openSurface,
  surfaceSize,
  undo,
  workingStep,
  askInPanel,
  currentPanelChat,
  panelChatId,
  canvasTabStatus,
  chatForNodes,
  chats,
  chatsIn,
  finish,
  forceFailed,
  forceWaiting,
  markSeen,
  openCardId,
  options,
  pinShows,
  reply,
  resetChats,
  scopeOf,
  showsPinsControl,
  stop
} from './des1270'

const TAB_A = 'doc:aaaa'
const TAB_B = 'doc:bbbb'

function tab(path: string, id?: string) {
  return {
    path,
    activeState: id ? ({ id } as ComfyWorkflow['activeState']) : null
  }
}

describe('DES-1270 fake canvas agent', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetChats()
  })

  it('works for 3 s, then finishes with an answer not seen yet', () => {
    const chat = ask(TAB_A, ['1', '2'], ['CLIP', 'CLIP'], 'Why blurry?')
    expect(chat.status).toBe('working')
    expect(chat.title).toBe('Blurry faces')

    vi.advanceTimersByTime(WORK_MS)

    expect(chats.value[0].status).toBe('done')
    expect(chats.value[0].messages.at(-1)?.role).toBe('assistant')
  })

  it('continues the chat for the same nodes in the same tab', () => {
    ask(TAB_A, ['1', '2'], ['A', 'B'], 'First')
    ask(TAB_A, ['2', '1'], ['B', 'A'], 'Second')

    expect(chats.value).toHaveLength(1)
    expect(
      chatForNodes(TAB_A, ['1', '2'])?.messages.map((m) => m.text)
    ).toEqual(['First', 'Second'])
  })

  it('starts a separate chat for a different selection', () => {
    ask(TAB_A, ['1'], ['A'], 'First')
    ask(TAB_A, ['1', '2'], ['A', 'B'], 'Second')

    expect(chatsIn(TAB_A)).toHaveLength(2)
  })

  it('stop ends the turn without the answer, as already seen', () => {
    const { id } = ask(TAB_A, ['1'], ['A'], 'Q')

    stop(id)
    vi.advanceTimersByTime(WORK_MS)

    expect(chats.value[0].status).toBe('seen')
    expect(chats.value[0].messages.map((m) => m.text)).toEqual([
      'Q',
      'Stopped.'
    ])
  })

  it('stop leaves a chat that is not working alone', () => {
    const { id } = ask(TAB_A, ['1'], ['A'], 'Q')
    forceWaiting(id)

    stop(id)

    expect(chats.value[0].status).toBe('waiting')
  })

  it('a reply carries its nodes and files, and leaves out empty ones', () => {
    const { id } = ask(TAB_A, ['1'], ['A'], 'Q')
    finish(id)

    reply(id, 'With these', { nodeTitles: ['KSampler'], files: ['ref.png'] })
    finish(id)
    reply(id, 'Plain', { nodeTitles: [], files: [] })

    expect(chats.value[0].messages.filter((m) => m.role === 'user')).toEqual([
      { role: 'user', text: 'Q' },
      {
        role: 'user',
        text: 'With these',
        nodeTitles: ['KSampler'],
        files: ['ref.png']
      },
      { role: 'user', text: 'Plain' }
    ])
  })

  it('opening the card counts as seen, so green clears', () => {
    const { id } = ask(TAB_A, ['1'], ['A'], 'Q')
    finish(id)
    expect(chats.value[0].status).toBe('done')

    markSeen(id)

    expect(chats.value[0].status).toBe('seen')
  })

  it('finishes as seen when its card is already open', () => {
    const { id } = ask(TAB_A, ['1'], ['A'], 'Q')
    openCardId.value = id
    vi.advanceTimersByTime(WORK_MS)

    expect(chats.value[0].status).toBe('seen')
  })

  it('can be forced to wait for an answer or to fail', () => {
    const { id } = ask(TAB_A, ['1'], ['A'], 'Q')
    forceWaiting(id)
    expect(chats.value[0].status).toBe('waiting')
    expect(chats.value[0].messages.at(-1)?.choices?.length).toBeGreaterThan(0)

    vi.advanceTimersByTime(WORK_MS)
    expect(chats.value[0].status).toBe('waiting')

    forceFailed(id)
    expect(chats.value[0].status).toBe('failed')
  })

  it('a reply sends the chat back to work', () => {
    const { id } = ask(TAB_A, ['1'], ['A'], 'Q')
    forceWaiting(id)

    reply(id, 'Raise CFG to 7')

    expect(chats.value[0].status).toBe('working')
    expect(chats.value[0].messages.at(-1)).toEqual({
      role: 'user',
      text: 'Raise CFG to 7'
    })
  })
})

describe('DES-1270 canvas chats belong to their workflow tab', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetChats()
  })

  it('two tabs with the same node ids do not share pins', () => {
    ask(TAB_A, ['5', '6'], ['CLIP', 'CLIP'], 'In tab A')
    ask(TAB_B, ['5', '6'], ['CLIP', 'CLIP'], 'In tab B')

    expect(chats.value).toHaveLength(2)
    expect(chatsIn(TAB_A).map((c) => c.messages[0].text)).toEqual(['In tab A'])
    expect(chatsIn(TAB_B).map((c) => c.messages[0].text)).toEqual(['In tab B'])
    expect(chatForNodes(TAB_B, ['5', '6'])?.messages).toHaveLength(1)
  })

  it('a chat in a background tab keeps working and finishes there', () => {
    ask(TAB_B, ['5'], ['KSampler'], 'Q')
    ask(TAB_A, ['5'], ['KSampler'], 'Q')

    vi.advanceTimersByTime(WORK_MS)

    expect(chatsIn(TAB_B)[0].status).toBe('done')
    expect(chatsIn(TAB_A)[0].status).toBe('done')
  })

  it('the tune acts on the latest chat of the tab it is given', () => {
    const a = ask(TAB_A, ['1'], ['A'], 'Q')
    ask(TAB_B, ['1'], ['A'], 'Q')

    forceWaiting(TAB_A)

    expect(chatsIn(TAB_A)[0].status).toBe('waiting')
    expect(chatsIn(TAB_B)[0].status).toBe('working')
    expect(a.id).toBe(chatsIn(TAB_A)[0].id)
  })

  it.for([
    { pins: ['working'], mark: 'in-progress' },
    { pins: ['done', 'working'], mark: 'in-progress' },
    { pins: ['done'], mark: 'unseen' },
    { pins: ['waiting', 'working'], mark: 'waiting' },
    { pins: ['seen'], mark: 'seen' }
  ] as const)(
    'drives the background tab mark: $pins shows $mark',
    ({ pins, mark }) => {
      pins.forEach((status, i) => {
        const { id } = ask(TAB_B, [String(i)], ['N'], 'Q')
        if (status === 'done') finish(id)
        if (status === 'seen') {
          finish(id)
          markSeen(id)
        }
        if (status === 'waiting') forceWaiting(id)
      })

      expect(canvasTabStatus(TAB_B)).toBe(mark)
      expect(canvasTabStatus(TAB_A)).toBeUndefined()
    }
  )

  it('clearing one tab leaves the other tab alone', () => {
    ask(TAB_A, ['1'], ['A'], 'Q')
    ask(TAB_B, ['1'], ['A'], 'Q')

    resetChats(TAB_A)

    expect(chatsIn(TAB_A)).toHaveLength(0)
    expect(chatsIn(TAB_B)).toHaveLength(1)
  })

  it('keeps chats in local storage so they survive a reload', async () => {
    ask(TAB_A, ['1'], ['A'], 'Kept')
    await nextTick()

    const stored = JSON.parse(
      localStorage.getItem('proto.des1270.chats.v1') ?? '[]'
    )
    expect(stored[0]).toMatchObject({ scope: TAB_A, nodeIds: ['1'] })
  })
})

describe('DES-1270 tab scope', () => {
  it('uses the workflow document id, so rename and save keep the scope', () => {
    const unsaved = tab('workflows/Unsaved Workflow.json', 'doc-1')
    const saved = tab('workflows/portrait.json', 'doc-1')

    expect(scopeOf(unsaved)).toBe('doc:doc-1')
    expect(scopeOf(saved)).toBe(scopeOf(unsaved))
  })

  it('gives each new tab its own scope', () => {
    expect(scopeOf(tab('workflows/Unsaved Workflow.json', 'doc-1'))).not.toBe(
      scopeOf(tab('workflows/Unsaved Workflow (2).json', 'doc-2'))
    )
  })

  it('reads the id from a tab that is not loaded yet', () => {
    expect(
      scopeOf({
        path: 'workflows/a.json',
        originalContent: JSON.stringify({ id: 'doc-9' })
      })
    ).toBe('doc:doc-9')
  })

  it('falls back to the path when a tab has no document id', () => {
    expect(scopeOf(tab('workflows/a.json'))).toBe('path:workflows/a.json')
    expect(scopeOf(null)).toBeNull()
  })
})

describe('DES-1270 hiding canvas pins', () => {
  it.for([
    { status: 'waiting', shows: true },
    { status: 'done', shows: true },
    { status: 'failed', shows: true },
    { status: 'working', shows: false },
    { status: 'seen', shows: false }
  ] as const)(
    'with pins hidden, a $status pin shows: $shows',
    ({ status, shows }) => {
      expect(
        pinShows({ id: 'c', status }, { hidden: true, openId: null })
      ).toBe(shows)
    }
  )

  it('shows every pin while pins are not hidden', () => {
    expect(
      pinShows({ id: 'c', status: 'seen' }, { hidden: false, openId: null })
    ).toBe(true)
    expect(
      pinShows({ id: 'c', status: 'working' }, { hidden: false, openId: null })
    ).toBe(true)
  })

  it('keeps the pin whose card is open, so opening it does not yank the card', () => {
    expect(
      pinShows({ id: 'open', status: 'seen' }, { hidden: true, openId: 'open' })
    ).toBe(true)
    expect(
      pinShows(
        { id: 'other', status: 'seen' },
        { hidden: true, openId: 'open' }
      )
    ).toBe(false)
  })

  it.for([
    { place: 'toolbar', control: 'toolbar', shown: true },
    { place: 'history', control: 'toolbar', shown: false },
    { place: 'history', control: 'both', shown: true },
    { place: 'toolbar', control: 'history', shown: false }
  ] as const)(
    'the $control tune setting puts the control in $place: $shown',
    ({ place, control, shown }) => {
      options.value = {
        ...options.value,
        canvasPins: 'on',
        pinsControl: control
      }
      expect(showsPinsControl(place)).toBe(shown)
    }
  )
})

describe('DES-1270 send to the current panel chat', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetChats()
    panelChatId.value = null
  })

  it('starts a chat when the tab has none, with the nodes on the message', () => {
    const chat = askInPanel(TAB_A, ['7'], ['KSampler'], 'What does this do?')

    expect(chatsIn(TAB_A)).toHaveLength(1)
    expect(chat.status).toBe('working')
    expect(chat.messages).toEqual([
      { role: 'user', text: 'What does this do?', nodeTitles: ['KSampler'] }
    ])
  })

  it('adds to the chat the panel shows, even for other nodes', () => {
    const first = askInPanel(TAB_A, ['7'], ['KSampler'], 'First')
    vi.advanceTimersByTime(WORK_MS)
    panelChatId.value = first.id

    const second = askInPanel(TAB_A, ['8'], ['VAE Decode'], 'Second')

    expect(second.id).toBe(first.id)
    expect(chatsIn(TAB_A)).toHaveLength(1)
    expect(second.messages.at(-1)).toEqual({
      role: 'user',
      text: 'Second',
      nodeTitles: ['VAE Decode']
    })
    expect(second.status).toBe('working')
  })

  it("uses the tab's latest chat when the panel shows another tab's", () => {
    const other = askInPanel(TAB_B, ['1'], ['Load Image'], 'Other tab')
    panelChatId.value = other.id
    const mine = askInPanel(TAB_A, ['7'], ['KSampler'], 'Mine')

    expect(currentPanelChat(TAB_A)?.id).toBe(mine.id)
  })
})

describe('DES-1270 task pills', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetChats()
    options.value = { ...options.value, threadSurface: 'pills' }
  })

  it('shows the result for a few seconds after a working pill, then collapses to an unseen badge', () => {
    const { id } = ask(TAB_A, ['1'], ['KSampler'], 'Sharper')
    openSurface(id, 'pill')

    vi.advanceTimersByTime(WORK_MS)

    expect(chats.value[0].status).toBe('done')
    expect(chats.value[0].change?.summary).toBe('Steps 20 → 30 · KSampler')
    expect(chats.value[0].messages.at(-1)?.text).toBe(
      'Done: Steps 20 → 30 · KSampler'
    )
    expect(openCardId.value).toBe(id)

    vi.advanceTimersByTime(RESULT_MS)

    expect(openCardId.value).toBeNull()
    expect(chats.value[0].status).toBe('done')
  })

  it('keeps the strip or card open when the task finishes, and counts it as seen', () => {
    const { id } = ask(TAB_A, ['1'], ['KSampler'], 'Sharper')
    openSurface(id, 'strip')

    vi.advanceTimersByTime(WORK_MS + RESULT_MS)

    expect(openCardId.value).toBe(id)
    expect(chats.value[0].status).toBe('seen')
  })

  it('does not collapse a pill the user expanded before the result timer ran out', () => {
    const { id } = ask(TAB_A, ['1'], ['KSampler'], 'Sharper')
    openSurface(id, 'pill')
    vi.advanceTimersByTime(WORK_MS)

    openSurface(id, 'card')
    vi.advanceTimersByTime(RESULT_MS)

    expect(openCardId.value).toBe(id)
  })

  it('always opens the card while the tune shows cards', () => {
    options.value = { ...options.value, threadSurface: 'card' }
    const { id } = ask(TAB_A, ['1'], ['KSampler'], 'Sharper')

    openSurface(id, 'pill')

    expect(surfaceSize.value).toBe('card')
    closeSurface()
    expect(openCardId.value).toBeNull()
  })

  it('undo marks the change undone once and notes it in the thread', () => {
    const { id } = ask(TAB_A, ['1'], ['KSampler'], 'Sharper')
    finish(id)

    undo(id)
    undo(id)

    expect(chats.value[0].change).toEqual({
      summary: 'Steps 20 → 30 · KSampler',
      undone: true
    })
    expect(
      chats.value[0].messages.filter((m) => m.text.startsWith('Undid'))
    ).toHaveLength(1)
  })

  it.for([
    { titles: ['KSampler'], line: 'Steps 20 → 30 · KSampler' },
    {
      titles: ['CLIP Text Encode (Prompt)', 'CLIP Text Encode (Prompt)'],
      line: 'Added “blurry, soft focus” to the negative prompt · CLIP Text Encode (Prompt) +1'
    },
    { titles: ['VAE Decode'], line: 'Updated settings · VAE Decode' }
  ])('summarises a change on $titles as one line', ({ titles, line }) => {
    expect(changeSummary(titles)).toBe(line)
  })

  it('steps the fake change up with each follow-up turn', () => {
    expect(changeSummary(['KSampler'], 2)).toBe('Steps 30 → 40 · KSampler')
  })

  it('names the first node in the working step', () => {
    expect(workingStep(['KSampler', 'VAE Decode'])).toBe('Changing KSampler…')
  })
})
