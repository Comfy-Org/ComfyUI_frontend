import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'

import StartScreenSearchBox from './StartScreenSearchBox.vue'

function renderComposing() {
  const hasContent = ref(false)
  const StartScreenComposerStub = defineComponent({
    setup(_, { expose }) {
      expose({ focus: () => {}, hasContent })
      return () => h('div')
    }
  })
  render(StartScreenSearchBox, {
    props: {
      composing: true,
      modelValue: '',
      uploadScope: 'new-tab-start:tab',
      draftKey: 'blank:tab'
    },
    global: { stubs: { StartScreenComposer: StartScreenComposerStub } }
  })
  return { hasContent }
}

describe('StartScreenSearchBox', () => {
  it('shows the leading icon while the composer is empty and hides it once it has content', async () => {
    const { hasContent } = renderComposing()
    expect(
      screen.getByTestId('new-tab-start-search-box-icon')
    ).toBeInTheDocument()

    hasContent.value = true
    await nextTick()
    expect(screen.queryByTestId('new-tab-start-search-box-icon')).toBeNull()

    hasContent.value = false
    await nextTick()
    expect(
      screen.getByTestId('new-tab-start-search-box-icon')
    ).toBeInTheDocument()
  })
})
