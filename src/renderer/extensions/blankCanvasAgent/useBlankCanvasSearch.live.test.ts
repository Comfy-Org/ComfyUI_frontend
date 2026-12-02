import { render } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'

import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'

import { SEARCH_SETTLE_MS, useBlankCanvasSearch } from './useBlankCanvasSearch'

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

  async function settle() {
    await vi.advanceTimersByTimeAsync(SEARCH_SETTLE_MS)
    await nextTick()
  }

  it('opens on the first keystroke with only the finding row', async () => {
    const { query, search } = mountSearch()

    query.value = 'k'
    await nextTick()

    expect(search.isListShown.value).toBe(true)
    expect(search.isPending.value).toBe(true)
    expect(search.list.value.targets).toEqual([])
    expect(search.enterTarget.value).toBeNull()
  })

  it('never shows rows for an earlier query while typing', async () => {
    const { query, search } = mountSearch()
    const typed = 'krea 2 text to image'
    const rowsWhileTyping: number[] = []

    for (let end = 1; end <= typed.length; end++) {
      query.value = typed.slice(0, end)
      await vi.advanceTimersByTimeAsync(40)
      rowsWhileTyping.push(search.list.value.targets.length)
    }

    expect(rowsWhileTyping.every((count) => count === 0)).toBe(true)
  })

  it('shows the best match with the agent last once typing settles', async () => {
    const { query, search } = mountSearch()

    query.value = 'krea 2 text to image'
    await settle()

    expect(search.isPending.value).toBe(false)
    expect(search.list.value.topHit?.name).toBe('image_krea2_t2i')
    expect(search.list.value.targets.at(-1)).toEqual({ kind: 'agent' })
  })

  it('keeps the finding row until the catalog loads', async () => {
    seedTemplates({ isLoaded: false })
    const { query, search } = mountSearch()

    query.value = 'krea'
    await settle()

    expect(search.isPending.value).toBe(true)
  })

  it('closes when the bar is cleared', async () => {
    const { query, search } = mountSearch()

    query.value = 'krea'
    await settle()
    query.value = ''
    await nextTick()

    expect(search.isListShown.value).toBe(false)
  })
})
