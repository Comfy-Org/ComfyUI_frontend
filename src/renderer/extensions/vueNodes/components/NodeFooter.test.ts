import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { ComponentProps } from 'vue-component-type-helpers'
import { createI18n } from 'vue-i18n'

import { RenderShape } from '@/lib/litegraph/src/litegraph'
import NodeFooter from '@/renderer/extensions/vueNodes/components/NodeFooter.vue'

vi.mock<unknown>(import('@/renderer/core/layout/store/layoutStore'), () => {
  const isDraggingVueNodes = ref(false)
  return { layoutStore: { isDraggingVueNodes } }
})

const { layoutStore } = await import('@/renderer/core/layout/store/layoutStore')

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: {
        enter: 'Enter',
        enterSubgraph: 'Enter Subgraph',
        error: 'Error',
      },
      rightSidePanel: {
        errors: 'Issues',
        missingInput: 'Missing input',
        showAdvancedShort: 'Show Advanced',
        hideAdvancedShort: 'Hide Advanced',
        showAdvancedInputsButton: 'Show Advanced Inputs',
        hideAdvancedInputsButton: 'Hide Advanced Inputs',
      },
    },
  },
})

type Props = ComponentProps<typeof NodeFooter>

const baseProps: Props = {
  isSubgraph: false,
  errorSeverity: 'none',
  showErrorsTabEnabled: false,
}

function renderFooter(overrides: Partial<Props> = {}) {
  return render(NodeFooter, {
    global: { plugins: [i18n] },
    props: { ...baseProps, ...overrides },
  })
}

function allButtonClasses(): string {
  return screen
    .getAllByRole('button')
    .map((b) => b.className)
    .join(' ')
}

