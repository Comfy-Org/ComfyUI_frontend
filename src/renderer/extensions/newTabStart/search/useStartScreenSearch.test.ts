import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'

import type { RecentRow } from './recentWorkflows'
import { useStartScreenSearch, useSteadyLoading } from './useStartScreenSearch'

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

function setup({
  recentRows = ref<RecentRow[]>([]),
  canAskAgent = true,
  active = ref(true)
} = {}) {
  const query = ref('')
  const search = effectScope().run(() =>
    useStartScreenSearch(query, {
      recentRows,
      canAskAgent: ref(canAskAgent),
      active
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
    const { query, search } = setup({
      recentRows: ref([recent('workflows/street-night.json')])
    })
    await vi.waitFor(() =>
      expect(store.loadWorkflowTemplates).toHaveBeenCalled()
    )
    await new Promise((resolve) => setTimeout(resolve))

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
    setup({ active })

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

  it('groups matching recent workflows and non-app templates with the agent last', async () => {
    const { query, search } = setup({
      recentRows: ref([recent('workflows/street-night.json')])
    })

    query.value = 'street'
    await nextTick()

    const { recent: recentRows, templates, targets } = search.results.value
    expect(recentRows.map((row) => row.path)).toEqual([
      'workflows/street-night.json'
    ])
    expect(templates.map((t) => t.name)).toEqual(['flux_street'])
    expect(targets.at(-1)).toEqual({ kind: 'agent' })
  })

  it('moves one highlight with the keyboard and pointer, wrapping round', async () => {
    const { query, search } = setup({
      recentRows: ref([recent('workflows/street-night.json')])
    })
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

  it('resets the highlight to the first row when results or query change', async () => {
    const recentRows = ref<RecentRow[]>([])
    const { query, search } = setup({ recentRows })
    query.value = 'street'
    await nextTick()
    search.move(1)

    recentRows.value = [recent('workflows/street-night.json')]
    await nextTick()
    expect(search.activeTarget.value?.kind).toBe('recent')

    search.move(1)
    query.value = 'wan'
    await nextTick()
    expect(search.activeTarget.value).toMatchObject({
      kind: 'template',
      template: { name: 'wan_video' }
    })
  })
})

describe('useSteadyLoading', () => {
  function setupSteady(loading: boolean) {
    vi.useFakeTimers()
    const isLoading = ref(loading)
    const scope = effectScope()
    const shown = scope.run(() =>
      useSteadyLoading(isLoading, { delayMs: 150, minVisibleMs: 200 })
    )!
    return { isLoading, shown, stop: () => scope.stop() }
  }

  it('skips quick loads, shows loads past the delay, and holds them for minVisibleMs', async () => {
    const quick = setupSteady(true)
    await vi.advanceTimersByTimeAsync(100)
    quick.isLoading.value = false
    await vi.advanceTimersByTimeAsync(500)
    expect(quick.shown.value).toBe(false)

    const slow = setupSteady(true)
    await vi.advanceTimersByTimeAsync(149)
    expect(slow.shown.value).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(slow.shown.value).toBe(true)

    await vi.advanceTimersByTimeAsync(10)
    slow.isLoading.value = false
    await nextTick()
    expect(slow.shown.value).toBe(true)

    await vi.advanceTimersByTimeAsync(189)
    expect(slow.shown.value).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(slow.shown.value).toBe(false)
  })

  it('leaves no timer behind when its scope ends mid-delay', async () => {
    const { shown, stop } = setupSteady(true)

    stop()
    await vi.advanceTimersByTimeAsync(500)

    expect(shown.value).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })
})
