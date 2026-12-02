import { render } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'

import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'

import { useBlankCanvasSearch } from './useBlankCanvasSearch'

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
        search = useBlankCanvasSearch(query, ref(true))
        return () => null
      }
    })
  )
  return { query, search }
}

describe('useBlankCanvasSearch while typing', () => {
  beforeEach(() => seedTemplates())

  it('shows the strong match first the moment the query is typed', async () => {
    const { query, search } = mountSearch()

    query.value = 'krea 2 text to image'
    await nextTick()

    expect(search.list.value.topHit?.name).toBe('image_krea2_t2i')
    expect(search.list.value.agent).toBe('last')
  })

  it('keeps the template on top once it leads, at every step of typing', async () => {
    const { query, search } = mountSearch()
    const typed = 'krea 2 text to image'
    const leaders: string[] = []

    for (let end = 1; end <= typed.length; end++) {
      query.value = typed.slice(0, end)
      await nextTick()
      if (search.isListShown.value)
        leaders.push(search.list.value.agent === 'first' ? 'agent' : 'template')
    }

    const firstTemplateLead = leaders.indexOf('template')
    expect(firstTemplateLead).toBeGreaterThanOrEqual(0)
    expect(leaders.slice(firstTemplateLead)).not.toContain('agent')
    expect(search.list.value.topHit?.name).toBe('image_krea2_t2i')
  })

  it('waits for a second character before showing the list', async () => {
    const { query, search } = mountSearch()

    query.value = 'k'
    await nextTick()
    expect(search.isListShown.value).toBe(false)

    query.value = 'kr'
    await nextTick()
    expect(search.isListShown.value).toBe(true)
  })

  it('keeps the last results while only filler words are typed', async () => {
    const { query, search } = mountSearch()

    query.value = 'krea 2'
    await nextTick()
    query.value = 'turn my'
    await nextTick()

    expect(search.isListShown.value).toBe(true)
    expect(search.list.value.topHit?.name).toBe('image_krea2_t2i')
  })

  it('shows nothing for filler words when there is nothing to keep', async () => {
    const { query, search } = mountSearch()

    query.value = 'turn my'
    await nextTick()

    expect(search.isListShown.value).toBe(false)
  })

  it('shows a loading state, not a no-match list, until the catalog loads', async () => {
    seedTemplates({ isLoaded: false })
    const { query, search } = mountSearch()

    query.value = 'krea 2 text to image'
    await nextTick()

    expect(search.isLoading.value).toBe(true)
  })
})
