import { getActivePinia } from 'pinia'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { provideCurrentUser } from '@/platform/auth/currentUserAccess'
import { createI18n } from 'vue-i18n'

import { useTelemetry } from '@comfyorg/telemetry'

import { resolveRunErrorMessage } from '@/platform/workflowErrors/errorCatalog/errorMessageResolver'
import { useSystemStatsStore } from '@/stores/systemStatsStore'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { validationError } from '@/utils/__tests__/nodeErrorHelpers'

import ErrorNodeCard from './ErrorNodeCard.vue'
import type { ErrorCardData } from './types'
import { api } from '@/scripts/api'

const mockGenerateErrorReport = vi.fn(
  (_data?: unknown) => '# ComfyUI Error Report\n...',
)

vi.mock(import('@/scripts/api'))

vi.mock(import('@/scripts/app'))

vi.mock(import('@/utils/errorReportUtil'), () => ({
  generateErrorReport: (data: unknown) => mockGenerateErrorReport(data),
}))

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

beforeEach(() => {
  provideCurrentUser(useCurrentUser)
})

describe('ErrorNodeCard.vue', () => {
  let i18n: ReturnType<typeof createI18n>

  beforeEach(() => {
    cardIdCounter = 0
    vi.mocked(api.getLogs).mockResolvedValue('mock server logs')
    mockGenerateErrorReport.mockReturnValue('# ComfyUI Error Report\n...')
    useSystemStatsStore().systemStats = {
      system: {
        os: 'Linux',
        python_version: '3.11.0',
        embedded_python: false,
        comfyui_version: '1.0.0',
        pytorch_version: '2.1.0',
        ram_total: 32000,
        ram_free: 16000,
        argv: ['--listen'],
      },
      devices: [
        {
          name: 'NVIDIA RTX 4090',
          type: 'cuda',
          index: 0,
          vram_total: 24000,
          vram_free: 12000,
          torch_vram_total: 24000,
          torch_vram_free: 12000,
        },
      ],
    }

    i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: {
        en: {
          g: {
            copy: 'Copy',
            details: 'Details',
            findIssues: 'Find Issues',
            findOnGithub: 'Find on GitHub',
            getHelpAction: 'Get Help',
          },
          rightSidePanel: {
            locateNode: 'Locate Node',
            locateNodeFor: 'Locate {item}',
            errorLog: 'Error log',
            findOnGithubTooltip: 'Search GitHub issues for related problems',
            getHelpTooltip:
              'Report this error and we\u0027ll help you resolve it',
          },
          issueReport: {
            helpFix: 'Help Fix This',
          },
        },
      },
    })
  })

  function renderCard(card: ErrorCardData) {
    const user = userEvent.setup()
    const onCopyToClipboard = vi.fn()
    const onLocateNode = vi.fn()
    const { container } = render(ErrorNodeCard, {
      props: { card, onCopyToClipboard, onLocateNode },
      global: {
        plugins: [i18n, getActivePinia()!],
        stubs: {
          TransitionCollapse: { template: '<div><slot /></div>' },
        },
      },
    })
    return { container, user, onCopyToClipboard, onLocateNode }
  }

  async function toggleRuntimeDetails(
    user: ReturnType<typeof userEvent.setup>,
  ) {
    await user.click(screen.getByRole('button', { name: /Details/ }))
  }

  let cardIdCounter = 0

  function makeRuntimeErrorCard(): ErrorCardData {
    return {
      id: `exec-${++cardIdCounter}`,
      title: 'KSampler',
      nodeId: createNodeExecutionId([toNodeId(10)]),
      nodeTitle: 'KSampler',
      errors: [
        {
          message: 'RuntimeError: CUDA out of memory',
          details: 'Traceback line 1\nTraceback line 2',
          isRuntimeError: true,
          exceptionType: 'RuntimeError',
        },
      ],
    }
  }

  function makePromptErrorCard(): ErrorCardData {
    return {
      id: '__prompt__',
      title: 'Prompt has no outputs',
      errors: [
        {
          message: 'Server Error: No outputs',
          details: 'Error details',
          displayMessage:
            'The workflow does not contain any output nodes to produce a result.',
        },
      ],
    }
  }

  function makeValidationErrorCard(nodeDisplayName: string): ErrorCardData {
    const error = validationError(
      'required_input_missing',
      'model',
      {},
      'Required input is missing',
      'model',
    )

    return {
      id: `validation-${++cardIdCounter}`,
      title: 'Validation error',
      errors: [
        {
          message: error.message,
          details: error.details,
          ...resolveRunErrorMessage({
            kind: 'node_validation',
            error,
            nodeDisplayName,
          }),
        },
      ],
    }
  }

  it('shows runtime details by default and can collapse them', async () => {
    const reportText =
      '# ComfyUI Error Report\n## System Information\n- OS: Linux'
    mockGenerateErrorReport.mockReturnValue(reportText)

    const { user } = renderCard(makeRuntimeErrorCard())

    await waitFor(() => {
      expect(mockGenerateErrorReport).toHaveBeenCalledOnce()
    })
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument()
    expect(screen.getByText('Error log')).toBeInTheDocument()
    const detailsButton = screen.getByRole('button', { name: /Details/ })
    const detailsRegion = screen.getByRole('region', { name: 'Error log' })
    expect(detailsButton).toHaveAttribute(
      'aria-controls',
      detailsRegion.getAttribute('id'),
    )
    expect(screen.getByText(/ComfyUI Error Report/)).toBeInTheDocument()
    expect(screen.getByText(/System Information/)).toBeInTheDocument()
    expect(screen.getByText(/OS: Linux/)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Find on GitHub/ }),
    ).toBeInTheDocument()

    await toggleRuntimeDetails(user)

    expect(screen.queryByText(/ComfyUI Error Report/)).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Find on GitHub/ }),
    ).not.toBeInTheDocument()
  })

  it('locates the node when the runtime node title is clicked', async () => {
    const { user, onLocateNode } = renderCard(makeRuntimeErrorCard())

    await user.click(screen.getByRole('button', { name: 'KSampler' }))

    expect(onLocateNode).toHaveBeenCalledWith('10')
  })

  it('exposes the full node title as a tooltip', () => {
    renderCard(makeRuntimeErrorCard())

    expect(screen.getByRole('button', { name: 'KSampler' })).toHaveAttribute(
      'title',
      'KSampler',
    )
  })

  it('exposes a node-specific accessible name on the locate button', () => {
    renderCard(makeRuntimeErrorCard())

    expect(
      screen.getByRole('button', { name: 'Locate KSampler' }),
    ).toBeInTheDocument()
  })

  it('does not generate report for non-runtime errors', async () => {
    renderCard(makePromptErrorCard())

    await waitFor(() => {
      expect(screen.getByText('Error details')).toBeInTheDocument()
    })

    expect(api.getLogs).not.toHaveBeenCalled()
    expect(mockGenerateErrorReport).not.toHaveBeenCalled()
  })

  it('displays original details for non-runtime errors', async () => {
    renderCard(makePromptErrorCard())

    await waitFor(() => {
      expect(screen.getByText('Error details')).toBeInTheDocument()
    })
    expect(screen.queryByText(/ComfyUI Error Report/)).not.toBeInTheDocument()
  })

  it('hides grouped catalog copy and shows the item label as a list item', async () => {
    renderCard({
      id: `node-${++cardIdCounter}`,
      title: 'KSampler',
      nodeId: createNodeExecutionId([toNodeId(10)]),
      nodeTitle: 'KSampler',
      errors: [
        {
          message: 'Required input is missing',
          details: 'model',
          displayTitle: 'Missing connection',
          displayMessage:
            'Required input slots have no connection feeding them.',
          displayDetails: 'KSampler is missing a required input: model',
          displayItemLabel: 'KSampler - model',
        },
      ],
    })

    await waitFor(() => {
      expect(screen.getByText('KSampler - model')).toBeInTheDocument()
    })
    expect(screen.getByRole('listitem')).toHaveTextContent('KSampler - model')
    expect(screen.queryByText('Missing connection')).not.toBeInTheDocument()
    expect(
      screen.queryByText(
        'Required input slots have no connection feeding them.',
      ),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText('KSampler is missing a required input: model'),
    ).not.toBeInTheDocument()
  })

  it('renders catalog copy with literal special characters', () => {
    const { container } = renderCard(makeValidationErrorCard('Foo & Bar <C>'))

    expect(container.textContent).toContain('Foo & Bar <C>')
    expect(container.textContent).not.toMatch(/&(?:amp|lt|gt);/)
  })

  it('renders script-like node names as literal text', () => {
    const { container } = renderCard(
      makeValidationErrorCard('<script>x</script>'),
    )

    expect(container.textContent).toContain('<script>x</script>')
  })

  it('copies enriched report when copy button is clicked for runtime error', async () => {
    const reportText = '# Full Report Content'
    mockGenerateErrorReport.mockReturnValue(reportText)

    const { user, onCopyToClipboard } = renderCard(makeRuntimeErrorCard())

    await waitFor(() => {
      expect(mockGenerateErrorReport).toHaveBeenCalledOnce()
    })
    expect(screen.getByText(/Full Report Content/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Copy/ }))

    expect(onCopyToClipboard).toHaveBeenCalledTimes(1)
    expect(onCopyToClipboard.mock.calls[0][0]).toContain(
      '# Full Report Content',
    )
  })

  it('generates report with fallback logs when getLogs fails', async () => {
    vi.mocked(api.getLogs).mockRejectedValue(new Error('Network error'))

    renderCard(makeRuntimeErrorCard())

    await waitFor(() => {
      expect(mockGenerateErrorReport).toHaveBeenCalledOnce()
    })
    expect(mockGenerateErrorReport).toHaveBeenCalledWith(
      expect.objectContaining({
        serverLogs: 'Failed to retrieve server logs',
      }),
    )
    expect(screen.getByText(/ComfyUI Error Report/)).toBeInTheDocument()
  })

  it('falls back to original details when generateErrorReport throws', async () => {
    mockGenerateErrorReport.mockImplementation(() => {
      throw new Error('Serialization error')
    })

    renderCard(makeRuntimeErrorCard())

    await waitFor(() => {
      expect(mockGenerateErrorReport).toHaveBeenCalledOnce()
    })
    expect(screen.getByText(/Traceback line 1/)).toBeInTheDocument()
  })

  it('opens GitHub issues search when Find Issue button is clicked', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)

    const { user } = renderCard(makeRuntimeErrorCard())

    await waitFor(() => {
      expect(mockGenerateErrorReport).toHaveBeenCalledOnce()
    })

    await user.click(screen.getByRole('button', { name: /Find on GitHub/ }))

    expect(openSpy).toHaveBeenCalledWith(
      expect.stringContaining('github.com/Comfy-Org/ComfyUI/issues?q='),
      '_blank',
      'noopener,noreferrer',
    )
    expect(openSpy).toHaveBeenCalledWith(
      expect.stringContaining('CUDA%20out%20of%20memory'),
      expect.any(String),
      expect.any(String),
    )

    openSpy.mockRestore()
  })

  it('opens the Report a Bug form when Get Help button is clicked', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    const { user } = renderCard(makeRuntimeErrorCard())

    await waitFor(() => {
      expect(mockGenerateErrorReport).toHaveBeenCalledOnce()
    })

    await user.click(screen.getByRole('button', { name: /Get Help/ }))

    expect(openSpy).toHaveBeenCalledExactlyOnceWith(
      'https://comfysupport.portal.usepylon.com/forms/report-a-bug',
      '_blank',
      'noopener,noreferrer',
    )
    expect(useTelemetry()?.trackHelpResourceClicked).toHaveBeenCalledWith(
      expect.objectContaining({
        resource_type: 'help_feedback',
        source: 'error_dialog',
      }),
    )

    openSpy.mockRestore()
  })

  it('passes exceptionType from error item to report generator', async () => {
    renderCard(makeRuntimeErrorCard())

    await waitFor(() => {
      expect(mockGenerateErrorReport).toHaveBeenCalledOnce()
    })
    expect(mockGenerateErrorReport).toHaveBeenCalledWith(
      expect.objectContaining({
        exceptionType: 'RuntimeError',
      }),
    )
  })

  it('uses fallback exception type when error item has no exceptionType', async () => {
    const card: ErrorCardData = {
      id: `exec-${++cardIdCounter}`,
      title: 'KSampler',
      nodeId: createNodeExecutionId([toNodeId(10)]),
      nodeTitle: 'KSampler',
      errors: [
        {
          message: 'Unknown error occurred',
          details: 'Some traceback',
          isRuntimeError: true,
        },
      ],
    }

    renderCard(card)

    await waitFor(() => {
      expect(mockGenerateErrorReport).toHaveBeenCalledOnce()
    })
    expect(mockGenerateErrorReport).toHaveBeenCalledWith(
      expect.objectContaining({
        exceptionType: 'Runtime Error',
      }),
    )
  })

  it('falls back to original details when systemStats is unavailable', async () => {
    useSystemStatsStore().systemStats = null
    renderCard(makeRuntimeErrorCard())

    expect(screen.getByText(/Traceback line 1/)).toBeInTheDocument()

    expect(mockGenerateErrorReport).not.toHaveBeenCalled()
  })
})
