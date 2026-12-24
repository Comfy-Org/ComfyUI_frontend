import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { TabsTrigger } from 'reka-ui'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import type { PropType } from 'vue'
import { defineComponent, h, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { ChangeTracker } from '@/scripts/changeTracker'

import WorkflowTabs from './WorkflowTabs.vue'

vi.mock(import('firebase/auth'))
vi.mock(import('@comfyorg/telemetry'))

const distribution = vi.hoisted(() => ({
  isCloud: false,
  isDesktop: false,
  isNightly: false,
}))

const overflowObservers = vi.hoisted<
  Array<{
    isOverflowing: { value: boolean }
    checkOverflow: Mock<() => void>
  }>
>(() => [])

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
  get isDesktop() {
    return distribution.isDesktop
  },
  get isNightly() {
    return distribution.isNightly
  },
}))

vi.mock(import('@/composables/useWorkflowStatusDismissal'), () => ({
  useWorkflowStatusDismissal: vi.fn(),
}))

vi.mock(import('@/composables/element/useOverflowObserver'), async () => {
  const { readonly, ref } = await import('vue')
  return {
    useOverflowObserver: () => {
      const isOverflowing = ref(false)
      const checkOverflow: Mock<() => void> = vi.fn()
      overflowObservers.push({ isOverflowing, checkOverflow })
      return {
        isOverflowing: readonly(isOverflowing),
        disposed: readonly(ref(false)),
        checkOverflow,
        dispose: vi.fn(),
      }
    },
  }
})

vi.mock(import('@/platform/workflow/management/services/workflowService'))

vi.mock(import('@/components/TopbarActions.vue'), () => ({
  default: defineComponent({
    name: 'TopbarActionsStub',
    render: () => h('div', { 'data-testid': 'topbar-actions' }),
  }),
}))

vi.mock(import('./WorkflowOverflowMenu.vue'), () => ({
  default: defineComponent({
    name: 'WorkflowOverflowMenuStub',
    render: () => h('div', { 'data-testid': 'workflow-overflow-menu' }),
  }),
}))

vi.mock(import('./WorkflowTab.vue'), () => ({
  default: defineComponent({
    name: 'WorkflowTabStub',
    props: {
      workflowOption: {
        type: Object as PropType<{
          workflow: { path: string; filename?: string }
        }>,
        required: true,
      },
      triggerId: {
        type: String,
        default: undefined,
      },
    },
    emits: ['closeOthers'],
    render() {
      return [
        h(
          TabsTrigger,
          { value: this.workflowOption.workflow.path, asChild: true },
          () =>
            h(
              'button',
              { id: this.triggerId, type: 'button' },
              this.workflowOption.workflow.filename,
            ),
        ),
        h(
          'button',
          { type: 'button', onClick: () => this.$emit('closeOthers') },
          `Close tabs other than ${this.workflowOption.workflow.filename}`,
        ),
      ]
    },
  }),
}))

function renderComponent(errorHandler?: (error: unknown) => void) {
  const user = userEvent.setup()
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: enMessages },
  })

  const result = render(WorkflowTabs, {
    global: {
      config: { errorHandler },
      plugins: [i18n],
    },
  })

  return { user, ...result }
}

beforeEach(() => {
  useWorkflowStore().provideChangeTracker(ChangeTracker)
  delete window.__comfyDesktop2
  distribution.isCloud = false
  distribution.isDesktop = false
  distribution.isNightly = false
  useSettingStore().$patch({
    settingValues: { 'Comfy.UI.TabBarLayout': 'Default' },
  })
  overflowObservers.length = 0
})

