import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { createI18n } from 'vue-i18n'
import { describe, expect, it, vi } from 'vitest'

import LinearRunErrorWarning from '@/renderer/extensions/linearMode/LinearRunErrorWarning.vue'
import { LINEAR_RUN_ERROR_WARNING_DESCRIPTION_ID } from '@/renderer/extensions/linearMode/linearRunErrorWarningIds'

const mocks = vi.hoisted(() => ({
  hasError: vi.fn(() => true),
  overlayMessage: 'KSampler is missing a required input: model',
  overlayTitle: 'Required input missing',
  viewErrorsInGraph: vi.fn(),
  overlayGroupKeys: ['execution:missing_connection'],
}))

vi.mock<unknown>(
  import('@/platform/workflowErrors/overlay/useErrorOverlayState'),
  () => ({
    useErrorOverlayState: () => ({
      hasError: mocks.hasError(),
      overlayMessage: mocks.overlayMessage,
      overlayTitle: mocks.overlayTitle,
      overlayGroupKeys: mocks.overlayGroupKeys,
    }),
  }),
)

vi.mock(import('@/composables/useViewErrorsInGraph'), () => ({
  useViewErrorsInGraph: () => ({
    viewErrorsInGraph: mocks.viewErrorsInGraph,
  }),
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: { error: 'Error', warning: 'Warning' },
      linearMode: {
        error: {
          goto: 'Show errors in graph',
        },
      },
    },
  },
})

function renderWarning() {
  const user = userEvent.setup()
  const result = render(LinearRunErrorWarning, {
    global: { plugins: [i18n] },
  })

  return { ...result, user }
}

describe('LinearRunErrorWarning', () => {
  it.for([
    { hasError: true, label: 'Error' },
    { hasError: false, label: 'Warning' },
  ])(
    'announces $label with the issue description and no close action',
    ({ hasError, label }) => {
      mocks.hasError.mockReturnValue(hasError)
      renderWarning()

      const warning = screen.getByRole('status')
      expect(warning).toHaveTextContent('Required input missing')
      expect(warning).toHaveTextContent(
        'KSampler is missing a required input: model',
      )
      expect(screen.getByText('Required input missing')).toHaveAttribute(
        'title',
        'Required input missing',
      )
      const description = screen.getByTestId(
        'linear-validation-warning-description',
      )
      expect(description).toHaveAttribute(
        'id',
        LINEAR_RUN_ERROR_WARNING_DESCRIPTION_ID,
      )
      expect(description).toHaveTextContent('Required input missing')
      expect(description).toContainElement(screen.getByText(label))
      expect(description).toHaveTextContent(
        'KSampler is missing a required input: model',
      )
      expect(description).not.toHaveTextContent('Show errors in graph')
      expect(screen.queryByLabelText('Close')).not.toBeInTheDocument()
    },
  )

  it('opens graph errors when the action is clicked', async () => {
    const { user } = renderWarning()

    await user.click(
      screen.getByRole('button', { name: 'Show errors in graph' }),
    )

    expect(mocks.viewErrorsInGraph).toHaveBeenCalledExactlyOnceWith(
      mocks.overlayGroupKeys,
    )
  })
})
