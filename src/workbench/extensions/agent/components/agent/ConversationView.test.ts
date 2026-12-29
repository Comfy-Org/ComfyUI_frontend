import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen, waitFor } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { useIntersectionObserver, useResizeObserver } from '@vueuse/core'
import { getActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'

const intersectionCallbacks = vi.hoisted(
  () => [] as ((entries: { isIntersecting: boolean }[]) => void)[],
)
const resizeCallbacks = vi.hoisted(() => [] as (() => void)[])
vi.mock(import('@vueuse/core'), { spy: true })
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mocked(useIntersectionObserver).mockImplementation((_target, callback) => {
  intersectionCallbacks.push((entries) =>
    callback(
      entries.map((entry) => fromPartial(entry)),
      fromPartial({}),
    ),
  )
  return fromPartial({ stop: vi.fn() })
})
vi.mocked(useResizeObserver).mockImplementation((_target, callback) => {
  resizeCallbacks.push(() => callback([], fromPartial({})))
  return fromPartial({ stop: vi.fn() })
})

import { i18n } from '@/i18n'
import {
  listBuiltinSkills,
  listSkillPacks,
} from '@/platform/skills/api/skillsApi'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
vi.mock(import('@/platform/skills/api/skillsApi'), { spy: true })
import {
  toTurnId,
  zAgentWsEvent,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type { AgentMessages } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type { AgentChatEvent } from '@/workbench/extensions/agent/services/agent/agentEventTransport'
import type { AssistantMessage } from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'

import ConversationView from './ConversationView.vue'

const T = toTurnId('msg-1')
const assistantMessage = (
  overrides: Partial<AssistantMessage> = {},
): AssistantMessage => ({
  id: toTurnId('msg-1'),
  role: 'assistant',
  parts: [{ type: 'text', text: 'hello', state: 'done' }],
  streaming: false,
  thinking: false,
  ...overrides,
})
const chat = (raw: unknown): AgentChatEvent => zAgentWsEvent.parse(raw)
const thinking = (id: string, delta: string) =>
  chat({
    type: 'agent_thinking',
    data: { delta, message_id: id, thread_id: 'th' },
  })
const delta = (id: string, text: string) =>
  chat({
    type: 'agent_message_delta',
    data: { delta: text, message_id: id, thread_id: 'th' },
  })
const toolCall = (id: string, name: string, status: string) =>
  chat({
    type: 'agent_tool_call',
    data: {
      tool_call_id: `call-${name}`,
      tool_name: name,
      status,
      message_id: id,
      thread_id: 'th',
    },
  })
const done = (id: string) =>
  chat({
    type: 'agent_message_done',
    data: { message_id: id, thread_id: 'th', usage: null },
  })

const PORTRAIT_SKILL_LINK =
  '[Use the saved skill /portrait](skill://portrait?description=Original)'
const skillHistoryRow = (
  id: string,
  turnId: string,
): AgentMessages[number] => ({
  id,
  thread_id: 'th',
  seq: 1,
  turn_id: turnId,
  status: 'complete',
  role: 'user',
  content: { text: `${PORTRAIT_SKILL_LINK} render it` },
})

const Harness = defineComponent({
  components: { ConversationView },
  setup() {
    const store = useAgentConversationStore()
    return { store }
  },
  template: `<ConversationView
    :entries="store.entries"
    :conversation-id="store.threadId"
    user-name="Ada"
  />`,
})

function mountHarness() {
  const pinia = getActivePinia()!
  const utils = render(Harness, { global: { plugins: [pinia, i18n] } })
  return { store: useAgentConversationStore(), ...utils }
}

function dispatchResize(): void {
  resizeCallbacks.forEach((callback) => callback())
}

describe('ConversationView', () => {
  beforeEach(() => {
    vi.mocked(useIntersectionObserver).mockImplementation(
      (_target, callback) => {
        intersectionCallbacks.push((entries) =>
          callback(
            entries.map((entry) => fromPartial(entry)),
            fromPartial({}),
          ),
        )
        return fromPartial({ stop: vi.fn() })
      },
    )
    vi.mocked(useResizeObserver).mockImplementation((_target, callback) => {
      resizeCallbacks.push(() => callback([], fromPartial({})))
      return fromPartial({ stop: vi.fn() })
    })
    Element.prototype.scrollTo = vi.fn()
    intersectionCallbacks.length = 0
    resizeCallbacks.length = 0
  })

  it('refreshes saved skills once each time a conversation with skills opens, and again on scope change', async () => {
    const skills = useSkillPacksStore()
    skills.flagsEnabled = true
    vi.spyOn(skills, 'startFlagGate').mockResolvedValue()
    vi.mocked(listSkillPacks).mockResolvedValue([])
    vi.mocked(listBuiltinSkills).mockResolvedValue({ status: 'ok', skills: [] })
    const { store } = mountHarness()
    store.setThreadId('first')
    store.hydrate([
      skillHistoryRow('row-1', 'turn-1'),
      skillHistoryRow('row-2', 'turn-2'),
    ])
    expect(await screen.findAllByTestId('skill-reference')).toHaveLength(2)
    await waitFor(() => expect(skills.catalogConfirmed).toBe(true))
    expect(listSkillPacks).toHaveBeenCalledOnce()
    expect(listBuiltinSkills).toHaveBeenCalledOnce()
    store.setThreadId('second')
    store.hydrate([skillHistoryRow('row-3', 'turn-3')])
    await waitFor(() => expect(listSkillPacks).toHaveBeenCalledTimes(2))
    Object.assign(useTeamWorkspaceStore(), { workspaceId: 'new-workspace' })
    await waitFor(() => expect(skills.catalogConfirmed).toBe(true))
    expect(listSkillPacks).toHaveBeenCalledTimes(3)
  })

  it.for<{
    conversation: string
    open: (store: ReturnType<typeof useAgentConversationStore>) => void
  }>([
    { conversation: 'a new conversation', open: () => {} },
    {
      conversation: 'a new conversation after one with skills',
      open: (store) => {
        store.hydrate([skillHistoryRow('row-1', 'turn-1')])
        store.reset()
      },
    },
    {
      conversation: 'a loaded conversation without skills',
      open: (store) =>
        store.hydrate([
          {
            id: 'row-1',
            thread_id: 'th',
            seq: 1,
            turn_id: 'turn-1',
            status: 'complete',
            role: 'user',
            content: { text: 'plain prompt' },
          },
        ]),
    },
  ])(
    'leaves the refresh for a live turn that first uses a skill in $conversation to the session',
    async ({ open }) => {
      const skills = useSkillPacksStore()
      skills.flagsEnabled = true
      vi.spyOn(skills, 'startFlagGate').mockResolvedValue()
      vi.mocked(listSkillPacks).mockResolvedValue([])
      vi.mocked(listBuiltinSkills).mockResolvedValue({
        status: 'ok',
        skills: [],
      })
      open(useAgentConversationStore())
      const { store } = mountHarness()
      store.recordUser(T, `${PORTRAIT_SKILL_LINK} render it`)
      store.startTurn(T)
      store.ingest(done('msg-1'))
      expect(await screen.findByTestId('skill-reference')).toBeInTheDocument()
      await nextTick()
      expect(listSkillPacks).not.toHaveBeenCalled()
    },
  )

  it('wire-driven v1 turn renders user pill, spinner, reasoning-free text, work summary', async () => {
    const { store } = mountHarness()
    store.recordUser(T, 'make a cat')
    store.startTurn(T)

    store.ingest(thinking('msg-1', 'pondering'))
    expect(await screen.findByText('pondering')).toBeInTheDocument()

    store.ingest(delta('msg-1', 'Here is a **cat**'))
    store.ingest(toolCall('msg-1', 'add_node', 'success'))
    store.ingest(done('msg-1'))

    expect(await screen.findByText('make a cat')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^worked/i })).toBeInTheDocument()
    expect(screen.getByText('cat', { selector: 'strong' })).toBeInTheDocument()
    expect(store.entries.at(-1)).toMatchObject({
      role: 'assistant',
      streaming: false,
    })
  })

  it('follows the reply as each kind of content lands', async () => {
    const settle = async () => {
      await nextTick()
      await nextTick()
    }

    const { store } = mountHarness()
    store.recordUser(T, 'make a cat')
    store.startTurn(T)
    await settle()

    const scrollTo = vi.fn()
    Element.prototype.scrollTo = scrollTo

    // a new part
    store.ingest(thinking('msg-1', 'pondering'))
    await settle()
    expect(scrollTo).toHaveBeenCalled()

    // the tail part growing
    scrollTo.mockClear()
    store.ingest(delta('msg-1', 'Here is a cat'))
    await settle()
    expect(scrollTo).toHaveBeenCalled()

    // a tool call starting
    scrollTo.mockClear()
    store.ingest(toolCall('msg-1', 'add_node', 'running'))
    await settle()
    expect(scrollTo).toHaveBeenCalled()

    // the same tool call settling
    scrollTo.mockClear()
    store.ingest(toolCall('msg-1', 'add_node', 'success'))
    await settle()
    expect(scrollTo).toHaveBeenCalled()

    // a tool call settling behind a text tail
    store.ingest(toolCall('msg-1', 'ls_nodes', 'running'))
    store.ingest(delta('msg-1', 'Checking the graph'))
    await settle()
    scrollTo.mockClear()
    store.ingest(toolCall('msg-1', 'ls_nodes', 'success'))
    await settle()
    expect(scrollTo).toHaveBeenCalled()

    // the turn settling with a text tail
    store.ingest(delta('msg-1', 'Done.'))
    await settle()
    scrollTo.mockClear()
    store.ingest(done('msg-1'))
    await settle()
    expect(scrollTo).toHaveBeenCalled()
  })

  describe('following a completed Worked turn', () => {
    beforeEach(() => {
      const readStyle = globalThis.getComputedStyle
      vi.spyOn(globalThis, 'getComputedStyle').mockImplementation(
        (element, pseudo) => {
          const style = readStyle(element, pseudo)
          if (
            !(element instanceof HTMLElement) ||
            element.dataset.testid !== 'agent-work-summary-content'
          )
            return style
          const animationName = `trace-${element.dataset.state}`
          return new Proxy(style, {
            get: (target, key) =>
              key === 'animationName'
                ? animationName
                : Reflect.get(target, key),
          })
        },
      )
    })

    async function mountCompletedTurnAtEnd({
      content = 1_000,
      scrollTop = 500,
      turns = 1,
    } = {}) {
      const { store } = mountHarness()
      for (let turn = 1; turn <= turns; turn++) {
        const id = `msg-${turn}`
        store.recordUser(toTurnId(id), 'make a cat')
        store.startTurn(toTurnId(id))
        store.ingest(thinking(id, 'pondering'))
        store.ingest(delta(id, 'Here is a cat'))
        store.ingest(done(id))
      }
      await nextTick()
      await nextTick()
      const scroll = screen.getByTestId('agent-conversation-scroll')
      const geometry = { content, trace: 0, viewport: 500 }
      Object.defineProperties(scroll, {
        scrollHeight: {
          get: () =>
            Math.max(
              geometry.viewport,
              geometry.content +
                (screen.queryAllByTestId('agent-activity-trace').length
                  ? geometry.trace
                  : 0),
            ),
        },
        scrollTop: { value: scrollTop, writable: true },
        clientHeight: { get: () => geometry.viewport },
      })
      const scrollTo = vi.spyOn(Element.prototype, 'scrollTo')
      dispatchResize()
      scrollTo.mockClear()
      const summaries = screen.getAllByRole('button', { name: /^worked/i })
      return { store, scroll, geometry, scrollTo, summary: summaries[0] }
    }

    async function clickSummary(summary: HTMLElement) {
      await userEvent.click(summary)
      await nextTick()
    }

    async function finishAnimation(index = 0) {
      const trace = screen.getAllByTestId('agent-work-summary-content')[index]
      await fireEvent.animationEnd(trace, {
        animationName: getComputedStyle(trace).animationName,
      })
      await nextTick()
    }

    async function startNextTurn(
      store: ReturnType<typeof useAgentConversationStore>,
    ) {
      const next = toTurnId('msg-next')
      store.recordUser(next, 'make another cat')
      store.startTurn(next)
      await nextTick()
      await nextTick()
    }

    it('does not scroll when a trace expands or collapses at the end', async () => {
      const { geometry, scrollTo, summary } = await mountCompletedTurnAtEnd()

      await clickSummary(summary)
      geometry.trace = 200
      dispatchResize()
      await clickSummary(summary)
      geometry.trace = 0
      dispatchResize()
      await nextTick()

      expect(scrollTo).not.toHaveBeenCalled()
    })

    it('disables browser scroll anchoring only while a trace toggle is paused', async () => {
      const { scroll, summary } = await mountCompletedTurnAtEnd()

      expect(scroll).not.toHaveClass('[overflow-anchor:none]')

      await clickSummary(summary)
      expect(scroll).toHaveClass('[overflow-anchor:none]')

      await finishAnimation()
      expect(scroll).not.toHaveClass('[overflow-anchor:none]')
    })

    it('does not follow new content while a toggled trace is still opening', async () => {
      const { store, scrollTo, summary } = await mountCompletedTurnAtEnd()
      await clickSummary(summary)

      await startNextTurn(store)

      expect(scrollTo).not.toHaveBeenCalled()
    })

    it('follows the next turn once a collapse unmounts the trace, not when its close animation ends', async () => {
      const { store, geometry, scrollTo, summary } =
        await mountCompletedTurnAtEnd()
      await clickSummary(summary)
      geometry.trace = 200
      dispatchResize()
      await finishAnimation()
      await clickSummary(summary)
      geometry.trace = 0
      dispatchResize()

      geometry.trace = 200
      await finishAnimation()
      await startNextTurn(store)

      expect(scrollTo).toHaveBeenCalledWith({ top: 500, behavior: 'instant' })
    })

    it('keeps following a streaming reply when an earlier trace collapses at the end', async () => {
      const { store, geometry, scrollTo, summary } =
        await mountCompletedTurnAtEnd({ content: 400, scrollTop: 0 })
      await clickSummary(summary)
      await finishAnimation()
      await startNextTurn(store)
      scrollTo.mockClear()

      await clickSummary(summary)
      geometry.content = 700
      dispatchResize()

      expect(scrollTo).toHaveBeenCalledWith({ top: 200, behavior: 'instant' })
    })

    it('follows the next turn when an opened trace settles within the intent tolerance', async () => {
      const { store, geometry, scrollTo, summary } =
        await mountCompletedTurnAtEnd()
      await clickSummary(summary)
      geometry.trace = 0.5
      dispatchResize()
      await finishAnimation()

      await startNextTurn(store)

      expect(scrollTo).toHaveBeenCalledWith({ top: 500.5, behavior: 'instant' })
    })

    it('keeps following paused until the last toggled trace settles', async () => {
      const { geometry, scrollTo } = await mountCompletedTurnAtEnd({
        content: 400,
        scrollTop: 0,
        turns: 2,
      })
      const [first, second] = screen.getAllByRole('button', {
        name: /^worked/i,
      })
      await clickSummary(first)
      await clickSummary(second)
      geometry.trace = 80
      dispatchResize()

      await finishAnimation(0)
      geometry.trace = 300
      dispatchResize()

      expect(scrollTo).not.toHaveBeenCalled()
      await finishAnimation(1)
      expect(screen.getByRole('button', { name: 'Latest' })).toBeInTheDocument()
    })

    it('keeps following paused when a second toggled trace settles before the first', async () => {
      const { scroll, geometry, scrollTo } = await mountCompletedTurnAtEnd({
        content: 400,
        scrollTop: 0,
        turns: 2,
      })
      const [first, second] = screen.getAllByRole('button', {
        name: /^worked/i,
      })
      await clickSummary(first)
      await clickSummary(second)
      geometry.trace = 80
      dispatchResize()

      await finishAnimation(1)
      geometry.trace = 300
      dispatchResize()

      expect(scrollTo).not.toHaveBeenCalled()
      expect(scroll).toHaveClass('[overflow-anchor:none]')
      await finishAnimation(0)
      expect(scroll).not.toHaveClass('[overflow-anchor:none]')
      expect(screen.getByRole('button', { name: 'Latest' })).toBeInTheDocument()
    })

    it('resumes following when a WorkSummary unmounts right after opening before its trace mounts', async () => {
      const { store, scroll, scrollTo, summary } =
        await mountCompletedTurnAtEnd()
      store.setThreadId('th')
      await nextTick()
      scrollTo.mockClear()

      summary.click()
      await nextTick()
      expect(scroll).toHaveClass('[overflow-anchor:none]')
      expect(
        screen.queryByTestId('agent-activity-trace'),
      ).not.toBeInTheDocument()
      store.hydrate([
        {
          id: 'row-2',
          thread_id: 'th',
          seq: 1,
          turn_id: 'turn-2',
          status: 'complete',
          role: 'user',
          content: { text: 'replaced' },
        },
      ])
      await nextTick()
      await nextTick()

      expect(scroll).not.toHaveClass('[overflow-anchor:none]')
      scrollTo.mockClear()
      await startNextTurn(store)
      expect(scrollTo).toHaveBeenCalled()
    })

    it('keeps reading and keeps Latest visible when toggling a trace 10px from the end', async () => {
      const { store, scroll, scrollTo, summary } =
        await mountCompletedTurnAtEnd()
      await fireEvent.wheel(scroll)
      scroll.scrollTop = 490
      await fireEvent.scroll(scroll)
      expect(screen.getByRole('button', { name: 'Latest' })).toBeInTheDocument()

      await clickSummary(summary)
      expect(screen.getByRole('button', { name: 'Latest' })).toBeInTheDocument()
      await finishAnimation()
      await clickSummary(summary)
      await finishAnimation()
      scrollTo.mockClear()

      await startNextTurn(store)

      expect(scrollTo).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'Latest' })).toBeInTheDocument()
    })

    it('settles an opened trace when CSS animations are disabled', async () => {
      vi.mocked(globalThis.getComputedStyle).mockRestore()
      const { store, scroll, scrollTo, summary } =
        await mountCompletedTurnAtEnd({ content: 400, scrollTop: 0 })

      await clickSummary(summary)
      await nextTick()

      expect(scroll).not.toHaveClass('[overflow-anchor:none]')
      await startNextTurn(store)
      expect(scrollTo).toHaveBeenCalled()
    })

    it('does not scroll to latest when an overflowing trace opens with CSS animations disabled', async () => {
      vi.mocked(globalThis.getComputedStyle).mockRestore()
      const { geometry, scroll, scrollTo, summary } =
        await mountCompletedTurnAtEnd()
      geometry.trace = 200

      await clickSummary(summary)
      dispatchResize()

      expect(scroll).not.toHaveClass('[overflow-anchor:none]')
      expect(scrollTo).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'Latest' })).toBeInTheDocument()
    })

    it('keeps an overflowing trace anchored when reopened without CSS animations', async () => {
      vi.mocked(globalThis.getComputedStyle).mockRestore()
      const { geometry, scroll, scrollTo, summary } =
        await mountCompletedTurnAtEnd()
      geometry.trace = 200

      await clickSummary(summary)
      await clickSummary(summary)
      expect(
        screen.queryByTestId('agent-activity-trace'),
      ).not.toBeInTheDocument()
      scrollTo.mockClear()

      await clickSummary(summary)
      dispatchResize()

      expect(scroll).not.toHaveClass('[overflow-anchor:none]')
      expect(scrollTo).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'Latest' })).toBeInTheDocument()
    })

    it.for([
      {
        outcome: 'hides Latest',
        conversation: 'a conversation that scrolls',
        content: 1_000,
        scrollTop: 500,
        trace: 0,
        showsLatest: false,
      },
      {
        outcome: 'shows Latest',
        conversation: 'a conversation pushed past the end',
        content: 1_000,
        scrollTop: 500,
        trace: 200,
        showsLatest: true,
      },
    ])(
      '$outcome while a toggled trace opens in $conversation',
      async ({ content, scrollTop, trace, showsLatest }) => {
        const { geometry, summary } = await mountCompletedTurnAtEnd({
          content,
          scrollTop,
        })

        await clickSummary(summary)
        geometry.trace = trace
        dispatchResize()
        await nextTick()

        expect(screen.queryByRole('button', { name: 'Latest' }) !== null).toBe(
          showsLatest,
        )
      },
    )

    it('keeps following paused when a scroll event lands at the end during the toggle', async () => {
      const { scroll, geometry, scrollTo, summary } =
        await mountCompletedTurnAtEnd()
      await clickSummary(summary)

      await fireEvent.scroll(scroll)
      geometry.trace = 200
      dispatchResize()

      expect(scrollTo).not.toHaveBeenCalled()
    })

    it('keeps following paused while the Worked trigger is pressed at the end', async () => {
      const { geometry, scrollTo, summary } = await mountCompletedTurnAtEnd()
      await clickSummary(summary)
      const user = userEvent.setup()

      await user.pointer({ keys: '[MouseLeft>]', target: summary })
      geometry.trace = 200
      dispatchResize()

      expect(scrollTo).not.toHaveBeenCalled()
    })

    it('keeps following paused when Enter collapses another open Worked trace while a trace is opening', async () => {
      const { geometry, scrollTo } = await mountCompletedTurnAtEnd({
        content: 400,
        scrollTop: 0,
        turns: 2,
      })
      const [first, second] = screen.getAllByRole('button', {
        name: /^worked/i,
      })
      await clickSummary(second)
      await clickSummary(first)
      scrollTo.mockClear()

      second.focus()
      await userEvent.keyboard('{Enter}')
      await nextTick()
      geometry.trace = 200
      dispatchResize()

      expect(scrollTo).not.toHaveBeenCalled()
    })

    it('keeps following paused when touchstart collapses another open Worked trace while a trace is opening', async () => {
      const { geometry, scrollTo } = await mountCompletedTurnAtEnd({
        content: 400,
        scrollTop: 0,
        turns: 2,
      })
      const [first, second] = screen.getAllByRole('button', {
        name: /^worked/i,
      })
      await clickSummary(second)
      await clickSummary(first)
      scrollTo.mockClear()

      await fireEvent.touchStart(second)
      await clickSummary(second)
      geometry.trace = 200
      dispatchResize()

      expect(scrollTo).not.toHaveBeenCalled()
    })

    it.for([
      { label: 'an upward wheel', init: { deltaY: -100 } },
      { label: 'a horizontal wheel', init: { deltaX: 50, deltaY: 0 } },
    ])(
      'keeps following paused when $label fires at the end during a toggle',
      async ({ init }) => {
        const { scroll, geometry, scrollTo, summary } =
          await mountCompletedTurnAtEnd()
        await clickSummary(summary)
        scrollTo.mockClear()

        scroll.dispatchEvent(new WheelEvent('wheel', init))
        geometry.trace = 200
        dispatchResize()

        expect(scrollTo).not.toHaveBeenCalled()
      },
    )

    it('hides Latest when a conversation read from the top is emptied', async () => {
      const { store, scroll } = await mountCompletedTurnAtEnd({ scrollTop: 0 })
      await fireEvent.scroll(scroll)
      expect(screen.getByRole('button', { name: 'Latest' })).toBeInTheDocument()

      store.reset()
      await nextTick()
      await nextTick()

      expect(
        screen.queryByRole('button', { name: 'Latest' }),
      ).not.toBeInTheDocument()
    })

    it.for(['wheel', 'touchstart', 'keydown', 'pointerdown'])(
      'follows again when %s happens within the intent tolerance after a toggle',
      async (type) => {
        const { scroll, geometry, scrollTo, summary } =
          await mountCompletedTurnAtEnd()
        await clickSummary(summary)

        scroll.scrollTop = 499.5
        scroll.dispatchEvent(
          type === 'wheel'
            ? new WheelEvent('wheel', { deltaY: 100 })
            : new Event(type),
        )
        geometry.trace = 200
        dispatchResize()

        expect(scrollTo).toHaveBeenCalledWith({ top: 700, behavior: 'instant' })
      },
    )

    it('keeps reading when input happens 10px from the end after a toggle', async () => {
      const { scroll, geometry, scrollTo, summary } =
        await mountCompletedTurnAtEnd()
      await clickSummary(summary)

      scroll.scrollTop = 490
      scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }))
      geometry.trace = 200
      dispatchResize()

      expect(scrollTo).not.toHaveBeenCalled()
    })

    it('keeps reading when input happens away from the end after a toggle', async () => {
      const { scroll, geometry, scrollTo, summary } =
        await mountCompletedTurnAtEnd()
      await clickSummary(summary)
      geometry.trace = 200
      dispatchResize()

      await fireEvent.wheel(scroll, { deltaY: -100 })
      geometry.content = 1_200
      dispatchResize()

      expect(scrollTo).not.toHaveBeenCalled()
    })

    it('follows again once the reader scrolls back to the end after a toggle', async () => {
      const { scroll, geometry, scrollTo, summary } =
        await mountCompletedTurnAtEnd()
      await clickSummary(summary)
      geometry.trace = 200
      dispatchResize()
      await fireEvent.wheel(scroll, { deltaY: 100 })
      geometry.content = 1_200
      dispatchResize()

      scroll.scrollTop = 900
      await fireEvent.scroll(scroll)
      geometry.content = 1_400
      dispatchResize()

      expect(scrollTo).toHaveBeenCalledWith({ top: 1_100, behavior: 'instant' })
    })
  })

  it('starts a restored conversation at the latest message', async () => {
    const assistant = assistantMessage({
      parts: [{ type: 'text', text: 'latest reply', state: 'done' }],
    })
    render(ConversationView, {
      props: { entries: [assistant] },
      global: { plugins: [i18n] },
    })
    const scrollContainer = screen.getByTestId('agent-conversation-scroll')
    Object.defineProperties(scrollContainer, {
      scrollTo: { value: undefined },
      scrollHeight: { value: 512 },
      scrollTop: { value: 0, writable: true },
    })
    await nextTick()

    expect(scrollContainer.scrollTop).toBe(512)
  })

  it('does not follow new content after the user scrolls up', async () => {
    const { store } = mountHarness()
    store.recordUser(T, 'make a cat')
    store.startTurn(T)
    await nextTick()
    await nextTick()

    const scrollTo = vi.fn()
    Element.prototype.scrollTo = scrollTo
    const scrollContainer = screen.getByTestId('agent-conversation-scroll')
    let scrollHeight = 1_000
    let scrollTop = 100
    Object.defineProperties(scrollContainer, {
      scrollHeight: { get: () => scrollHeight },
      scrollTop: { get: () => scrollTop },
      clientHeight: { value: 500 },
    })
    await nextTick()
    dispatchResize()
    dispatchResize()
    scrollHeight = 1_200
    scrollTop = 490
    await userEvent.pointer([{ target: scrollContainer, keys: '[MouseLeft>]' }])
    await fireEvent.scroll(scrollContainer)
    scrollTo.mockClear()
    dispatchResize()

    store.ingest(delta('msg-1', 'Here is a cat'))
    await nextTick()
    await nextTick()

    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('shows a scroll-to-latest button when scrolled up and returns to bottom on click', async () => {
    const assistant = assistantMessage()
    let scrollTop = 100
    const scrollTo = vi.fn(
      (optionsOrX?: ScrollToOptions | number, y?: number) => {
        const top =
          typeof optionsOrX === 'number'
            ? (y ?? optionsOrX)
            : (optionsOrX?.top ?? 0)
        scrollTop = Math.min(top, 500)
      },
    )
    Element.prototype.scrollTo = scrollTo

    const { rerender } = render(ConversationView, {
      props: { entries: [assistant] },
      global: { plugins: [i18n] },
    })

    expect(
      screen.queryByRole('button', { name: 'Latest' }),
    ).not.toBeInTheDocument()

    const scrollContainer = screen.getByTestId('agent-conversation-scroll')
    Object.defineProperties(scrollContainer, {
      scrollHeight: { value: 1_000 },
      scrollTop: { get: () => scrollTop },
      clientHeight: { value: 500 },
    })
    await nextTick()
    scrollTop = 100
    await userEvent.pointer([{ target: scrollContainer, keys: '[MouseLeft>]' }])
    await fireEvent.scroll(scrollContainer)
    const jump = await screen.findByRole('button', { name: 'Latest' })
    expect(jump).toHaveTextContent('')

    await userEvent.click(jump)
    expect(scrollTo).toHaveBeenCalled()
    expect(scrollContainer.scrollTop).toBe(500)
    await fireEvent.scroll(scrollContainer)
    expect(
      screen.queryByRole('button', { name: 'Latest' }),
    ).not.toBeInTheDocument()

    scrollTo.mockClear()
    await rerender({
      entries: [
        {
          ...assistant,
          parts: [{ type: 'text', text: 'hello again', state: 'done' }],
        },
      ],
    })
    await nextTick()
    expect(scrollTo).toHaveBeenCalled()
  })

  it('resumes following when the conversation identity changes', async () => {
    const assistant = assistantMessage({
      parts: [{ type: 'text', text: 'first thread', state: 'done' }],
    })
    const scrollTo = vi.fn()
    Element.prototype.scrollTo = scrollTo
    const { rerender } = render(ConversationView, {
      props: { entries: [assistant], conversationId: 'thread-1' },
      global: { plugins: [i18n] },
    })

    const scrollContainer = screen.getByTestId('agent-conversation-scroll')
    Object.defineProperties(scrollContainer, {
      scrollHeight: { value: 1_000 },
      scrollTop: { value: 100 },
      clientHeight: { value: 500 },
    })
    await nextTick()
    await fireEvent.scroll(scrollContainer)
    expect(
      await screen.findByRole('button', { name: 'Latest' }),
    ).toBeInTheDocument()

    scrollTo.mockClear()
    await rerender({
      conversationId: 'thread-2',
      entries: [assistant],
    })
    await userEvent.pointer([{ target: scrollContainer, keys: '[MouseLeft>]' }])
    await fireEvent.scroll(scrollContainer)
    await rerender({
      conversationId: 'thread-2',
      entries: [
        {
          ...assistant,
          id: toTurnId('msg-2'),
          parts: [{ type: 'text', text: 'other thread', state: 'done' }],
        },
      ],
    })
    await nextTick()
    await nextTick()

    expect(
      screen.queryByRole('button', { name: 'Latest' }),
    ).not.toBeInTheDocument()
    expect(scrollTo).toHaveBeenCalled()
  })

  it('does not re-enable following when a new conversation receives its id', async () => {
    const assistant = assistantMessage({
      parts: [{ type: 'text', text: 'first reply', state: 'done' }],
      streaming: true,
    })
    const scrollTo = vi.fn()
    Element.prototype.scrollTo = scrollTo
    const { rerender } = render(ConversationView, {
      props: { entries: [assistant], conversationId: null },
      global: { plugins: [i18n] },
    })
    const scrollContainer = screen.getByTestId('agent-conversation-scroll')
    Object.defineProperties(scrollContainer, {
      scrollHeight: { value: 1_000 },
      scrollTop: { value: 100 },
      clientHeight: { value: 500 },
    })
    await nextTick()
    await userEvent.pointer([{ target: scrollContainer, keys: '[MouseLeft>]' }])
    await fireEvent.scroll(scrollContainer)
    scrollTo.mockClear()

    await rerender({ entries: [assistant], conversationId: 'thread-1' })
    await rerender({
      conversationId: 'thread-1',
      entries: [
        {
          ...assistant,
          parts: [
            { type: 'text', text: 'first reply continued', state: 'done' },
          ],
        },
      ],
    })
    await nextTick()
    await nextTick()

    expect(scrollTo).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Latest' })).toBeInTheDocument()
  })

  it.for([
    { distance: 0.5, follows: true },
    { distance: 1.1, follows: false },
    { distance: 16.4, follows: false },
  ])(
    'follows only within the intent tolerance at $distance px',
    async ({ distance, follows }) => {
      const assistant = assistantMessage()
      const scrollTo = vi.fn()
      Element.prototype.scrollTo = scrollTo
      const { rerender } = render(ConversationView, {
        props: { entries: [assistant] },
        global: { plugins: [i18n] },
      })
      const scrollContainer = screen.getByTestId('agent-conversation-scroll')
      Object.defineProperties(scrollContainer, {
        scrollHeight: { value: 1_000 },
        scrollTop: { value: 500 - distance },
        clientHeight: { value: 500 },
      })
      await nextTick()
      await userEvent.pointer([
        { target: scrollContainer, keys: '[MouseLeft>]' },
      ])
      await fireEvent.scroll(scrollContainer)

      scrollTo.mockClear()
      await rerender({
        entries: [
          {
            ...assistant,
            parts: [{ type: 'text', text: 'hello again', state: 'done' }],
          },
        ],
      })
      await nextTick()

      expect(Boolean(screen.queryByRole('button', { name: 'Latest' }))).toBe(
        !follows,
      )
      expect(scrollTo).toHaveBeenCalledTimes(follows ? 1 : 0)
    },
  )

  it('preserves a scroll-away while the content watcher waits to render', async () => {
    const assistant = assistantMessage({ streaming: true })
    const scrollTo = vi.fn()
    Element.prototype.scrollTo = scrollTo
    const { rerender } = render(ConversationView, {
      props: { entries: [assistant] },
      global: { plugins: [i18n] },
    })
    let scrollTop = 500
    const scrollContainer = screen.getByTestId('agent-conversation-scroll')
    Object.defineProperties(scrollContainer, {
      scrollHeight: { value: 1_000 },
      scrollTop: { get: () => scrollTop },
      clientHeight: { value: 500 },
    })
    await nextTick()
    scrollTo.mockClear()

    const rendering = rerender({
      entries: [
        {
          ...assistant,
          parts: [{ type: 'text', text: 'hello again', state: 'done' }],
        },
      ],
    })
    scrollTop = 480
    scrollContainer.dispatchEvent(new Event('scroll'))
    await rendering
    await nextTick()

    expect(scrollTo).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Latest' })).toBeInTheDocument()
  })

  it('keeps following when content grows before a short follow scroll lands', async () => {
    const assistant = assistantMessage({ streaming: true })
    let scrollTop = 0
    const scrollTo = vi.fn((options?: ScrollToOptions | number) => {
      scrollTop = typeof options === 'number' ? options : (options?.top ?? 0)
    })
    Element.prototype.scrollTo = scrollTo
    render(ConversationView, {
      props: { entries: [assistant] },
      global: { plugins: [i18n] },
    })
    let scrollHeight = 276
    const scrollContainer = screen.getByTestId('agent-conversation-scroll')
    Object.defineProperties(scrollContainer, {
      scrollHeight: { get: () => scrollHeight },
      scrollTop: { get: () => scrollTop },
      clientHeight: { value: 272 },
    })
    await nextTick()

    resizeCallbacks.at(0)?.()
    expect(scrollTop).toBe(4)
    scrollHeight = 404
    scrollContainer.dispatchEvent(new Event('scroll'))
    resizeCallbacks.at(0)?.()
    await nextTick()

    expect(scrollTop).toBe(132)
    expect(
      screen.queryByRole('button', { name: 'Latest' }),
    ).not.toBeInTheDocument()
  })

  describe('when credits run out', () => {
    function renderScrolledUp(props: Record<string, unknown> = {}) {
      let scrollTop = 100
      const scrollTo = vi.fn((options?: ScrollToOptions | number) => {
        scrollTop = typeof options === 'number' ? options : (options?.top ?? 0)
      })
      Element.prototype.scrollTo = scrollTo
      const utils = render(ConversationView, {
        props: { entries: [assistantMessage()], ...props },
        global: { plugins: [i18n] },
      })
      const scrollContainer = screen.getByTestId('agent-conversation-scroll')
      Object.defineProperties(scrollContainer, {
        scrollHeight: { value: 1_000 },
        scrollTop: { get: () => scrollTop },
        clientHeight: { value: 500 },
      })
      const scrollAway = async () => {
        scrollTop = 100
        await userEvent.pointer([
          { target: scrollContainer, keys: '[MouseLeft>]' },
        ])
        await fireEvent.scroll(scrollContainer)
        await screen.findByRole('button', { name: 'Latest' })
      }
      return { ...utils, scrollContainer, scrollTo, scrollAway }
    }

    it('reveals the stop message when the credits card appears, even after the user scrolled up', async () => {
      const { rerender, scrollContainer, scrollTo, scrollAway } =
        renderScrolledUp()
      await nextTick()
      await scrollAway()
      scrollTo.mockClear()

      await rerender({ entries: [assistantMessage()], creditsStopped: true })
      await nextTick()
      await nextTick()

      expect(scrollTo).toHaveBeenCalledWith(
        expect.objectContaining({ top: 500 }),
      )
      await fireEvent.scroll(scrollContainer)
      expect(
        screen.queryByRole('button', { name: 'Latest' }),
      ).not.toBeInTheDocument()
    })

    it('keeps following the stop text that lands after the credits card', async () => {
      const { rerender, scrollTo, scrollAway } = renderScrolledUp()
      await nextTick()
      await scrollAway()

      await rerender({ entries: [assistantMessage()], creditsStopped: true })
      await nextTick()
      scrollTo.mockClear()
      await rerender({
        entries: [
          assistantMessage({
            parts: [
              { type: 'text', text: 'hello', state: 'done' },
              {
                type: 'text',
                text: 'I could not run this: out of model credit.',
                state: 'done',
              },
            ],
          }),
        ],
        creditsStopped: true,
      })
      await nextTick()
      await nextTick()

      expect(scrollTo).toHaveBeenCalled()
    })

    it('reveals an inline credits stop that lands while the user is scrolled up', async () => {
      const { rerender, scrollTo, scrollAway } = renderScrolledUp()
      await nextTick()
      await scrollAway()
      scrollTo.mockClear()

      await rerender({
        entries: [
          assistantMessage({
            parts: [
              { type: 'text', text: 'hello', state: 'done' },
              { type: 'paywall' },
            ],
          }),
        ],
      })
      await nextTick()
      await nextTick()

      expect(scrollTo).toHaveBeenCalledWith(
        expect.objectContaining({ top: 500 }),
      )
    })

    it('reveals an inline stop that replaces a standing card that was already up', async () => {
      const { rerender, scrollTo, scrollAway } = renderScrolledUp({
        creditsStopped: true,
      })
      await nextTick()
      await nextTick()
      await scrollAway()
      scrollTo.mockClear()

      await rerender({
        entries: [
          assistantMessage({
            parts: [
              { type: 'text', text: 'hello', state: 'done' },
              { type: 'paywall' },
            ],
          }),
        ],
        creditsStopped: false,
      })
      await nextTick()
      await nextTick()

      expect(scrollTo).toHaveBeenCalledWith(
        expect.objectContaining({ top: 500 }),
      )
    })

    it('reveals a send refused for credits while the user is scrolled up', async () => {
      const user = (status: 'sending' | 'failed') => ({
        id: toTurnId('pending-1'),
        role: 'user' as const,
        text: 'make a cat',
        pending: {
          clientMessageId: 'pending-1',
          status,
          ...(status === 'failed' && {
            failure: { kind: 'paywall' as const, message: 'Out of credits' },
          }),
        },
      })
      const { rerender, scrollTo, scrollAway } = renderScrolledUp()
      await rerender({ entries: [assistantMessage(), user('sending')] })
      await nextTick()
      await nextTick()
      await scrollAway()
      scrollTo.mockClear()

      await rerender({ entries: [assistantMessage(), user('failed')] })
      await nextTick()
      await nextTick()

      expect(scrollTo).toHaveBeenCalledWith(
        expect.objectContaining({ top: 500 }),
      )
    })

    it('does not pull the user back down while the card simply stays up', async () => {
      const { rerender, scrollTo, scrollAway } = renderScrolledUp({
        creditsStopped: true,
      })
      await nextTick()
      await nextTick()
      await scrollAway()
      scrollTo.mockClear()

      await rerender({
        entries: [
          assistantMessage({
            parts: [{ type: 'text', text: 'hello again', state: 'done' }],
          }),
        ],
        creditsStopped: true,
      })
      await nextTick()
      await nextTick()

      expect(scrollTo).not.toHaveBeenCalled()
    })
  })

  it('fades only the edges where content continues past the view', async () => {
    const assistant = assistantMessage()

    const { container } = render(ConversationView, {
      props: { entries: [assistant] },
      global: { plugins: [i18n] },
    })

    // oxlint-disable-next-line testing-library/no-node-access -- scroll container has no queryable role; mask classes are the behavior under test
    const scroll = container.firstElementChild?.firstElementChild as HTMLElement
    const topMask = 'mask-t-from-[calc(100%-2rem)]'
    const bottomMask = 'mask-b-from-[calc(100%-2rem)]'

    const [fireTop] = intersectionCallbacks

    expect(scroll.classList.contains(topMask)).toBe(false)
    expect(scroll.classList.contains(bottomMask)).toBe(false)

    fireTop([{ isIntersecting: false }])
    await nextTick()
    expect(scroll.classList.contains(topMask)).toBe(true)
    expect(scroll.classList.contains(bottomMask)).toBe(false)

    fireTop([{ isIntersecting: true }])
    await nextTick()
    expect(scroll.classList.contains(topMask)).toBe(false)

    Object.defineProperties(scroll, {
      scrollHeight: { value: 1_000 },
      scrollTop: { value: 100 },
      clientHeight: { value: 500 },
    })
    await fireEvent.scroll(scroll)
    expect(scroll.classList.contains(bottomMask)).toBe(true)
    expect(scroll.classList.contains(topMask)).toBe(false)
  })

  it('keeps a single persistent sr-only status live region that announces when any visible user message is sending', async () => {
    const sendingLabel = i18n.global.t('agent.sendingMessage')
    const { rerender } = render(ConversationView, {
      props: { entries: [assistantMessage()] },
      global: { plugins: [i18n] },
    })

    const statusRegions = screen.getAllByRole('status')
    expect(statusRegions).toHaveLength(1)
    const status = statusRegions[0]
    expect(status).toHaveClass('sr-only')
    expect(status).toHaveTextContent('')
    expect(status).not.toHaveAttribute('aria-label')

    await rerender({
      entries: [
        assistantMessage(),
        {
          id: toTurnId('cm-1'),
          role: 'user',
          text: 'first sending',
          pending: { clientMessageId: 'cm-1', status: 'sending' },
        },
        {
          id: toTurnId('cm-2'),
          role: 'user',
          text: 'second sending',
          pending: { clientMessageId: 'cm-2', status: 'sending' },
        },
      ],
    })

    expect(screen.getAllByRole('status')).toEqual([status])
    expect(status).toHaveTextContent(sendingLabel)
    expect(status).toHaveAttribute('aria-label', sendingLabel)

    await rerender({
      entries: [
        assistantMessage(),
        {
          id: toTurnId('cm-1'),
          role: 'user',
          text: 'first sending',
        },
      ],
    })

    expect(screen.getAllByRole('status')).toEqual([status])
    expect(status).toHaveTextContent('')
    expect(status).not.toHaveAttribute('aria-label')
  })
})
