import { render } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'

import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'

import { LOADING_DELAY_MS, useBlankCanvasSearch } from './useBlankCanvasSearch'

type StoreTemplate = NonNullable<
  ReturnType<ReturnType<typeof useWorkflowTemplatesStore>['getTemplateByName']>
>

const catalog: StoreTemplate[] = [
  {
    name: 'image_krea2_t2i',
    title: 'Krea 2 Text to Image',
    description: '',
    mediaType: 'image',
    mediaSubtype: 'webp',
    tags: ['Text to Image'],
    sourceModule: 'default'
  },
  {
    name: 'video_wan_i2v',
    title: 'Wan Image to Video',
    description: '',
    mediaType: 'video',
    mediaSubtype: 'webp',
    sourceModule: 'default'
  }
]

function seedTemplates({ isLoaded = true }: { isLoaded?: boolean } = {}) {
  const store = useWorkflowTemplatesStore()
  store.isLoaded = isLoaded
  Object.assign(store, { enhancedTemplates: catalog })
  vi.mocked(store.getTemplateByName).mockImplementation((name: string) =>
    catalog.find((template) => template.name === name)
  )
}

function mountSearch() {
  const query = ref('')
  let search!: ReturnType<typeof useBlankCanvasSearch>
  render(
    defineComponent({
      setup() {
        search = useBlankCanvasSearch(query, ref(true), ref([]))
        return () => null
      }
    })
  )
  return { query, search }
}

describe('useBlankCanvasSearch while typing', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    seedTemplates()
  })

  it('shows results for the current text on the very first keystroke', async () => {
    const { query, search } = mountSearch()

    query.value = 'k'
    await nextTick()

    expect(search.isListShown.value).toBe(true)
    expect(search.isPending.value).toBe(false)
    expect(search.list.value.targets.at(-1)).toEqual({ kind: 'agent' })
  })

  it('moves the one highlight, and Enter, to the row under the pointer', async () => {
    const { query, search } = mountSearch()
    query.value = 'krea'
    await nextTick()

    search.highlight({ kind: 'agent' })

    expect(search.enterTarget.value).toEqual({ kind: 'agent' })
  })

  it('never falls back to a loading state while typing', async () => {
    const { query, search } = mountSearch()
    const typed = 'krea 2 text to image'
    const pendingSteps: string[] = []

    for (let end = 1; end <= typed.length; end++) {
      query.value = typed.slice(0, end)
      await nextTick()
      if (search.isPending.value) pendingSteps.push(query.value)
    }

    expect(pendingSteps).toEqual([])
    expect(search.enterTarget.value).toMatchObject({
      kind: 'template',
      template: { name: 'image_krea2_t2i' }
    })
    expect(search.list.value.targets.at(-1)).toEqual({ kind: 'agent' })
  })

  it('stays closed for a quick catalog load, then shows Finding for a slow one', async () => {
    seedTemplates({ isLoaded: false })
    const { query, search } = mountSearch()

    query.value = 'krea'
    await nextTick()
    expect(search.isListShown.value).toBe(false)

    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    expect(search.isListShown.value).toBe(true)
    expect(search.isPending.value).toBe(true)
  })

  it('closes when the bar is cleared', async () => {
    const { query, search } = mountSearch()

    query.value = 'krea'
    await nextTick()
    query.value = ''
    await nextTick()

    expect(search.isListShown.value).toBe(false)
  })
})
