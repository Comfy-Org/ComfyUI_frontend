import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'

import { i18n, loadLocale } from '@/i18n'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import type { PromptFailureResponse } from '@comfyorg/api-client/types'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import { app } from '@/scripts/app'
import { useDialogStore } from '@/stores/dialogStore'
import { nodeError, validationError } from '@/utils/__tests__/nodeErrorHelpers'

import { useDialogService } from './dialogService'

const distribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => ({
  DISTRIBUTION: 'localhost' as const,
  isDesktop: false,
  isNightly: false,
  get isCloud() {
    return distribution.isCloud
  }
}))

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@/composables/useCopyToClipboard'), () => ({
  useCopyToClipboard: () => ({ copyToClipboard: vi.fn(async () => true) })
}))
vi.mock(import('@/platform/billing/composables/useBillingContext'))
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

beforeEach(() => {
  vi.spyOn(app.api, 'getLogs').mockResolvedValue('server logs')
  vi.spyOn(app.api, 'getSystemStats').mockResolvedValue({
    system: {
      os: 'linux',
      comfyui_version: '1.0.0',
      python_version: '3.11',
      pytorch_version: '2.0',
      embedded_python: false,
      argv: ['main.py'],
      ram_total: 0,
      ram_free: 0
    },
    devices: []
  })
  vi.spyOn(app, 'rootGraphOrUndefined', 'get').mockReturnValue(new LGraph())
})

function renderOpenedDialog() {
  const dialog = useDialogStore().dialogStack.at(-1)
  assert.isDefined(dialog)
  return render(dialog.component, {
    props: dialog.contentProps,
    global: { plugins: [i18n] }
  })
}

function sam3ValidationResponse(): PromptFailureResponse {
  return {
    error: {
      type: 'prompt_outputs_failed_validation',
      message: 'Prompt outputs failed validation',
      details: ''
    },
    node_errors: {
      '6': nodeError(
        [
          validationError('return_type_mismatch', 'conditioning', {
            received_type: 'IMAGE',
            input_config: ['CONDITIONING', {}]
          }),
          validationError('required_input_missing', 'image')
        ],
        'SAM3_Detect'
      ),
      '9': nodeError(
        [validationError('required_input_missing', 'mask')],
        'SAM3_Detect'
      )
    }
  }
}

async function openHttpPromptError(payload: unknown) {
  vi.spyOn(app.api, 'fetchApi').mockResolvedValue(
    new Response(JSON.stringify(payload), { status: 400 })
  )
  const error: unknown = await app.api
    .queuePrompt(0, {
      output: {},
      workflow: zComfyWorkflow.parse(new LGraph().serialize())
    })
    .catch((error: unknown) => error)
  assert.instanceOf(error, PromptExecutionError)
  useDialogService().showErrorDialog(error)
}

