import { describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { useDismissOnSend } from './useDismissOnSend'

function setup() {
  const userMessageCount = ref(0)
  const tabA = { path: 'workflows/Untitled.json' }
  const tabB = { path: 'workflows/Other.json' }
  const activeTab = ref<object | null>(tabA)
  const dismiss = vi.fn()
  effectScope().run(() =>
    useDismissOnSend({ userMessageCount, activeTab, dismiss })
  )
  return { userMessageCount, activeTab, dismiss, tabA, tabB }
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
})
