import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'

import type { RecentRow } from './useRecentWorkflows'
import { useStartScreenSearch } from './useStartScreenSearch'

function template(name: string, title: string, extra = {}) {
  return {
    name,
    title,
    description: '',
    mediaType: 'image',
    mediaSubtype: 'webp',
    sourceModule: 'default',
    ...extra
  }
}

function recent(path: string, editedAt = 0): RecentRow {
  return {
    key: path,
    name: path,
    path,
    editedAt,
    open: false,
    unsaved: false,
    workflow: {} as RecentRow['workflow']
  }
}

function flushPromises(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve))
}

function setup(recentRows: RecentRow[] = [], canAskAgent = true) {
  const query = ref('')
  const scope = effectScope()
  const search = scope.run(() =>
    useStartScreenSearch(query, {
      recentRows: ref(recentRows),
      canAskAgent: ref(canAskAgent),
      active: ref(true)
    })
  )!
  return { query, search }
}

beforeEach(() => {
  const store = useWorkflowTemplatesStore()
  store.isLoaded = true
  Object.assign(store, {
    enhancedTemplates: [
      template('flux_street', 'Street photo with Flux'),
      template('wan_video', 'Wan video'),
      template('street_app', 'Street app', { isApp: true })
    ]
  })
  vi.mocked(store.loadWorkflowTemplates).mockResolvedValue(undefined)
})

describe('useStartScreenSearch', () => {
  it('still offers recent work and the agent when the template catalog load ends without a catalog', async () => {
    const store = useWorkflowTemplatesStore()
    store.isLoaded = false
    vi.mocked(store.loadWorkflowTemplates).mockResolvedValue(undefined)
    const query = ref('')
    const search = effectScope().run(() =>
      useStartScreenSearch(query, {
        recentRows: ref([recent('workflows/street-night.json')]),
        canAskAgent: ref(true),
        active: ref(true)
      })
    )!
    await vi.waitFor(() =>
      expect(store.loadWorkflowTemplates).toHaveBeenCalled()
    )
    await flushPromises()

    query.value = 'street'
    await nextTick()

    expect(search.isPending.value).toBe(false)
    expect(search.isShown.value).toBe(true)
    const kinds = search.results.value.targets.map((target) => target.kind)
    expect(kinds).toContain('recent')
    expect(kinds).toContain('agent')
  })

  it('loads the template catalog only once the screen is shown', async () => {
    const store = useWorkflowTemplatesStore()
    store.isLoaded = false
    const active = ref(false)
    effectScope().run(() =>
      useStartScreenSearch(ref(''), {
        recentRows: ref([]),
        canAskAgent: ref(true),
        active
      })
    )

    expect(store.loadWorkflowTemplates).not.toHaveBeenCalled()

    active.value = true
    await nextTick()

    expect(store.loadWorkflowTemplates).toHaveBeenCalledOnce()
  })

  it('shows nothing until the first keystroke', () => {
    const { search } = setup()

    expect(search.isShown.value).toBe(false)
    expect(search.results.value.targets).toEqual([])
  })

  it('groups matching recent workflows and templates, with the agent last', async () => {
    const { query, search } = setup([recent('workflows/street-night.json')])

    query.value = 'street'
    await nextTick()

    const { recent: recentRows, templates, targets } = search.results.value
    expect(recentRows.map((row) => row.path)).toEqual([
      'workflows/street-night.json'
    ])
    expect(templates.map((t) => t.name)).toEqual(['flux_street'])
    expect(targets.at(-1)).toEqual({ kind: 'agent' })
  })

  it('leaves apps out of the templates', async () => {
    const { query, search } = setup()

    query.value = 'street'
    await nextTick()

    expect(search.results.value.templates.map((t) => t.name)).not.toContain(
      'street_app'
    )
  })

  it('moves one highlight with the keyboard and the pointer, wrapping round', async () => {
    const { query, search } = setup([recent('workflows/street-night.json')])
    query.value = 'street'
    await nextTick()

    expect(search.activeTarget.value?.kind).toBe('recent')
    search.move(1)
    expect(search.activeTarget.value?.kind).toBe('template')
    search.move(1)
    expect(search.activeTarget.value).toEqual({ kind: 'agent' })
    search.move(1)
    expect(search.activeTarget.value?.kind).toBe('recent')

    search.highlight({ kind: 'agent' })
    expect(search.activeTarget.value).toEqual({ kind: 'agent' })
  })

  it('puts the highlight back on the first row when the results change', async () => {
    const recentRows = ref<RecentRow[]>([])
    const query = ref('street')
    const search = effectScope().run(() =>
      useStartScreenSearch(query, {
        recentRows,
        canAskAgent: ref(true),
        active: ref(true)
      })
    )!
    await nextTick()
    search.move(1)

    recentRows.value = [recent('workflows/street-night.json')]
    await nextTick()

    expect(search.activeTarget.value?.kind).toBe('recent')
  })

  it('puts the highlight back on the first row when the query changes', async () => {
    const { query, search } = setup()
    query.value = 'street'
    await nextTick()
    search.move(1)

    query.value = 'wan'
    await nextTick()

    expect(search.activeTarget.value).toMatchObject({
      kind: 'template',
      template: { name: 'wan_video' }
    })
  })
})
