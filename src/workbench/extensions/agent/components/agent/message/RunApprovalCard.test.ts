import { render, screen, waitFor } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

import { useTelemetry } from '@comfyorg/telemetry'

import type { ApiNodeCostEstimate } from '@comfyorg/shared-frontend-utils/nodePricing'

import { i18n } from '@/i18n'
import {
  agentBoundWorkflowActiveKey,
  agentBoundWorkflowIdKey
} from '@/workbench/extensions/agent/components/agent/agentBoundWorkflowId'
import type { RunCostEstimateState } from '@/workbench/extensions/agent/composables/useRunCostEstimate'

import RunApprovalCard from './RunApprovalCard.vue'

let estimateState = ref<RunCostEstimateState>({ status: 'idle' })

vi.mock(import('@comfyorg/telemetry'))

vi.mock(
  import('@/workbench/extensions/agent/composables/useRunCostEstimate'),
  () => ({
    useRunCostEstimate: () => estimateState
  })
)

const BOUND_WORKFLOW_ID = 'wf-1'

function costEstimate(
  overrides: Partial<ApiNodeCostEstimate> = {}
): ApiNodeCostEstimate {
  return {
    minUsd: 0,
    maxUsd: 0,
    minCredits: 0,
    maxCredits: 0,
    pricedCount: 0,
    perUnit: [],
    unpriced: [],
    coverage: 'none',
    isLowerBound: false,
    approximate: false,
    ...overrides
  }
}

function renderCard(next: RunCostEstimateState, dismissed?: boolean) {
  estimateState = ref(next)
  return render(RunApprovalCard, {
    props: {
      part: {
        type: 'runApproval' as const,
        askId: 'ask-1',
        workflowId: BOUND_WORKFLOW_ID,
        dismissed
      }
    },
    global: {
      plugins: [i18n],
      provide: {
        [agentBoundWorkflowIdKey as symbol]: ref(BOUND_WORKFLOW_ID),
        [agentBoundWorkflowActiveKey as symbol]: ref(true)
      }
    }
  })
}

const costLine = () => screen.queryByTestId('run-approval-cost')
const card = () => screen.getByTestId('run-approval-card')

describe('RunApprovalCard cost estimate', () => {
  it('shows the api-node floor the user is approving against', async () => {
    renderCard({
      status: 'available',
      estimate: costEstimate({
        minUsd: 1,
        maxUsd: 1,
        pricedCount: 2,
        coverage: 'complete'
      })
    })

    await waitFor(() =>
      expect(costLine()).toHaveTextContent('at least 211 credits')
    )
  })

  it('keeps a range as a range', async () => {
    renderCard({
      status: 'available',
      estimate: costEstimate({
        minUsd: 1,
        maxUsd: 2,
        pricedCount: 1,
        coverage: 'complete'
      })
    })

    await waitFor(() =>
      expect(costLine()).toHaveTextContent('at least 211-422 credits')
    )
  })

  it('still shows the floor when a node is priced per unit, never a zero', async () => {
    renderCard({
      status: 'available',
      estimate: costEstimate({
        minUsd: 1,
        maxUsd: 1,
        pricedCount: 1,
        perUnit: [
          {
            nodeType: 'Gemini',
            price: {
              basis: 'per-unit',
              unit: 'per 1K tokens',
              minUsd: 0.002,
              maxUsd: 0.002,
              approximate: false
            }
          }
        ],
        coverage: 'partial',
        isLowerBound: true
      })
    })

    await waitFor(() =>
      expect(costLine()).toHaveTextContent('at least 211 credits')
    )
  })

  it('shows no cost line when no api node can be priced', async () => {
    renderCard({
      status: 'available',
      estimate: costEstimate({
        unpriced: [
          {
            nodeType: 'OpenAIChat',
            price: { basis: 'unpriced', reason: 'descriptive' }
          }
        ],
        coverage: 'none'
      })
    })

    expect(
      screen.getByText('Comfy Agent wants to run this workflow.')
    ).toBeInTheDocument()
    expect(card()).toHaveAttribute('data-cost-estimate', 'available')
    expect(costLine()).toBeNull()
  })

  it('claims nothing when the workflow has no api nodes', async () => {
    renderCard({ status: 'available', estimate: costEstimate() })

    expect(
      screen.getByText('Comfy Agent wants to run this workflow.')
    ).toBeInTheDocument()
    expect(costLine()).toBeNull()
  })

  it('claims nothing before the graph is read', async () => {
    renderCard({ status: 'idle' })

    expect(card()).toHaveAttribute('data-cost-estimate', 'idle')
    expect(costLine()).toBeNull()
  })

  it('shows no cost line after estimation fails and keeps Run enabled', async () => {
    renderCard({ status: 'unavailable' })

    expect(card()).toHaveAttribute('data-cost-estimate', 'unavailable')
    expect(costLine()).toBeNull()
    expect(screen.getByRole('button', { name: 'Run' })).toBeEnabled()
  })
})