describe('legacy error dialog catalog', () => {
  it.for([
    {
      name: 'numeric details',
      node: {
        class_type: 'SAM3_Detect',
        errors: [
          { type: 'required_input_missing', message: 'Missing', details: 42 }
        ]
      },
      expected: 'Missing: 42'
    },
    {
      name: 'numeric input name',
      node: {
        class_type: 'SAM3_Detect',
        errors: [
          {
            type: 'required_input_missing',
            message: 'Missing',
            details: '',
            extra_info: { input_name: 42 }
          }
        ]
      },
      expected: 'Required input slots have no connection feeding them.'
    },
    {
      name: 'missing details',
      node: {
        class_type: 'SAM3_Detect',
        errors: [
          {
            type: 'required_input_missing',
            message: 'Missing',
            extra_info: { input_name: 'image' }
          }
        ]
      },
      expected: 'SAM3_Detect (#6) is missing a required input: image'
    },
    {
      name: 'null errors',
      node: { class_type: 'SAM3_Detect', errors: null },
      expected: '"errors":null'
    }
  ])('shows HTTP diagnostics with $name', async ({ node, expected }) => {
    await openHttpPromptError({ node_errors: { '6': node } })
    renderOpenedDialog()

    expect(screen.getByTestId('error-dialog')).toHaveTextContent(expected)
  })

  it.for([
    { source: 'HTTP', open: openHttpPromptError },
    {
      source: 'embedded',
      open: (payload: unknown) =>
        useDialogService().showExecutionErrorDialog({
          exception_type: 'PromptValidationError',
          exception_message: `Failed: ${JSON.stringify(payload)}`
        })
    }
  ])(
    'keeps usable node errors and original diagnostics from $source',
    async ({ open }) => {
      const user = userEvent.setup()
      await open({
        error: {
          type: 'prompt_outputs_failed_validation',
          message: 'Validation failed',
          details: ''
        },
        node_errors: {
          '3': {
            class_type: 'KSampler',
            errors: [validationError('required_input_missing', 'model')]
          },
          '6': { class_type: 'SAM3_Detect', errors: null }
        }
      })
      renderOpenedDialog()

      expect(screen.getByTestId('error-dialog')).toHaveTextContent(
        'KSampler (#3) is missing a required input: model'
      )
      await user.click(screen.getByRole('button', { name: 'Show Report' }))
      expect(
        await screen.findByText(/# ComfyUI Error Report/)
      ).toHaveTextContent('"errors":null')
    }
  )

  it.for([
    {
      source: 'HTTP prompt validation',
      open: (response: PromptFailureResponse) =>
        useDialogService().showErrorDialog(new PromptExecutionError(response))
    },
    {
      source: 'cloud execution validation',
      open: (response: PromptFailureResponse) =>
        useDialogService().showExecutionErrorDialog({
          exception_type: 'PromptValidationError',
          node_type: 'CloudProxy',
          node_id: '7',
          exception_message: `Failed to send prompt request: 400: ${JSON.stringify(response)}`
        })
    }
  ])('explains every node input failure from $source', ({ open }) => {
    open(sam3ValidationResponse())
    renderOpenedDialog()

    expect(
      screen.getByRole('heading', { name: 'Prompt validation failed' })
    ).toBeVisible()
    const dialog = screen.getByTestId('error-dialog')
    expect(dialog).toHaveTextContent(
      "SAM3_Detect (#6)'s conditioning input expects CONDITIONING, but the connected output is IMAGE."
    )
    expect(dialog).toHaveTextContent(
      'SAM3_Detect (#6) is missing a required input: image'
    )
    expect(dialog).toHaveTextContent(
      'SAM3_Detect (#9) is missing a required input: mask'
    )
    expect(dialog).not.toHaveTextContent('return_type_mismatch details')
  })

  it('explains node input failures a cloud validation error sends as structured node_errors', () => {
    useDialogService().showExecutionErrorDialog({
      exception_type: 'ValidationError',
      node_type: 'SAM3_Detect',
      node_id: '9',
      exception_message:
        'Prompt outputs failed validation. node 9 (SAM3_Detect): mask — required_input_missing: Required input is missing (mask).',
      node_errors: {
        '9': {
          class_type: 'SAM3_Detect',
          dependent_outputs: ['12'],
          errors: [
            {
              type: 'required_input_missing',
              message: 'Required input is missing',
              details: 'mask',
              extra_info: { input_name: 'mask' }
            }
          ]
        }
      }
    })
    renderOpenedDialog()

    expect(screen.getByTestId('error-dialog')).toHaveTextContent(
      'SAM3_Detect (#9) is missing a required input: mask'
    )
  })

  it('preserves original errors in reports and issue searches', async () => {
    const user = userEvent.setup()
    const error = new PromptExecutionError(sam3ValidationResponse())
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(null)
    useDialogService().showErrorDialog(error)
    renderOpenedDialog()

    await user.click(screen.getByRole('button', { name: 'Find Issues' }))
    expect(openWindow).toHaveBeenCalledWith(
      `https://github.com/comfyanonymous/ComfyUI/issues?q=${encodeURIComponent(error.toString() + ' is:issue')}`,
      '_blank'
    )
    await user.click(screen.getByRole('button', { name: 'Show Report' }))
    expect(await screen.findByText(/# ComfyUI Error Report/)).toHaveTextContent(
      /return_type_mismatch message: return_type_mismatch details/
    )
  })

  it('omits blank prompt messages before readable node errors', async () => {
    await openHttpPromptError({
      error: '',
      node_errors: {
        '3': nodeError(
          [validationError('required_input_missing', 'model')],
          'KSampler'
        )
      }
    })
    renderOpenedDialog()

    expect(
      screen.getByText(/KSampler \(#3\) is missing a required input: model/)
        .textContent
    ).toBe(
      'KSampler (#3) - model\nRequired input slots have no connection feeding them.\nKSampler (#3) is missing a required input: model'
    )
  })

  it.for([
    {
      name: 'unrecognized prompt error',
      error: new PromptExecutionError({
        error: {
          type: 'custom_error',
          message: 'Custom failure',
          details: 'Fix the custom input'
        }
      }),
      expected: 'Custom failure: Fix the custom input'
    },
    {
      name: 'string prompt error',
      error: new PromptExecutionError({ error: 'Proxy unavailable' }),
      expected: 'Proxy unavailable'
    },
    {
      name: 'ordinary JavaScript error',
      error: new Error('Extension failed'),
      expected: 'Error: Extension failed'
    }
  ])('preserves the message for $name', ({ error, expected }) => {
    useDialogService().showErrorDialog(error, { title: 'Original title' })
    renderOpenedDialog()

    expect(
      screen.getByRole('heading', { name: 'Original title' })
    ).toBeVisible()
    expect(screen.getByText(expected)).toBeVisible()
  })

  it.for([
    {
      exception_type: 'torch.OutOfMemoryError',
      exception_message: 'CUDA out of memory',
      node_type: 'KSampler',
      title: 'KSampler',
      message:
        'Not enough GPU memory. Try reducing image resolution or batch size and run again.'
    },
    {
      exception_type: 'CustomRuntimeError',
      exception_message: 'Custom runtime failure',
      title: 'Execution failed',
      message: 'Node threw an error during execution.'
    }
  ])('explains $exception_type and retains its diagnostics', (error) => {
    useDialogService().showExecutionErrorDialog(error)
    renderOpenedDialog()

    expect(screen.getByRole('heading', { name: error.title })).toBeVisible()
    expect(screen.getByTestId('error-dialog')).toHaveTextContent(error.message)
    expect(screen.getByTestId('error-dialog')).toHaveTextContent(
      error.exception_message
    )
  })

  it.for(['7', 0, '12:3'])(
    'identifies the failed runtime node %s before opening its report',
    async (nodeId) => {
      const user = userEvent.setup()
      useDialogService().showExecutionErrorDialog({
        exception_type: 'RuntimeError',
        exception_message: 'Sampler failed',
        node_type: 'KSampler',
        node_id: nodeId
      })
      renderOpenedDialog()

      expect(
        screen.getByRole('heading', {
          name: `KSampler (#${nodeId})`
        })
      ).toBeVisible()
      await user.click(screen.getByRole('button', { name: 'Show Report' }))
      const report = await screen.findByText(/# ComfyUI Error Report/)
      expect(report).toHaveTextContent(`**Node ID:** ${nodeId}`)
      expect(report).toHaveTextContent('**Node Type:** KSampler')
    }
  )

  it('reports that no workflow is loaded when the root graph is absent', async () => {
    const user = userEvent.setup()
    vi.spyOn(app, 'rootGraphOrUndefined', 'get').mockReturnValue(undefined)
    useDialogService().showExecutionErrorDialog({
      exception_type: 'RuntimeError',
      exception_message: 'Sampler failed'
    })
    renderOpenedDialog()

    await user.click(screen.getByRole('button', { name: 'Show Report' }))
    expect(await screen.findByText(/# ComfyUI Error Report/)).toHaveTextContent(
      'No workflow loaded.'
    )
  })

  it('updates catalog copy when the locale changes', async () => {
    const originalLocale = i18n.global.locale.value
    onTestFinished(() => {
      i18n.global.locale.value = originalLocale
    })
    await loadLocale('ko')
    useDialogService().showErrorDialog(
      new PromptExecutionError(sam3ValidationResponse())
    )
    renderOpenedDialog()

    i18n.global.locale.value = 'ko'

    expect(
      await screen.findByText(
        /SAM3_Detect \(#6\)에 필수 입력이 누락되었습니다: image/
      )
    ).toBeVisible()
  })

  it.for([
    { error: { message: 400, details: 'Bad input' } },
    { node_errors: { '6': { class_type: 'SAM3_Detect', errors: null } } },
    {
      node_errors: {
        '6': {
          class_type: 'SAM3_Detect',
          dependent_outputs: [],
          errors: [
            { type: 'required_input_missing', message: 'Missing', details: 42 }
          ]
        }
      }
    }
  ])('preserves malformed embedded diagnostics: %j', (payload) => {
    const message = `Provider failed: ${JSON.stringify(payload)}`
    useDialogService().showExecutionErrorDialog({
      exception_type: 'RuntimeError',
      exception_message: message
    })
    renderOpenedDialog()

    expect(
      screen.getByRole('heading', { name: 'Execution failed' })
    ).toBeVisible()
    expect(screen.getByTestId('error-dialog')).toHaveTextContent(message)
  })

  it('keeps a prompt message when its embedded node collection is unreadable', async () => {
    const user = userEvent.setup()
    const message = 'Provider failed: {"error":"Bad input","node_errors":null}'
    useDialogService().showExecutionErrorDialog({
      exception_type: 'RuntimeError',
      exception_message: message
    })
    renderOpenedDialog()

    expect(screen.getByTestId('error-dialog')).toHaveTextContent('Bad input')
    await user.click(screen.getByRole('button', { name: 'Show Report' }))
    expect(await screen.findByText(/# ComfyUI Error Report/)).toHaveTextContent(
      message
    )
  })

  it.for(['', 'Blocked by workspace policy'])(
    'identifies nodes when the catalog provides no detail copy: %j',
    (details) => {
      useDialogService().showErrorDialog(
        new PromptExecutionError({
          error: 'Validation failed',
          node_errors: {
            '1': nodeError(
              [
                validationError(
                  'PARTNER_NODE_DISABLED',
                  undefined,
                  {},
                  'Disabled',
                  details
                )
              ],
              'KlingImage2VideoNode'
            ),
            '2': nodeError(
              [
                validationError(
                  'PARTNER_NODE_DISABLED',
                  undefined,
                  {},
                  'Disabled',
                  details
                )
              ],
              'KlingImage2VideoNode'
            )
          }
        })
      )
      renderOpenedDialog()

      expect(screen.getByTestId('error-dialog')).toHaveTextContent(
        'KlingImage2VideoNode (#1)'
      )
      expect(screen.getByTestId('error-dialog')).toHaveTextContent(
        'KlingImage2VideoNode (#2)'
      )
    }
  )
})

describe('legacy error dialog for a run Cloud refused with a served reason', () => {
  const CLOUD_MESSAGE = 'Subscription or credits required to queue workflows'
  const REFUSALS = [
    {
      reason: 'manual_block',
      body: 'This workspace has been blocked. Contact support.'
    },
    {
      reason: 'workspace_cap_exceeded',
      body: 'This workspace has reached its spending limit.'
    },
    {
      reason: 'project_cap_exceeded',
      body: 'This project has reached its spending limit.'
    },
    {
      reason: 'user_cap_exceeded',
      body: "You've reached your spending limit in this workspace."
    }
  ]

  function openRefusal(
    reason: string,
    { billingNewUxEnabled, isCloud }: Record<string, boolean>
  ) {
    useRemoteConfigStore().acceptConfig(
      { billing_new_ux_enabled: billingNewUxEnabled },
      false
    )
    distribution.isCloud = isCloud
    onTestFinished(() => {
      distribution.isCloud = false
    })
    useDialogService().showErrorDialog(
      new PromptExecutionError({
        error: { type: 'PAYMENT_REQUIRED', message: CLOUD_MESSAGE, reason },
        node_errors: {}
      }),
      { title: 'Prompt Execution Error' }
    )
    renderOpenedDialog()
  }

  it.for(REFUSALS)(
    'explains $reason with the new billing UX on',
    ({ reason, body }) => {
      openRefusal(reason, { billingNewUxEnabled: true, isCloud: true })

      expect(
        screen.getByRole('heading', { name: "Your workflow didn't run" })
      ).toBeVisible()
      expect(screen.getByText(body)).toBeVisible()
    }
  )

  it.for(REFUSALS)(
    'keeps the message Cloud sent for $reason with the new billing UX off',
    ({ reason }) => {
      openRefusal(reason, { billingNewUxEnabled: false, isCloud: true })

      expect(
        screen.getByRole('heading', { name: 'Prompt Execution Error' })
      ).toBeVisible()
      expect(screen.getByText(CLOUD_MESSAGE)).toBeVisible()
    }
  )

  function openBudgetCapRefusal(workspaceBudgetsHardCapsEnabled: boolean) {
    useRemoteConfigStore().acceptConfig(
      {
        billing_new_ux_enabled: true,
        workspace_budgets_hard_caps_enabled: workspaceBudgetsHardCapsEnabled
      },
      false
    )
    distribution.isCloud = true
    onTestFinished(() => {
      distribution.isCloud = false
    })
    useDialogService().showErrorDialog(
      new PromptExecutionError({
        error_type: 'budget_exceeded',
        denied_reason: 'workspace_cap_exceeded',
        error: {
          type: 'PAYMENT_REQUIRED',
          message: CLOUD_MESSAGE,
          reason: 'budget_exceeded'
        },
        budget: { scope_kind: 'workspace', resets_at: '2026-12-15T12:00:00Z' },
        node_errors: {}
      }),
      { title: 'Prompt Execution Error' }
    )
    renderOpenedDialog()
  }

  it('names the hard cap and its reset date from the full refusal', () => {
    openBudgetCapRefusal(true)

    expect(
      screen.getByRole('heading', { name: "Your workflow didn't run" })
    ).toBeVisible()
    expect(
      screen.getByText(
        /This workspace has used its budget for this month\. You can run again on Dec 15/
      )
    ).toBeVisible()
  })

  it('keeps the message Cloud sent for a hard cap with the hard-caps flag off', () => {
    openBudgetCapRefusal(false)

    expect(
      screen.getByRole('heading', { name: 'Prompt Execution Error' })
    ).toBeVisible()
    expect(screen.getByText(CLOUD_MESSAGE)).toBeVisible()
  })

  it('keeps the message the backend sent off Cloud', () => {
    openRefusal('manual_block', { billingNewUxEnabled: true, isCloud: false })

    expect(
      screen.getByRole('heading', { name: 'Prompt Execution Error' })
    ).toBeVisible()
    expect(screen.getByText(CLOUD_MESSAGE)).toBeVisible()
  })
})
