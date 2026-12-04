import { describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { isTabsOwnNewChat, useDismissOnSend } from './useDismissOnSend'

function setup() {
  const userMessageCount = ref(0)
  const tabA = { path: 'workflows/Untitled.json' }
  const tabB = { path: 'workflows/Other.json' }
  const activeTab = ref<object | null>(tabA)
  const showsOwnChat = ref(true)
  const dismiss = vi.fn()
  effectScope().run(() =>
    useDismissOnSend({
      userMessageCount,
      activeTab,
      showsChatOf: () => showsOwnChat.value,
      dismiss
    })
  )
  return { userMessageCount, activeTab, showsOwnChat, dismiss, tabA, tabB }
}

describe('useDismissOnSend', () => {
  it('dismisses the active tab when a message is sent to its chat', async () => {
    const { userMessageCount, dismiss, tabA } = setup()

    userMessageCount.value = 1
    await nextTick()

    expect(dismiss).toHaveBeenCalledWith(tabA)
  })

  it('dismisses again for each later send, on whichever tab is active', async () => {
    const { userMessageCount, activeTab, dismiss, tabB } = setup()

    userMessageCount.value = 1
    await nextTick()
    activeTab.value = tabB
    userMessageCount.value = 2
    await nextTick()

    expect(dismiss).toHaveBeenLastCalledWith(tabB)
  })

  it('does nothing when the chat is cleared or a tab switch shows fewer messages', async () => {
    const { userMessageCount, dismiss } = setup()
    userMessageCount.value = 2
    await nextTick()
    dismiss.mockClear()

    userMessageCount.value = 0
    await nextTick()

    expect(dismiss).not.toHaveBeenCalled()
  })

  it("keeps the screen when the message went to another tab's chat or a past conversation", async () => {
    const { userMessageCount, showsOwnChat, dismiss } = setup()
    showsOwnChat.value = false

    userMessageCount.value = 1
    await nextTick()

    expect(dismiss).not.toHaveBeenCalled()
  })
})

describe('isTabsOwnNewChat', () => {
  const tab = { path: 'workflows/Untitled.json' }
  const own = {
    tab,
    target: null,
    threadId: null,
    activeBlankChatId: 'blank:tab',
    tabBlankChatId: 'blank:tab'
  }

  it.for([
    { name: "the tab's own new chat", change: {}, owns: true },
    { name: 'a chat targeting this tab', change: { target: tab }, owns: true },
    {
      name: 'a chat targeting another tab',
      change: { target: { path: 'workflows/Other.json' } },
      owns: false
    },
    { name: 'a past conversation', change: { threadId: 'th-1' }, owns: false },
    {
      name: "another tab's new chat",
      change: { activeBlankChatId: 'blank:other' },
      owns: false
    }
  ])('is $owns for $name', ({ change, owns }) => {
    expect(isTabsOwnNewChat({ ...own, ...change })).toBe(owns)
  })
})