describe('WorkflowTabs selection and overflow', () => {
  let firstWorkflow: LoadedComfyWorkflow
  let secondWorkflow: LoadedComfyWorkflow

  beforeEach(async () => {
    const workflowStore = useWorkflowStore()
    firstWorkflow = await workflowStore
      .createTemporary('First workflow.json')
      .load()
    secondWorkflow = await workflowStore
      .createTemporary('Second workflow.json')
      .load()
    workflowStore.attachWorkflow(firstWorkflow, 0)
    workflowStore.attachWorkflow(secondWorkflow, 1)
    workflowStore.activeWorkflow = firstWorkflow
  })

  it('opens the selected workflow again when its tab is activated', async () => {
    const { user } = renderComponent()

    await user.click(screen.getByText('First workflow'))

    expect(useWorkflowService().openWorkflow).toHaveBeenCalledOnce()
    expect(useWorkflowService().openWorkflow).toHaveBeenCalledWith(
      firstWorkflow,
      {
        initiator: 'user',
      },
    )
    expect(screen.getByRole('tab', { name: 'First workflow' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('opens another workflow once when its tab is activated', async () => {
    const { user } = renderComponent()

    await user.click(screen.getByText('Second workflow'))

    expect(useWorkflowService().openWorkflow).toHaveBeenCalledOnce()
    expect(useWorkflowService().openWorkflow).toHaveBeenCalledWith(
      secondWorkflow,
      {
        initiator: 'user',
      },
    )
  })

  it('opens another workflow when its tab is activated by keyboard', async () => {
    const { user } = renderComponent()
    const secondTab = screen.getByRole('tab', { name: 'Second workflow' })

    secondTab.focus()
    await user.keyboard('{Enter}')

    expect(useWorkflowService().openWorkflow).toHaveBeenCalledOnce()
    expect(useWorkflowService().openWorkflow).toHaveBeenCalledWith(
      secondWorkflow,
      {
        initiator: 'user',
      },
    )
  })

  it('opens the selected workflow when its tab is activated by keyboard', async () => {
    const { user } = renderComponent()
    const firstTab = screen.getByRole('tab', { name: 'First workflow' })

    firstTab.focus()
    await user.keyboard('{Enter}')

    expect(useWorkflowService().openWorkflow).toHaveBeenCalledOnce()
    expect(useWorkflowService().openWorkflow).toHaveBeenCalledWith(
      firstWorkflow,
      {
        initiator: 'user',
      },
    )
  })

  it('closes the other tabs as one user action', async () => {
    const thirdWorkflow = await useWorkflowStore()
      .createTemporary('Third workflow.json')
      .load()
    useWorkflowStore().attachWorkflow(thirdWorkflow, 2)
    const { user } = renderComponent()

    await user.click(
      screen.getByRole('button', {
        name: 'Close tabs other than Second workflow',
      }),
    )

    expect(useWorkflowService().closeWorkflows).toHaveBeenCalledExactlyOnceWith(
      [thirdWorkflow, firstWorkflow],
      { warnIfUnsaved: true, initiator: 'user' },
    )
    expect(useWorkflowService().closeWorkflow).not.toHaveBeenCalled()
  })

  it('keeps the real workflow selected when another workflow fails to load', async () => {
    const error = new Error('load failed')
    const errorHandler = vi.fn()
    vi.mocked(useWorkflowService().openWorkflow).mockRejectedValueOnce(error)
    const { user } = renderComponent(errorHandler)

    await user.click(screen.getByText('Second workflow'))

    await vi.waitFor(() => expect(errorHandler).toHaveBeenCalled())
    expect(errorHandler.mock.calls[0][0]).toBe(error)
    expect(screen.getByRole('tab', { name: 'First workflow' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(
      screen.getByRole('tab', { name: 'Second workflow' }),
    ).toHaveAttribute('aria-selected', 'false')
  })

  it('keeps the real workflow selected when another workflow is not opened', async () => {
    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(false)
    const { user } = renderComponent()
    const secondTab = screen.getByRole('tab', { name: 'Second workflow' })

    await user.click(secondTab)

    expect(screen.getByRole('tab', { name: 'First workflow' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(
      screen.getByRole('tab', { name: 'Second workflow' }),
    ).toHaveAttribute('aria-selected', 'false')
    expect(secondTab).toHaveFocus()
  })

  it('stays controlled by the store when mounted before any workflow is active', async () => {
    const workflowStore = useWorkflowStore()
    workflowStore.activeWorkflow = null
    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(false)
    const { user } = renderComponent()

    workflowStore.activeWorkflow = firstWorkflow
    await nextTick()
    await user.click(screen.getByRole('tab', { name: 'Second workflow' }))

    expect(screen.getByRole('tab', { name: 'First workflow' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(
      screen.getByRole('tab', { name: 'Second workflow' }),
    ).toHaveAttribute('aria-selected', 'false')
  })

  it('renders the topbar actions beside the tabs', () => {
    renderComponent()
    expect(screen.getByTestId('topbar-actions')).toBeInTheDocument()
  })

  it('renders the overflow menu only while the strip overflows', async () => {
    renderComponent()
    await waitFor(() => expect(overflowObservers).toHaveLength(1))
    expect(
      screen.queryByTestId('workflow-overflow-menu'),
    ).not.toBeInTheDocument()
    const tabList = screen.getByTestId('workflow-tabs-list')
    expect(tabList).not.toHaveClass('after:w-px')

    overflowObservers[0].isOverflowing.value = true
    await nextTick()

    expect(screen.getByTestId('workflow-overflow-menu')).toBeInTheDocument()
    expect(tabList).toHaveClass('after:w-px', 'after:h-px')
  })

  it('keeps close buttons outside tablist ownership via aria-owns', async () => {
    renderComponent()
    await nextTick()

    const tabListContainer = screen.getByTestId('workflow-tabs-list')
    expect(tabListContainer).toHaveClass('workflow-tabs')
    expect(tabListContainer).not.toHaveAttribute('role')
    expect(tabListContainer).not.toHaveAttribute('aria-orientation')

    const tabs = screen.getAllByRole('tab')
    const tablist = screen.getByRole('tablist', {
      name: enMessages.g.openWorkflows,
    })
    expect(screen.getAllByRole('tablist')).toEqual([tablist])
    const tabStrip = screen.getByTestId('workflow-tab-strip')
    const newWorkflowButton = screen.getByRole('button', {
      name: enMessages.sideToolbar.newBlankWorkflow,
    })
    expect(
      tabStrip.compareDocumentPosition(tablist) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
    expect(
      tablist.compareDocumentPosition(newWorkflowButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
    const ownedIds = (tablist.getAttribute('aria-owns') ?? '')
      .split(/\s+/)
      .filter(Boolean)
    expect(ownedIds).toEqual(tabs.map((tab) => tab.id))
    expect(new Set(ownedIds).size).toBe(tabs.length)
    for (const [index, id] of ownedIds.entries()) {
      expect(id).toMatch(/^workflow-tab-trigger-\S+$/)
      expect(tabs[index]).toHaveAttribute('id', id)
      expect(tabs[index]).toHaveAttribute('role', 'tab')
    }
  })

  it('scrolls a newly active workflow into view', async () => {
    const scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    renderComponent()
    await waitFor(() => expect(overflowObservers).toHaveLength(1))
    await waitFor(() =>
      expect(overflowObservers[0].checkOverflow).toHaveBeenCalled(),
    )
    await nextTick()
    overflowObservers[0].checkOverflow.mockClear()
    scrollIntoView.mockClear()

    useWorkflowStore().activeWorkflow = secondWorkflow

    await waitFor(() => {
      expect(overflowObservers[0].checkOverflow).toHaveBeenCalledOnce()
      expect(scrollIntoView).toHaveBeenCalledWith({
        block: 'nearest',
        inline: 'nearest',
      })
    })
  })

  it.for([
    {
      edge: 'right',
      initialScrollLeft: 661,
      tabRect: new DOMRect(503.375, 0, 201.015625, 37),
      expectedScrollLeft: 662,
    },
    {
      edge: 'left',
      initialScrollLeft: 100,
      tabRect: new DOMRect(3.625, 0, 201.015625, 37),
      expectedScrollLeft: 99,
    },
  ])(
    'nudges scrollLeft past a subpixel $edge overhang after scrollIntoView',
    async ({ initialScrollLeft, tabRect, expectedScrollLeft }) => {
      const scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
      renderComponent()
      await waitFor(() => expect(overflowObservers).toHaveLength(1))
      await waitFor(() =>
        expect(overflowObservers[0].checkOverflow).toHaveBeenCalled(),
      )
      await nextTick()

      const tabStrip = screen.getByTestId('workflow-tab-strip')
      tabStrip.scrollLeft = initialScrollLeft
      vi.spyOn(tabStrip, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(4, 0, 700, 37),
      )
      const secondTab = screen.getByRole('tab', { name: 'Second workflow' })
      vi.spyOn(secondTab, 'getBoundingClientRect').mockReturnValue(tabRect)

      scrollIntoView.mockClear()
      useWorkflowStore().activeWorkflow = secondWorkflow

      await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
      expect(tabStrip.scrollLeft).toBe(expectedScrollLeft)
    },
  )

  it.for([
    { propertyName: 'flex-shrink', resizesTabs: true },
    { propertyName: 'background-color', resizesTabs: false },
  ])(
    'treats the end of a $propertyName transition as a tab resize: $resizesTabs',
    async ({ propertyName, resizesTabs }) => {
      const scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
      renderComponent()
      await waitFor(() => expect(overflowObservers).toHaveLength(1))
      await waitFor(() =>
        expect(overflowObservers[0].checkOverflow).toHaveBeenCalled(),
      )
      await nextTick()
      scrollIntoView.mockClear()
      overflowObservers[0].checkOverflow.mockClear()

      screen.getByRole('tab', { name: 'Second workflow' }).dispatchEvent(
        Object.assign(new Event('transitionend', { bubbles: true }), {
          propertyName,
        }),
      )
      await nextTick()

      expect(overflowObservers[0].checkOverflow).toHaveBeenCalledTimes(
        resizesTabs ? 1 : 0,
      )
      expect(scrollIntoView).toHaveBeenCalledTimes(resizesTabs ? 1 : 0)
    },
  )
})

describe('WorkflowTabs scrolling', () => {
  it.for([
    {
      name: 'pixel',
      deltaX: 0,
      deltaY: 7,
      deltaMode: WheelEvent.DOM_DELTA_PIXEL,
      expectedLeft: 7,
    },
    {
      name: 'line',
      deltaX: 0,
      deltaY: 2,
      deltaMode: WheelEvent.DOM_DELTA_LINE,
      expectedLeft: 32,
    },
    {
      name: 'page',
      deltaX: 0,
      deltaY: 1,
      deltaMode: WheelEvent.DOM_DELTA_PAGE,
      expectedLeft: 320,
    },
    {
      name: 'vertical-dominant diagonal',
      deltaX: 2,
      deltaY: 7,
      deltaMode: WheelEvent.DOM_DELTA_PIXEL,
      expectedLeft: 7,
    },
  ])(
    'handles $name wheel input once',
    ({ deltaX, deltaY, deltaMode, expectedLeft }) => {
      renderComponent()
      const tabStrip = screen.getByTestId('workflow-tab-strip')
      const scrollBy = vi.fn()
      tabStrip.scrollBy = scrollBy
      Object.defineProperty(tabStrip, 'clientWidth', { value: 320 })
      const event = new WheelEvent('wheel', {
        deltaX,
        deltaY,
        deltaMode,
        cancelable: true,
      })

      tabStrip.dispatchEvent(event)

      expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ left: expectedLeft })
      expect(event.defaultPrevented).toBe(true)
    },
  )

  it('preserves horizontal wheel input', () => {
    renderComponent()
    const tabStrip = screen.getByTestId('workflow-tab-strip')
    const scrollBy = vi.fn()
    tabStrip.scrollBy = scrollBy
    const event = new WheelEvent('wheel', {
      deltaX: 7,
      cancelable: true,
    })

    tabStrip.dispatchEvent(event)

    expect(scrollBy).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it.for(['ctrlKey', 'metaKey'] as const)(
    'preserves %s-modified wheel input',
    (modifier) => {
      renderComponent()
      const tabStrip = screen.getByTestId('workflow-tab-strip')
      const scrollBy = vi.fn()
      tabStrip.scrollBy = scrollBy
      const event = new WheelEvent('wheel', {
        deltaY: 7,
        cancelable: true,
      })
      Object.defineProperty(event, modifier, { value: true })

      tabStrip.dispatchEvent(event)

      expect(scrollBy).not.toHaveBeenCalled()
      expect(event.defaultPrevented).toBe(false)
    },
  )

  it('does not reveal the active tab after unrelated overflow measurements', async () => {
    const workflowStore = useWorkflowStore()
    const workflow = await workflowStore.createTemporary('active.json').load()
    const scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    const { unmount } = renderComponent()
    await waitFor(() => expect(overflowObservers).toHaveLength(1))
    workflowStore.attachWorkflow(workflow, 0)
    workflowStore.activeWorkflow = workflow
    await waitFor(() =>
      expect(overflowObservers[0].checkOverflow).toHaveBeenCalled(),
    )
    await nextTick()
    await nextTick()

    scrollIntoView.mockClear()
    overflowObservers[0].checkOverflow.mockClear()
    overflowObservers[0].isOverflowing.value = true

    overflowObservers[0].checkOverflow()
    overflowObservers[0].checkOverflow()
    await nextTick()

    expect(scrollIntoView).not.toHaveBeenCalled()

    unmount()
  })
})