describe('NodeFooter', () => {
  describe('rendering branches', () => {
    it('renders nothing when no relevant flags are set', () => {
      renderFooter()
      expect(screen.queryAllByRole('button')).toHaveLength(0)
    })

    it('renders error + enter tabs for subgraph with error (Case 1)', () => {
      renderFooter({
        isSubgraph: true,
        errorSeverity: 'error',
        showErrorsTabEnabled: true,
      })
      expect(screen.getByText('Error')).toBeTruthy()
      expect(screen.getByText('Enter')).toBeTruthy()
      expect(screen.getByTestId('subgraph-enter-button')).toBeTruthy()
    })

    it('renders error + advanced tabs for regular node with error (Case 1b)', () => {
      renderFooter({
        errorSeverity: 'error',
        showErrorsTabEnabled: true,
        showAdvancedInputsButton: true,
      })
      expect(screen.getByText('Error')).toBeTruthy()
      expect(screen.getByText('Show Advanced')).toBeTruthy()
    })

    it('swaps advanced label based on showAdvancedState (Case 1b)', () => {
      renderFooter({
        errorSeverity: 'error',
        showErrorsTabEnabled: true,
        showAdvancedState: true,
      })
      expect(screen.getByText('Hide Advanced')).toBeTruthy()
    })

    it('renders error-only footer when no subgraph/advanced (Case 2)', () => {
      renderFooter({ errorSeverity: 'error', showErrorsTabEnabled: true })
      expect(screen.getByText('Error')).toBeTruthy()
      expect(screen.queryByTestId('subgraph-enter-button')).toBeNull()
    })

    it('renders subgraph-only footer without errors (Case 3)', () => {
      renderFooter({ isSubgraph: true })
      expect(screen.getByText('Enter Subgraph')).toBeTruthy()
      expect(screen.queryByText('Error')).toBeNull()
    })

    it('renders advanced-only footer for regular node (Case 4, collapsed label)', () => {
      renderFooter({ showAdvancedInputsButton: true })
      expect(screen.getByText('Show Advanced Inputs')).toBeTruthy()
    })

    it('renders advanced-only footer for regular node (Case 4, expanded label)', () => {
      renderFooter({ showAdvancedState: true })
      expect(screen.getByText('Hide Advanced Inputs')).toBeTruthy()
    })
  })

  it.for([
    { name: 'regular', isSubgraph: false, showAdvancedInputsButton: false },
    { name: 'subgraph', isSubgraph: true, showAdvancedInputsButton: false },
    { name: 'advanced', isSubgraph: false, showAdvancedInputsButton: true },
  ])('opens issues from the warning footer on a $name node', async (props) => {
    const user = userEvent.setup()
    const { emitted } = renderFooter({
      ...props,
      errorSeverity: 'missing',
      showErrorsTabEnabled: true,
    })
    const button = screen.getByRole('button', { name: 'Issues' })
    expect(button).toHaveClass('bg-warning', 'text-warning-foreground')
    expect(
      screen.queryByRole('button', { name: 'Error' }),
    ).not.toBeInTheDocument()
    await user.click(button)
    expect(emitted()).toHaveProperty('openErrors')
  })

  it('names a missing input and opens the issues from it', async () => {
    const user = userEvent.setup()
    const { emitted } = renderFooter({
      errorSeverity: 'missing',
      needsOnlyMissingInput: true,
      showErrorsTabEnabled: true,
    })
    await user.click(screen.getByRole('button', { name: 'Missing input' }))
    expect(emitted()).toHaveProperty('openErrors')
  })

  describe('emits', () => {
    let user: ReturnType<typeof userEvent.setup>

    beforeEach(() => {
      user = userEvent.setup()
    })

    it('emits openErrors when the error tab is clicked', async () => {
      const { emitted } = renderFooter({
        errorSeverity: 'error',
        showErrorsTabEnabled: true,
      })
      await user.click(screen.getByText('Error'))
      expect(emitted()).toHaveProperty('openErrors')
    })

    it('emits enterSubgraph when the enter tab is clicked', async () => {
      const { emitted } = renderFooter({ isSubgraph: true })
      await user.click(screen.getByTestId('subgraph-enter-button'))
      expect(emitted()).toHaveProperty('enterSubgraph')
    })

    it('emits toggleAdvanced when the advanced tab is clicked', async () => {
      const { emitted } = renderFooter({ showAdvancedInputsButton: true })
      await user.click(screen.getByText('Show Advanced Inputs'))
      expect(emitted()).toHaveProperty('toggleAdvanced')
    })

    describe('drag-then-click suppression', () => {
      beforeEach(() => {
        layoutStore.isDraggingVueNodes.value = false
      })

      it('does not emit enterSubgraph when a node drag is in progress at pointerup', async () => {
        const { emitted } = renderFooter({ isSubgraph: true })
        layoutStore.isDraggingVueNodes.value = true
        await user.click(screen.getByTestId('subgraph-enter-button'))

        expect(emitted().enterSubgraph).toBeUndefined()
      })

      it('only suppresses the immediately following click, not later ones', async () => {
        const { emitted } = renderFooter({ isSubgraph: true })
        const button = screen.getByTestId('subgraph-enter-button')

        layoutStore.isDraggingVueNodes.value = true
        await user.click(button)
        expect(emitted().enterSubgraph).toBeUndefined()

        layoutStore.isDraggingVueNodes.value = false
        await user.click(button)
        expect(emitted()).toHaveProperty('enterSubgraph')
      })
    })
  })

  describe('shape-based radius classes (getBottomRadius)', () => {
    it('BOX shape renders no rounded-b* class on the single-tab footer', () => {
      renderFooter({ isSubgraph: true, shape: RenderShape.BOX })
      expect(allButtonClasses()).not.toMatch(/rounded-b/)
    })

    it('CARD shape emits rounded-br variant on the single-tab footer', () => {
      renderFooter({ isSubgraph: true, shape: RenderShape.CARD })
      const classes = allButtonClasses()
      expect(classes).toMatch(/rounded-br-\(--node-radius\)/)
      expect(classes).not.toMatch(/\srounded-b-\w/)
    })

    it('default shape emits rounded-b variant on the single-tab footer', () => {
      renderFooter({ isSubgraph: true })
      expect(allButtonClasses()).toMatch(/rounded-b-\(--node-radius\)/)
    })

    it('enter tab uses right-only rounding in dual-tab mode (Case 1)', () => {
      renderFooter({
        isSubgraph: true,
        errorSeverity: 'error',
        showErrorsTabEnabled: true,
      })
      const enterBtn = screen.getByTestId('subgraph-enter-button')
      expect(enterBtn.className).toMatch(/rounded-br-\(--node-radius\)/)
    })
  })

  describe('headerColor style', () => {
    it('applies backgroundColor to the enter button when headerColor is set', () => {
      renderFooter({ isSubgraph: true, headerColor: 'rgb(10, 20, 30)' })
      const enterBtn = screen.getByTestId('subgraph-enter-button')
      expect(enterBtn.getAttribute('style')).toMatch(
        /background-color:\s*rgb\(10,\s*20,\s*30\)/,
      )
    })

    it('omits backgroundColor style when headerColor is missing', () => {
      renderFooter({ isSubgraph: true })
      const enterBtn = screen.getByTestId('subgraph-enter-button')
      expect(enterBtn.getAttribute('style') ?? '').not.toMatch(
        /background-color/,
      )
    })
  })
})
