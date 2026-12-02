import { describe, expect, it } from 'vitest'
import { effectScope, nextTick, reactive, ref } from 'vue'

import { createTabDismissals } from './tabDismissals'

function tab(path: string) {
  return reactive({ path })
}

function setup() {
  const open = ref<object[]>([])
  const scope = effectScope()
  const dismissals = scope.run(() => createTabDismissals(open))!
  return { open, dismissals }
}

describe('createTabDismissals', () => {
  it('shows the start screen again in a new tab after the dismissed one closes', async () => {
    const { open, dismissals } = setup()
    const first = tab('workflows/Unsaved Workflow.json')
    open.value = [first]
    dismissals.dismiss(first)

    open.value = []
    await nextTick()
    const next = tab('workflows/Unsaved Workflow.json')
    open.value = [next]
    await nextTick()

    expect(dismissals.isDismissed(next)).toBe(false)
  })

  it('keeps each open tab separate', () => {
    const { open, dismissals } = setup()
    const first = tab('workflows/Unsaved Workflow.json')
    const second = tab('workflows/Unsaved Workflow (2).json')
    open.value = [first, second]

    dismissals.dismiss(first)

    expect(dismissals.isDismissed(first)).toBe(true)
    expect(dismissals.isDismissed(second)).toBe(false)
  })

  it('follows the tab through a rename', () => {
    const { open, dismissals } = setup()
    const first = tab('workflows/Unsaved Workflow.json')
    open.value = [first]
    dismissals.dismiss(first)

    first.path = 'workflows/my-idea.json'

    expect(dismissals.isDismissed(first)).toBe(true)
  })

  it('forgets a dismissal once its tab closes, even if the same tab reopens', async () => {
    const { open, dismissals } = setup()
    const saved = tab('workflows/saved.json')
    open.value = [saved]
    dismissals.dismiss(saved)

    open.value = []
    await nextTick()
    open.value = [saved]
    await nextTick()

    expect(dismissals.isDismissed(saved)).toBe(false)
  })
})