describe('RunApprovalCard cost estimate telemetry', () => {
  it('reports the cost line once with the estimate the user saw', async () => {
    renderCard({
      status: 'available',
      estimate: costEstimate({
        minUsd: 0.09,
        maxUsd: 0.09,
        minCredits: 18.99,
        maxCredits: 18.99,
        pricedCount: 2,
        unpriced: [
          {
            nodeType: 'OpenAIChat',
            price: { basis: 'unpriced', reason: 'descriptive' }
          }
        ],
        coverage: 'partial',
        isLowerBound: true
      })
    })
    await waitFor(() => expect(costLine()).not.toBeNull())

    estimateState.value = {
      status: 'available',
      estimate: costEstimate({
        minCredits: 40,
        maxCredits: 40,
        pricedCount: 3
      })
    }
    await nextTick()

    expect(
      useTelemetry()!.trackAgentRunCostEstimateShown
    ).toHaveBeenCalledOnce()
    expect(useTelemetry()!.trackAgentRunCostEstimateShown).toHaveBeenCalledWith(
      {
        ask_id: 'ask-1',
        workflow_id: BOUND_WORKFLOW_ID,
        min_credits: 18.99,
        max_credits: 18.99,
        priced_count: 2,
        per_unit_count: 0,
        unpriced_count: 1,
        coverage: 'partial',
        is_lower_bound: true,
        approximate: false
      }
    )
  })

  it('reports once the estimate arrives after the card opens', async () => {
    renderCard({ status: 'idle' })
    expect(
      useTelemetry()!.trackAgentRunCostEstimateShown
    ).not.toHaveBeenCalled()

    estimateState.value = {
      status: 'available',
      estimate: costEstimate({ minCredits: 5, maxCredits: 5, pricedCount: 1 })
    }
    await nextTick()

    expect(
      useTelemetry()!.trackAgentRunCostEstimateShown
    ).toHaveBeenCalledOnce()
  })

  it('reports nothing for a dismissed card', () => {
    renderCard(
      {
        status: 'available',
        estimate: costEstimate({ minCredits: 5, maxCredits: 5, pricedCount: 1 })
      },
      true
    )

    expect(
      useTelemetry()!.trackAgentRunCostEstimateShown
    ).not.toHaveBeenCalled()
  })

  it('reports once per ask when the card is redrawn while dismissed and then restored', async () => {
    const shown: RunCostEstimateState = {
      status: 'available',
      estimate: costEstimate({ minCredits: 5, maxCredits: 5, pricedCount: 1 })
    }
    const open = renderCard(shown)
    expect(
      useTelemetry()!.trackAgentRunCostEstimateShown
    ).toHaveBeenCalledOnce()
    open.unmount()

    const { rerender } = renderCard(shown, true)
    await rerender({
      part: {
        type: 'runApproval' as const,
        askId: 'ask-1',
        workflowId: BOUND_WORKFLOW_ID,
        dismissed: false
      }
    })

    expect(
      useTelemetry()!.trackAgentRunCostEstimateShown
    ).toHaveBeenCalledOnce()
  })

  it('reports once when a dismissed card is restored with the same estimate', async () => {
    const { rerender } = renderCard(
      {
        status: 'available',
        estimate: costEstimate({ minCredits: 5, maxCredits: 5, pricedCount: 1 })
      },
      true
    )

    await rerender({
      part: {
        type: 'runApproval' as const,
        askId: 'ask-1',
        workflowId: BOUND_WORKFLOW_ID,
        dismissed: false
      }
    })

    expect(
      useTelemetry()!.trackAgentRunCostEstimateShown
    ).toHaveBeenCalledOnce()
  })

  it.for([
    {
      label: 'nothing is priceable',
      state: { status: 'available', estimate: costEstimate() }
    },
    { label: 'estimation failed', state: { status: 'unavailable' } }
  ] as { label: string; state: RunCostEstimateState }[])(
    'reports nothing when $label',
    ({ state }) => {
      renderCard(state)
      expect(
        useTelemetry()!.trackAgentRunCostEstimateShown
      ).not.toHaveBeenCalled()
    }
  )
})
