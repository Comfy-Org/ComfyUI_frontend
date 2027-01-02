import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { useSettingStore } from '@/platform/settings/settingStore'
import { useWidgetFolderLockStore } from '@/stores/widgetFolderLockStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

import WidgetSelectDefault from './WidgetSelectDefault.vue'
import { registerTestWidget } from './widgetTestUtils'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  escapeParameter: true,
  messages: {
    en: {
      g: {
        noResultsFound: 'No results found',
        search: 'Search',
        back: 'Back',
        previous: 'Previous',
        next: 'Next',
      },
      widgets: {
        selectFolder: 'Folder: {name}',
        backFromFolder: 'Back: {name}',
        goToFolder: 'Go to folder: {name}',
        lockFolder: 'Lock folder: {name}',
        unlockFolder: 'Unlock folder: {name}',
        folderLocked: 'Locked to folder: {name}',
        browseToLockFolder: 'Open a folder to lock it',
        allFolders: 'All folders',
      },
    },
  },
})

const flushPromises = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('WidgetSelectDefault', () => {
  beforeEach(() => {
    vi.useRealTimers()
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(1000)
  })

  const createWidget = (
    values: unknown,
    options: Record<string, unknown> = {},
    name = 'test_combo',
  ): WidgetId =>
    registerTestWidget({
      name,
      type: 'combo',
      value: undefined,
      options: { values, ...options },
    })

  function renderComponent(
    widgetId: WidgetId,
    modelValue?: WidgetValue,
    slots?: Record<string, string>,
    filenameSummary = false,
  ) {
    const onUpdate = vi.fn()
    const user = userEvent.setup()
    const result = render(WidgetSelectDefault, {
      props: {
        widgetId,
        modelValue,
        filenameSummary,
        'onUpdate:modelValue': onUpdate,
      },
      slots,
      global: {
        plugins: [i18n],
      },
    })

    return { ...result, onUpdate, user }
  }

  async function openDropdown(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByTestId('widget-select-default-trigger'))
    await nextTick()
    await flushPromises()
  }

  const optionLabels = () =>
    screen.queryAllByRole('option').map((option) => option.textContent.trim())

  it('opens from the gap in a unified row without changing its value', async () => {
    const user = userEvent.setup()
    const { emitted } = render(WidgetSelectDefault, {
      props: {
        widgetId: createWidget(['euler', 'heun']),
        modelValue: 'euler',
      },
      global: {
        plugins: [i18n],
      },
    })

    await user.click(screen.getByTestId('widget-row-hit-area'))

    expect(screen.getByRole('combobox')).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    expect(await screen.findByRole('listbox')).toBeVisible()
    expect(emitted()['update:modelValue']).toBeUndefined()
  })

  it.for([
    {
      raw: 'studio/models/portrait.safetensors',
      summary: 'portrait.safetensors',
      filenameSummary: true,
    },
    {
      raw: 'C:\\models\\portrait.safetensors',
      summary: 'portrait.safetensors',
      filenameSummary: true,
    },
  ])('displays $raw as $summary', ({ raw, summary, filenameSummary }) => {
    renderComponent(createWidget([raw]), raw, undefined, filenameSummary)
    expect(screen.getByRole('combobox').textContent.trim()).toBe(summary)
    expect(screen.getByRole('combobox')).not.toHaveAttribute('title')
  })

  it.for([
    { filename: 'portrait.safetensors', summary: 'portrait' },
    { filename: 'portrait.SFT', summary: 'portrait' },
    { filename: 'portrait.SAFETENSORS', summary: 'portrait' },
    { filename: 'portrait.ckpt', summary: 'portrait.ckpt' },
    { filename: 'portrait.pt', summary: 'portrait.pt' },
    { filename: 'portrait.pth', summary: 'portrait.pth' },
    { filename: 'portrait.bin', summary: 'portrait.bin' },
    {
      filename: 'portrait.safetensors.ckpt',
      summary: 'portrait.safetensors.ckpt',
    },
    { filename: '.sft', summary: '.sft' },
  ])('optionally summarizes $filename as $summary', ({ filename, summary }) => {
    useSettingStore().settingValues['Comfy.VueNodes.HideSafeModelExtensions'] =
      true
    const raw = `studio/models/${filename}`
    renderComponent(createWidget([raw]), raw, undefined, true)

    expect(screen.getByRole('combobox').textContent.trim()).toBe(summary)
  })

  it.for([
    { filenameSummary: false, options: {}, expected: 'studio/model.sft' },
    {
      filenameSummary: true,
      options: { getOptionLabel: () => 'Custom.sft' },
      expected: 'Custom.sft',
    },
  ])(
    'preserves $expected with extension hiding enabled',
    ({ filenameSummary, options, expected }) => {
      useSettingStore().settingValues[
        'Comfy.VueNodes.HideSafeModelExtensions'
      ] = true
      const raw = 'studio/model.sft'
      renderComponent(
        createWidget([raw], options),
        raw,
        undefined,
        filenameSummary,
      )

      expect(screen.getByRole('combobox').textContent.trim()).toBe(expected)
    },
  )

  const studioLock = { directory: ['studio'] }
  const sdxlLock = { directory: ['studio', 'sdxl'] }
  const otherLock = { directory: ['other'] }

  it('keeps Windows separators in the path within a locked folder', () => {
    useSettingStore().settingValues['Comfy.VueNodes.ShowNestedValuePath'] =
      'Always'
    const raw = 'studio\\sdxl\\model.safetensors'
    const widgetId = createWidget([raw])
    useWidgetFolderLockStore().set(widgetId, studioLock)
    renderComponent(widgetId, raw, undefined, true)

    expect(
      screen.getByTestId('widget-select-default-trigger').textContent.trim(),
    ).toBe('sdxl\\model.safetensors')
  })

  it.for([
    { mode: 'Never', lock: undefined, summary: 'model' },
    { mode: 'Never', lock: studioLock, summary: 'model' },
    { mode: 'Always', lock: undefined, summary: 'studio/sdxl/model' },
    { mode: 'Always', lock: studioLock, summary: 'sdxl/model' },
    { mode: 'When Locked', lock: undefined, summary: 'model' },
    { mode: 'When Locked', lock: studioLock, summary: 'sdxl/model' },
    { mode: 'When Locked', lock: sdxlLock, summary: 'model' },
    { mode: 'When Locked', lock: otherLock, summary: 'studio/sdxl/model' },
  ] as const)(
    'summarizes with containing path mode $mode and lock $lock as $summary',
    ({ mode, lock, summary }) => {
      const settings = useSettingStore()
      settings.settingValues['Comfy.VueNodes.HideSafeModelExtensions'] = true
      settings.settingValues['Comfy.VueNodes.ShowNestedValuePath'] = mode
      const raw = 'studio/sdxl/model.safetensors'
      const widgetId = createWidget([raw])
      useWidgetFolderLockStore().set(widgetId, lock)
      renderComponent(widgetId, raw, undefined, true)

      expect(
        screen.getByTestId('widget-select-default-trigger').textContent.trim(),
      ).toBe(summary)
    },
  )

  it.for([
    {
      caseInsensitive: false,
      expected: ['Alpha.pt', 'Delta.pt', 'beta.pt', 'gamma.pt'],
    },
    {
      caseInsensitive: true,
      expected: ['Alpha.pt', 'beta.pt', 'Delta.pt', 'gamma.pt'],
    },
  ])(
    'lists server-sorted files as $expected with case-insensitive sorting $caseInsensitive',
    async ({ caseInsensitive, expected }) => {
      useSettingStore().settingValues[
        'Comfy.VueNodes.CaseInsensitiveModelSort'
      ] = caseInsensitive
      const { user } = renderComponent(
        createWidget(['Alpha.pt', 'Delta.pt', 'beta.pt', 'gamma.pt']),
        'beta.pt',
      )

      await openDropdown(user)

      expect(optionLabels()).toEqual(expected)
    },
  )

  it('updates summaries live without hiding option extensions or changing raw selections', async () => {
    const settings = useSettingStore()
    const first = 'studio/model.safetensors'
    const second = 'studio/model.sft'
    const { user, onUpdate, rerender } = renderComponent(
      createWidget([first, second]),
      first,
      undefined,
      true,
    )
    settings.settingValues['Comfy.VueNodes.HideSafeModelExtensions'] = true
    await nextTick()
    expect(screen.getByRole('combobox').textContent.trim()).toBe('model')

    await openDropdown(user)
    expect(
      screen.getByRole('option', { name: 'model.safetensors' }),
    ).toBeVisible()
    await user.click(screen.getByRole('option', { name: 'model.sft' }))
    expect(onUpdate).toHaveBeenCalledWith(second)
    await rerender({ modelValue: second })

    settings.settingValues['Comfy.VueNodes.HideSafeModelExtensions'] = false
    await nextTick()
    expect(screen.getByRole('combobox').textContent.trim()).toBe('model.sft')
  })

  it.for([
    { current: 42, action: 'Next', expected: -7 },
    { current: 42, action: 'Previous', expected: 11 },
    { current: 11, action: 'Next', expected: 42 },
    { current: -7, action: 'Previous', expected: 42 },
    { current: '', action: 'Next', expected: 11 },
    { current: '', action: 'Previous', expected: -7 },
    { current: 'missing', action: 'Next', expected: 11 },
    { current: 'missing', action: 'Previous', expected: -7 },
  ])(
    'steps $action from $current to raw value $expected',
    async ({ current, action, expected }) => {
      const { user, onUpdate } = renderComponent(
        createWidget([11, 42, -7]),
        current,
        undefined,
        false,
      )
      await user.click(
        screen.getByRole('button', { name: `test_combo: ${action}` }),
      )
      expect(onUpdate).toHaveBeenCalledWith(expected)
    },
  )

  it.for([
    { values: [11, 42, 89], current: 11, expected: [true, false] },
    { values: [11, 42, 89], current: 89, expected: [false, true] },
    { values: [11], current: 11, expected: [true, true] },
    { values: [], current: undefined, expected: [true, true] },
  ])(
    'disables unavailable directions for $values with current=$current',
    ({ values, current, expected }) => {
      renderComponent(createWidget(values), current)

      expect(
        [
          screen.getByRole('button', { name: 'test_combo: Previous' }),
          screen.getByRole('button', { name: 'test_combo: Next' }),
        ].map((button) => button.hasAttribute('disabled')),
      ).toEqual(expected)
    },
  )

  it.for([
    { initial: [11, 42], action: 'Next', expected: 89 },
    { initial: [42, 89], action: 'Previous', expected: 11 },
  ])(
    'discovers new dynamic options with $action without opening the popup',
    async ({ initial, action, expected }) => {
      let values = initial
      const { user, onUpdate } = renderComponent(
        createWidget(() => values),
        42,
        undefined,
        false,
      )
      const arrow = screen.getByRole('button', {
        name: `test_combo: ${action}`,
      })

      await user.click(arrow)
      expect(onUpdate).not.toHaveBeenCalled()

      values = [11, 42, 89]
      await user.click(arrow)

      expect(onUpdate).toHaveBeenCalledWith(expected)
      expect(screen.getByRole('combobox')).toHaveAttribute(
        'aria-expanded',
        'false',
      )
    },
  )

  it('keeps custom labels intact when filename summaries are requested', () => {
    renderComponent(
      createWidget(['studio/model.safetensors'], {
        getOptionLabel: () => 'Studio / approved',
      }),
      'studio/model.safetensors',
      undefined,
      true,
    )
    expect(screen.getByRole('combobox')).toHaveTextContent('Studio / approved')
  })

  it('distinguishes raw paths with the same normalized directory', async () => {
    const first = '/studio/models/portrait.safetensors'
    const second = 'studio/models/portrait.safetensors'
    const { user, onUpdate } = renderComponent(
      createWidget([first, second]),
      first,
      undefined,
      true,
    )
    await openDropdown(user)
    expect(screen.getByRole('option', { name: first })).toBeVisible()
    await user.click(screen.getByRole('option', { name: second }))
    expect(onUpdate).toHaveBeenCalledWith(second)
  })

  it.for([
    { path: 'studio/models/portrait.safetensors' },
    { path: 'studio\\models\\portrait.safetensors' },
    { path: '/studio//models/portrait.safetensors' },
    { path: '\\\\studio\\models\\portrait.safetensors' },
  ])(
    'browses nested folders without changing $path until a file is selected',
    async ({ path }) => {
      const { user, onUpdate } = renderComponent(
        createWidget(['None', path, 'other/portrait.safetensors']),
        'None',
        undefined,
        true,
      )
      await openDropdown(user)
      expect(optionLabels()).toEqual(['studio', 'other', 'None'])
      await user.click(screen.getByRole('option', { name: 'Folder: studio' }))
      await user.click(screen.getByRole('option', { name: 'Folder: models' }))
      expect(
        screen.getByRole('button', { name: 'Back: studio / models' }),
      ).toBeVisible()
      expect(onUpdate).not.toHaveBeenCalled()
      expect(screen.getByRole('combobox', { name: 'Search' })).toHaveFocus()
      await user.click(
        screen.getByRole('button', { name: 'Back: studio / models' }),
      )
      expect(
        screen.getByRole('option', { name: 'Folder: models' }),
      ).toBeVisible()
      await user.click(screen.getByRole('option', { name: 'Folder: models' }))
      await user.click(
        screen.getByRole('option', { name: 'portrait.safetensors' }),
      )
      expect(onUpdate).toHaveBeenCalledWith(path)
      expect(
        screen.queryByTestId('widget-select-default-overlay'),
      ).not.toBeInTheDocument()
    },
  )

  it.for([
    'studio/models/portrait.safetensors',
    'studio\\models\\portrait.safetensors',
    '/studio//models/portrait.safetensors',
    '\\\\studio\\models\\portrait.safetensors',
  ])('opens the directory containing the selected %s', async (path) => {
    const { user, onUpdate } = renderComponent(
      createWidget(['None', path, 'archive/portrait.safetensors']),
      path,
      undefined,
      true,
    )
    await openDropdown(user)
    expect(optionLabels()).toEqual(['portrait.safetensors'])
    expect(
      screen.getByRole('button', { name: 'Back: studio / models' }),
    ).toBeVisible()
    expect(
      screen.getByRole('option', {
        name: 'portrait.safetensors',
        selected: true,
      }),
    ).toBeVisible()
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('keeps empty-search status and focus outside the option list', async () => {
    const { user } = renderComponent(
      createWidget([
        'None',
        'studio/portrait.safetensors',
        'archive/portrait.safetensors',
      ]),
      'None',
      undefined,
      true,
    )
    await openDropdown(user)
    const search = screen.getByRole('combobox', { name: 'Search' })
    const listbox = screen.getByRole('listbox', { name: 'test_combo' })
    expect(listbox).not.toContainElement(search)
    expect(search).toHaveAttribute('aria-controls', listbox.id)
    await user.click(screen.getByRole('option', { name: 'Folder: studio' }))
    await user.type(search, 'missing')
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
    expect(listbox).not.toContainElement(screen.getByRole('status'))
    expect(search).not.toHaveAttribute('aria-activedescendant')
    expect(search).toHaveFocus()
  })

  it('searches every directory and preserves duplicate filename identities', async () => {
    const { user, onUpdate } = renderComponent(
      createWidget([
        'None',
        'studio/portrait.safetensors',
        'archive/portrait.safetensors',
      ]),
      'None',
      undefined,
      true,
    )
    await openDropdown(user)
    await user.click(screen.getByRole('option', { name: 'Folder: studio' }))
    await user.type(
      screen.getByRole('combobox', { name: 'Search' }),
      'PORTRAIT',
    )
    expect(optionLabels()).toEqual([
      'studio/portrait.safetensors',
      'archive/portrait.safetensors',
    ])
    await user.click(
      screen.getByRole('option', { name: 'archive/portrait.safetensors' }),
    )
    expect(onUpdate).toHaveBeenCalledWith('archive/portrait.safetensors')
  })

  it.for([
    {
      query: 'studio port',
      labels: ['studio/models/portrait_03.safetensors'],
    },
    {
      query: 'port STUDIO',
      labels: ['studio/models/portrait_03.safetensors'],
    },
    {
      query: '  trait  ',
      labels: [
        'studio/models/portrait_03.safetensors',
        'archive/portrait.safetensors',
      ],
    },
    { query: 'studio archive', labels: [] },
    {
      query: 'portrait03',
      labels: ['studio/models/portrait_03.safetensors'],
    },
  ])(
    'matches every whitespace-separated term of "$query" anywhere in the path',
    async ({ query, labels }) => {
      const { user } = renderComponent(
        createWidget([
          'studio/models/portrait_03.safetensors',
          'studio/landscape.safetensors',
          'archive/portrait.safetensors',
        ]),
        '',
        undefined,
        true,
      )
      await openDropdown(user)
      await user.type(screen.getByRole('combobox', { name: 'Search' }), query)
      expect(optionLabels()).toEqual(labels)
    },
  )

  it('matches terms split between a custom label and its raw value', async () => {
    const { user } = renderComponent(
      createWidget(
        [
          'studio/portrait.safetensors',
          'archive/portrait.safetensors',
          'archive/a.safetensors',
          'archive/b.safetensors',
          'archive/c.safetensors',
        ],
        {
          getOptionLabel: (value: string) =>
            value.startsWith('studio') ? 'Approved' : `Draft ${value}`,
        },
      ),
      '',
    )
    await openDropdown(user)
    await user.type(
      screen.getByRole('combobox', { name: 'Search' }),
      'approved portrait',
    )
    expect(optionLabels()).toEqual(['Approved'])
  })

  it('navigates into and out of folders with the keyboard before selecting a file', async () => {
    const { user, onUpdate } = renderComponent(
      createWidget(['studio/models/portrait.safetensors']),
      '',
      undefined,
      true,
    )
    await openDropdown(user)
    await user.keyboard('{Home}{Enter}')
    await expectHighlightedOption('Folder: models')
    await user.keyboard('{Enter}')
    await expectHighlightedOption('portrait.safetensors')
    await user.tab()
    expect(
      screen.getByRole('button', { name: 'Back: studio / models' }),
    ).toHaveFocus()
    await user.keyboard('{Enter}')
    await expectHighlightedOption('Folder: models')
    expect(screen.getByRole('combobox', { name: 'Search' })).toHaveFocus()
    expect(onUpdate).not.toHaveBeenCalled()
    await user.keyboard('{Enter}')
    await expectHighlightedOption('portrait.safetensors')
    await user.keyboard('{Enter}')
    expect(onUpdate).toHaveBeenCalledWith('studio/models/portrait.safetensors')
  })

  const studioFolders = [
    'archive/old.png',
    'studio/drafts/sketch.png',
    'studio/models/portrait.safetensors',
    'studio/cover.png',
  ]

  it('opens the highlighted folder with ArrowRight and returns to it with ArrowLeft', async () => {
    const { user, onUpdate } = renderComponent(createWidget(studioFolders), '')
    await openDropdown(user)
    await user.keyboard('{End}{ArrowRight}')
    await expectHighlightedOption('Folder: drafts')
    await user.keyboard('{ArrowDown}')
    await expectHighlightedOption('Folder: models')
    await user.keyboard('{ArrowRight}')
    await expectHighlightedOption('portrait.safetensors')

    await user.keyboard('{ArrowLeft}')
    await expectHighlightedOption('Folder: models')
    await user.keyboard('{ArrowLeft}')
    await expectHighlightedOption('Folder: studio')
    expect(screen.getByRole('combobox', { name: 'Search' })).toHaveFocus()
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('keeps ArrowRight on a file row from opening or selecting anything', async () => {
    const { user, onUpdate } = renderComponent(
      createWidget(studioFolders),
      'studio/cover.png',
    )
    await openDropdown(user)
    await user.keyboard('{End}')
    await expectHighlightedOption('cover.png')
    await user.keyboard('{ArrowRight}')
    expect(optionLabels()).toEqual(['drafts', 'models', 'cover.png'])
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it.for([
    { scenario: 'while searching', query: 'cov', modifiers: {} },
    { scenario: 'with Shift', query: ' ', modifiers: { shiftKey: true } },
    { scenario: 'with Alt', query: '{Home}', modifiers: { altKey: true } },
    { scenario: 'with Ctrl', query: '{Home}', modifiers: { ctrlKey: true } },
  ])(
    'leaves arrow keys to the search input $scenario',
    async ({ query, modifiers }) => {
      const { user } = renderComponent(
        createWidget(studioFolders),
        'studio/cover.png',
      )
      await openDropdown(user)
      const search = screen.getByRole('combobox', { name: 'Search' })
      await user.type(search, query)
      const labels = optionLabels()
      const left = new KeyboardEvent('keydown', {
        key: 'ArrowLeft',
        bubbles: true,
        cancelable: true,
        ...modifiers,
      })
      const right = new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        bubbles: true,
        cancelable: true,
        ...modifiers,
      })
      search.dispatchEvent(left)
      search.dispatchEvent(right)
      await nextTick()
      expect([left.defaultPrevented, right.defaultPrevented]).toEqual([
        false,
        false,
      ])
      expect(optionLabels()).toEqual(labels)
    },
  )

  it('opens the folder highlighted now after the options change while open', async () => {
    const widgetId = createWidget(['alpha/x.png', 'beta/y.png'])
    const { user } = renderComponent(widgetId, '')
    await openDropdown(user)
    await user.keyboard('{Home}')
    await expectHighlightedOption('Folder: alpha')
    useWidgetValueStore().setOptions(widgetId, {
      values: ['gamma/z.png', 'beta/y.png'],
    })
    await expectHighlightedOption('Folder: gamma')
    await user.keyboard('{ArrowRight}')
    await expectHighlightedOption('z.png')
  })

  it.for([
    {
      control: 'Back button',
      name: 'Back: studio / models',
    },
    {
      control: 'breadcrumb',
      name: 'Go to folder: studio',
    },
  ])('highlights the folder just left after the $control', async ({ name }) => {
    const { user } = renderComponent(
      createWidget(studioFolders),
      'studio/models/portrait.safetensors',
    )
    await openDropdown(user)
    await user.click(screen.getByRole('button', { name }))
    await expectHighlightedOption('Folder: models')
    expect(optionLabels()).toEqual(['drafts', 'models', 'cover.png'])
  })

  it.for([
    {
      values: ['schedule/custom', 'N/A'],
      options: {},
      labels: ['schedule/custom', 'N/A'],
    },
    {
      values: ['studio/portrait.safetensors'],
      options: { getOptionLabel: () => 'Studio / approved' },
      labels: ['Studio / approved'],
    },
  ])(
    'retains flat labels $labels for non-file values and custom labelers',
    async ({ values, options, labels }) => {
      const { user } = renderComponent(
        createWidget(values, options),
        values[0],
        undefined,
        false,
      )
      await openDropdown(user)
      expect(optionLabels()).toEqual(labels)
    },
  )

  it('returns to a parent folder from its breadcrumb segment', async () => {
    const { user } = renderComponent(
      createWidget([
        'MOSS/image/nested/portrait.safetensors',
        'MOSS/video/clip.safetensors',
      ]),
      '',
      undefined,
      true,
    )
    await openDropdown(user)
    await user.click(screen.getByRole('option', { name: 'Folder: MOSS' }))
    await user.click(screen.getByRole('option', { name: 'Folder: image' }))
    await user.click(screen.getByRole('option', { name: 'Folder: nested' }))
    expect(
      screen.queryByRole('button', {
        name: 'Go to folder: MOSS / image / nested',
      }),
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Go to folder: MOSS' }))

    expect(screen.getByTitle('MOSS')).toBeVisible()
    expect(optionLabels()).toEqual(['image', 'video'])
  })

  it.for([
    {
      scenario: 'inside a locked folder',
      search: '{Shift}',
      buttons: [
        'Go to folder: MOSS / image',
        'Go to folder: MOSS / image / nested',
      ],
    },
    { scenario: 'while searching', search: 'portrait', buttons: [] },
  ])(
    'offers breadcrumb buttons $buttons $scenario',
    async ({ search, buttons }) => {
      const { user } = renderComponent(
        createWidget(['MOSS/image/nested/deep/portrait.safetensors']),
        '',
        undefined,
        true,
      )
      await openDropdown(user)
      await user.click(screen.getByRole('option', { name: 'Folder: MOSS' }))
      await user.click(screen.getByRole('option', { name: 'Folder: image' }))
      await user.click(
        screen.getByRole('button', { name: 'Lock folder: MOSS / image' }),
      )
      await user.click(screen.getByRole('option', { name: 'Folder: nested' }))
      await user.click(screen.getByRole('option', { name: 'Folder: deep' }))
      await user.type(screen.getByRole('combobox', { name: 'Search' }), search)

      expect(
        screen
          .queryAllByRole('button', { name: /^Go to folder/ })
          .map((button) => button.getAttribute('aria-label')),
      ).toEqual(buttons)
    },
  )

  it.for([
    { separator: '/', expected: 'MOSS/image/nested/portrait.safetensors' },
    { separator: '\\', expected: 'MOSS\\image\\nested\\portrait.safetensors' },
  ])(
    'locks browsing and search with $separator paths',
    async ({ separator, expected }) => {
      const values = [
        'MOSS/image/portrait.safetensors',
        'MOSS/image/nested/portrait.safetensors',
        'MOSS/image-other/portrait.safetensors',
        'Other/portrait.safetensors',
      ].map((value) => value.replaceAll('/', separator))
      const { user, onUpdate } = renderComponent(
        createWidget(values),
        '',
        undefined,
        true,
      )
      await openDropdown(user)
      await user.click(screen.getByRole('option', { name: 'Folder: MOSS' }))
      await user.click(screen.getByRole('option', { name: 'Folder: image' }))
      await user.click(
        screen.getByRole('button', { name: 'Lock folder: MOSS / image' }),
      )
      expect(
        screen.queryByRole('button', { name: 'Back: MOSS / image' }),
      ).not.toBeInTheDocument()
      await user.click(screen.getByRole('option', { name: 'Folder: nested' }))
      expect(screen.getByTitle('MOSS / image / nested')).toBeVisible()
      expect(
        screen.getByRole('button', { name: 'Unlock folder: MOSS / image' }),
      ).toHaveAttribute('aria-pressed', 'true')
      await user.click(
        screen.getByRole('button', { name: 'Back: MOSS / image / nested' }),
      )
      await user.type(
        screen.getByRole('combobox', { name: 'Search' }),
        'portrait',
      )
      expect(optionLabels()).toEqual(values.slice(0, 2))
      await user.click(screen.getByRole('option', { name: expected }))
      expect(onUpdate).toHaveBeenCalledWith(expected)
      await openDropdown(user)
      expect(
        screen.getByRole('button', { name: 'Unlock folder: MOSS / image' }),
      ).toHaveAttribute('aria-pressed', 'true')
      await user.type(screen.getByRole('combobox', { name: 'Search' }), 'Other')
      expect(optionLabels()).toEqual([])
      await user.click(
        screen.getByRole('button', { name: 'Unlock folder: MOSS / image' }),
      )
      expect(optionLabels()).toEqual(values.slice(2))
      expect(screen.getByRole('combobox', { name: 'Search' })).toHaveFocus()
    },
  )

  it.for([
    { current: 'MOSS/a.safetensors', action: 'Previous', expected: undefined },
    {
      current: 'MOSS/a.safetensors',
      action: 'Next',
      expected: 'MOSS/nested/b.safetensors',
    },
    {
      current: 'MOSS/nested/b.safetensors',
      action: 'Next',
      expected: undefined,
    },
    {
      current: 'MOSS/nested/b.safetensors',
      action: 'Previous',
      expected: 'MOSS/a.safetensors',
    },
    {
      current: 'Other/between.safetensors',
      action: 'Next',
      expected: 'MOSS/a.safetensors',
    },
    {
      current: 'missing.safetensors',
      action: 'Previous',
      expected: 'MOSS/nested/b.safetensors',
    },
  ])(
    'keeps $action from $current inside the locked folder',
    async ({ current, action, expected }) => {
      const { user, onUpdate, rerender } = renderComponent(
        createWidget([
          'Other/before.safetensors',
          'MOSS/a.safetensors',
          'Other/between.safetensors',
          'MOSS/nested/b.safetensors',
          'MOSS-extra/after.safetensors',
        ]),
        'MOSS/a.safetensors',
        undefined,
        true,
      )
      await openDropdown(user)
      await user.click(
        screen.getByRole('button', { name: 'Lock folder: MOSS' }),
      )
      await rerender({ modelValue: current })
      await user.type(screen.getByRole('combobox', { name: 'Search' }), 'Other')
      expect(optionLabels()).toEqual([])
      const stepper = screen.getByRole('button', {
        name: `test_combo: ${action}`,
      })
      expect(stepper.hasAttribute('disabled')).toBe(expected === undefined)
      await user.click(stepper)
      expect(onUpdate.mock.calls).toEqual(
        expected === undefined ? [] : [[expected]],
      )
    },
  )

  it('keeps a removed dynamic folder locked and recoverable without selecting outside it', async () => {
    let values = ['MOSS/a.safetensors', 'Other/b.safetensors']
    const { user, onUpdate } = renderComponent(
      createWidget(() => values),
      'MOSS/a.safetensors',
      undefined,
      true,
    )
    await openDropdown(user)
    await user.click(screen.getByRole('button', { name: 'Lock folder: MOSS' }))
    await user.keyboard('{Escape}')
    values = ['Other/b.safetensors']
    await user.click(screen.getByRole('button', { name: 'test_combo: Next' }))
    expect(onUpdate).not.toHaveBeenCalled()
    await openDropdown(user)
    expect(optionLabels()).toEqual([])
    await user.keyboard('{Escape}')
    values = ['Other/b.safetensors', 'MOSS/nested/recovered.safetensors']
    await user.click(screen.getByRole('button', { name: 'test_combo: Next' }))
    expect(onUpdate).toHaveBeenCalledWith('MOSS/nested/recovered.safetensors')
    await openDropdown(user)
    await user.click(
      screen.getByRole('button', { name: 'Unlock folder: MOSS' }),
    )
    await user.type(screen.getByRole('combobox', { name: 'Search' }), 'Other')
    expect(optionLabels()).toEqual(['Other/b.safetensors'])
  })

  it('retains search focus and filtering until closing after unlocking a removed folder', async () => {
    let values = ['MOSS/a.safetensors', 'Other/b.safetensors']
    const { user, onUpdate } = renderComponent(
      createWidget(() => values),
      'MOSS/a.safetensors',
    )
    await openDropdown(user)
    await user.click(screen.getByRole('button', { name: 'Lock folder: MOSS' }))
    await user.keyboard('{Escape}')
    values = ['None']
    await openDropdown(user)
    await user.keyboard('{Tab}{Enter}')

    const search = screen.getByRole('combobox', { name: 'Search' })
    expect(search).toHaveFocus()
    expect(optionLabels()).toEqual(['None'])
    await user.type(search, 'missing')
    expect(optionLabels()).toEqual([])
    await user.clear(search)
    expect(optionLabels()).toEqual(['None'])
    expect(onUpdate).not.toHaveBeenCalled()

    await user.keyboard('{Escape}')
    expect(screen.getByTestId('widget-select-default-trigger')).toHaveFocus()
    await openDropdown(user)
    expect(screen.queryByRole('combobox', { name: 'Search' })).toBeNull()
    expect(optionLabels()).toEqual(['None'])
  })

  async function expectHighlightedOption(name: string) {
    await waitFor(() => {
      expect(screen.getByRole('option', { name })).toHaveAttribute(
        'data-highlighted',
      )
    })
  }

  describe('option sources', () => {
    it('resolves options from a plain array', async () => {
      const { user } = renderComponent(createWidget(['a', 'b', 'c']))

      await openDropdown(user)

      expect(optionLabels()).toEqual(['a', 'b', 'c'])
    })

    it('reactively updates when widget prop changes', async () => {
      const { rerender, user } = renderComponent(createWidget(['x', 'y']))

      await rerender({
        widgetId: createWidget(['x', 'y', 'z'], {}, 'replacement_combo'),
      })
      await openDropdown(user)

      expect(optionLabels()).toEqual(['x', 'y', 'z'])
    })

    it('returns empty options when values is undefined', async () => {
      const { user } = renderComponent(createWidget(undefined))

      await openDropdown(user)

      expect(optionLabels()).toEqual([])
      expect(screen.getByRole('status')).toHaveTextContent('No results found')
    })

    it('resolves options from a function', async () => {
      const { user } = renderComponent(createWidget(() => ['a', 'b', 'c']))

      await openDropdown(user)

      expect(optionLabels()).toEqual(['a', 'b', 'c'])
    })

    it('falls back to empty options when function values throw', async () => {
      const error = new Error('failed to load values')
      const values = vi.fn(() => {
        throw error
      })

      try {
        const { user } = renderComponent(createWidget(values))

        await openDropdown(user)

        expect(optionLabels()).toEqual([])
        expect(screen.getByRole('status')).toHaveTextContent('No results found')
        expect(console.error).toHaveBeenCalledWith(
          '[WidgetSelectDefault] Failed to resolve options',
          error,
        )
      } finally {
        vi.mocked(console.error).mockRestore()
      }
    })

    it('re-evaluates function values when opened', async () => {
      let items = ['x', 'y']
      const { user } = renderComponent(createWidget(() => items))

      items = ['x', 'y', 'z']
      await openDropdown(user)

      expect(optionLabels()).toEqual(['x', 'y', 'z'])
    })

    it('does not re-evaluate function values on each search keystroke', async () => {
      let items = ['alpha', 'bravo', 'charlie', 'delta', 'echo']
      const values = vi.fn(() => items)
      const { user } = renderComponent(createWidget(values))

      await openDropdown(user)
      values.mockClear()
      items = ['alpha', 'bravo', 'charlie', 'delta', 'zeta']
      await user.type(screen.getByRole('combobox', { name: 'Search' }), 'z')

      expect(values).not.toHaveBeenCalled()
      expect(optionLabels()).toEqual([])
    })

    it('does not remap array option labels on each search keystroke', async () => {
      const getOptionLabel = vi.fn((value?: string | null) => value ?? '')
      const { user } = renderComponent(
        createWidget(['alpha', 'bravo', 'charlie', 'delta', 'echo'], {
          getOptionLabel,
        }),
      )

      await openDropdown(user)
      getOptionLabel.mockClear()
      await user.type(screen.getByRole('combobox', { name: 'Search' }), 'alp')

      expect(getOptionLabel).not.toHaveBeenCalled()
    })
  })

  describe('selection behavior', () => {
    it('emits model updates when an option is selected', async () => {
      const { onUpdate, user } = renderComponent(
        createWidget(['a', 'b', 'c']),
        'a',
      )

      await openDropdown(user)
      await user.click(screen.getByRole('option', { name: 'b' }))

      expect(onUpdate).toHaveBeenCalledWith('b')
    })

    it('emits model updates when the current value is undefined', async () => {
      const { onUpdate, user } = renderComponent(createWidget(['a', 'b', 'c']))

      await openDropdown(user)
      await user.click(screen.getByRole('option', { name: 'b' }))

      expect(onUpdate).toHaveBeenCalledWith('b')
    })

    it('keeps numeric values numeric when an option is selected', async () => {
      const { onUpdate, user } = renderComponent(createWidget([5, 10]), 5)

      await openDropdown(user)
      await user.click(screen.getByRole('option', { name: '10' }))

      expect(onUpdate).toHaveBeenCalledWith(10)
    })

    it('keeps boolean values boolean when an option is selected', async () => {
      const { onUpdate, user } = renderComponent(
        createWidget([true, false]),
        false,
      )

      await openDropdown(user)
      await user.click(screen.getByRole('option', { name: 'true' }))

      expect(onUpdate).toHaveBeenCalledWith(true)
    })

    it('allows selecting an explicit empty string option', async () => {
      const { onUpdate, user } = renderComponent(
        createWidget(['filled', ''], {
          getOptionLabel: (value?: string | null) =>
            value === '' ? 'Empty option' : value,
        }),
        'filled',
      )

      await openDropdown(user)
      await user.click(screen.getByRole('option', { name: 'Empty option' }))

      expect(onUpdate).toHaveBeenCalledWith('')
    })

    it('selects the top filtered result when Enter is pressed after typing', async () => {
      const { onUpdate, user } = renderComponent(
        createWidget(['alpha', 'bravo', 'charlie', 'delta', 'echo']),
        '',
      )

      await openDropdown(user)
      await user.type(screen.getByRole('combobox', { name: 'Search' }), 'alp')
      await expectHighlightedOption('alpha')
      await user.keyboard('{Enter}')

      expect(onUpdate).toHaveBeenCalledWith('alpha')
    })

    it('allows Arrow navigation followed by Enter to select a filtered result', async () => {
      const { onUpdate, user } = renderComponent(
        createWidget(['alpha', 'alpine', 'bravo', 'charlie', 'delta']),
        '',
      )

      await openDropdown(user)
      await user.type(screen.getByRole('combobox', { name: 'Search' }), 'al')
      await expectHighlightedOption('alpha')
      await user.keyboard('{ArrowDown}{Enter}')

      expect(onUpdate).toHaveBeenCalledWith('alpine')
    })

    it('wraps arrow navigation between the first and last options', async () => {
      const { user } = renderComponent(
        createWidget(['alpha', 'bravo', 'charlie', 'delta', 'echo']),
        'alpha',
      )

      await openDropdown(user)
      await expectHighlightedOption('alpha')
      await user.keyboard('{ArrowUp}')
      await expectHighlightedOption('echo')
      await user.keyboard('{ArrowDown}')
      await expectHighlightedOption('alpha')
    })

    it('does not emit a blank value when Escape closes the dropdown', async () => {
      const { onUpdate, user } = renderComponent(
        createWidget(['alpha', 'bravo', 'charlie', 'delta', 'echo']),
        'alpha',
      )

      await openDropdown(user)
      await user.keyboard('{Escape}')

      expect(onUpdate).not.toHaveBeenCalledWith('')
    })

    it('does not select an empty string option when Escape closes the dropdown', async () => {
      const { onUpdate, user } = renderComponent(
        createWidget(['alpha', ''], {
          getOptionLabel: (value?: string | null) =>
            value === '' ? 'Empty option' : value,
        }),
        'alpha',
      )

      await openDropdown(user)
      await user.keyboard('{Escape}')

      expect(onUpdate).not.toHaveBeenCalledWith('')
    })
  })

  describe('focus restore behavior', () => {
    it('returns focus to the combo after keyboard selection from a short list', async () => {
      const { user, onUpdate } = renderComponent(
        createWidget(['on', 'off']),
        'on',
      )
      const trigger = screen.getByRole('combobox', { name: 'test_combo' })
      await user.tab()
      expect(trigger).toHaveFocus()
      await user.keyboard('{Enter}')
      await waitFor(() =>
        expect(screen.getByRole('option', { name: 'on' })).toHaveFocus(),
      )
      await user.keyboard('{ArrowDown}{Enter}')

      expect(onUpdate).toHaveBeenCalledWith('off')
      expect(trigger).toHaveFocus()
    })

    it('keeps the search focused when viewport pointerdown causes focus outside', async () => {
      const { user } = renderComponent(
        createWidget(['alpha', 'bravo', 'charlie', 'delta', 'echo']),
      )
      const outsideButton = document.createElement('button')
      document.body.append(outsideButton)

      try {
        await openDropdown(user)
        const searchInput = screen.getByRole('combobox', { name: 'Search' })
        const viewport = screen.getByTestId('widget-select-default-viewport')

        // user-event does not model the raw viewport pointerdown that triggers
        // this Reka focus-outside interaction.
        // oxlint-disable-next-line testing-library/prefer-user-event
        await fireEvent.pointerDown(viewport)
        outsideButton.focus()
        await fireEvent.focusIn(outsideButton)

        await waitFor(() => {
          expect(searchInput).toHaveFocus()
        })
        expect(viewport).toBeVisible()
      } finally {
        outsideButton.remove()
      }
    })
  })

  describe('rendered state', () => {
    it('shows the filter input only when there are more than four options', async () => {
      const { user, rerender } = renderComponent(createWidget(['a', 'b', 'c']))

      await openDropdown(user)
      expect(
        screen.queryByRole('combobox', { name: 'Search' }),
      ).not.toBeInTheDocument()

      await user.keyboard('{Escape}')
      await rerender({
        widgetId: createWidget(
          ['a', 'b', 'c', 'd', 'e'],
          {},
          'replacement_combo',
        ),
      })
      await openDropdown(user)

      expect(screen.getByRole('combobox', { name: 'Search' })).toBeVisible()
    })

    it('marks the dropdown overlay as wheel-capturing for canvas interactions', async () => {
      const { user } = renderComponent(
        createWidget(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']),
      )

      await openDropdown(user)

      expect(
        screen.getByTestId('widget-select-default-overlay'),
      ).toHaveAttribute('data-capture-wheel', 'true')
    })

    it('treats a null value like no selection instead of an invalid value', () => {
      renderComponent(createWidget(['a', 'b']), null)

      const trigger = screen.getByTestId('widget-select-default-trigger')
      expect(trigger).not.toHaveAttribute('aria-invalid')
      expect(trigger.textContent.trim()).toBe('')
    })

    it('selects the first option when the value is undefined', () => {
      renderComponent(createWidget(['a', 'b']))

      expect(
        screen.getByTestId('widget-select-default-trigger'),
      ).toHaveTextContent('a')
    })

    it('marks only a matching value as selected in the dropdown', async () => {
      const first = renderComponent(createWidget(['a', 'b']), null)

      await openDropdown(first.user)

      const options = screen.getAllByRole('option')
      expect(options).toHaveLength(2)
      expect(options.map((option) => option.textContent.trim())).toEqual(
        expect.arrayContaining(['a', 'b']),
      )
      for (const option of options) {
        expect(option).not.toHaveAttribute('aria-selected', 'true')
      }
      first.unmount()

      const second = renderComponent(createWidget(['a', 'b']), 'a')

      await openDropdown(second.user)

      expect(screen.getByRole('option', { name: 'a' })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      expect(screen.getByRole('option', { name: 'b' })).not.toHaveAttribute(
        'aria-selected',
        'true',
      )
    })

    it('shows invalid current values as the trigger label', () => {
      renderComponent(createWidget(['a', 'b']), 'missing')

      expect(
        screen.getByTestId('widget-select-default-trigger'),
      ).toHaveTextContent('missing')
      expect(
        screen.getByTestId('widget-select-default-trigger'),
      ).toHaveAttribute('aria-invalid', 'true')
    })

    it('does not mark a valid numeric option as invalid', () => {
      renderComponent(createWidget([5, 10]), 5)

      const trigger = screen.getByTestId('widget-select-default-trigger')
      expect(trigger).not.toHaveAttribute('aria-invalid')
      expect(trigger).toHaveTextContent('5')
    })

    it('does not mark a placeholder combo widget invalid before its real options load', () => {
      // A combo widget whose options have not loaded yet has
      // `options: {}` (no `values` key at all). A value that will be a
      // legitimate option once they arrive should not flash the invalid
      // ring in the meantime.
      renderComponent(createWidget(undefined), 'sdxl.safetensors')

      const trigger = screen.getByTestId('widget-select-default-trigger')
      expect(trigger).not.toHaveAttribute('aria-invalid')
    })

    it('disables the trigger and both steppers when widget options are disabled', async () => {
      const { user, onUpdate } = renderComponent(
        createWidget(['a', 'b', 'c'], { disabled: true }),
        'b',
      )

      expect(screen.getByTestId('widget-select-default-trigger')).toBeDisabled()
      const previous = screen.getByRole('button', {
        name: 'test_combo: Previous',
      })
      const next = screen.getByRole('button', { name: 'test_combo: Next' })
      expect(previous).toBeDisabled()
      expect(next).toBeDisabled()
      await user.click(previous)
      await user.click(next)
      expect(onUpdate).not.toHaveBeenCalled()
    })

    it('uses getOptionLabel for trigger and option labels', async () => {
      const { user } = renderComponent(
        createWidget(['hash-a'], {
          getOptionLabel: (value?: string | null) => `File: ${value}`,
        }),
        'hash-a',
      )

      expect(
        screen.getByTestId('widget-select-default-trigger'),
      ).toHaveTextContent('File: hash-a')

      await openDropdown(user)
      expect(screen.getByRole('option', { name: 'File: hash-a' })).toBeVisible()
    })

    it('preserves the default slot for WidgetWithControl controls', () => {
      renderComponent(createWidget(['a']), 'a', {
        default: '<button data-testid="control-slot">control</button>',
      })

      expect(screen.getByTestId('control-slot')).toBeInTheDocument()
    })
  })
})
