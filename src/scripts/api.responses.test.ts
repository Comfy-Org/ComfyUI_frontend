import { describe, expect, expectTypeOf, it, vi } from 'vitest'

import type { WorkflowApiAssetsResponse } from '@comfyorg/ingest-types'
import type {
  PromptFailureResponse,
  PromptResponse,
} from '@comfyorg/api-client/types'
import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import { api } from '@/scripts/api'

describe('ComfyApi response boundaries', () => {
  it('models prompt success separately from prompt failure', () => {
    const success = { prompt_id: 'job-17' } satisfies PromptResponse
    const failure = {
      error: {
        type: 'prompt_outputs_failed_validation',
        message: 'Prompt outputs failed validation',
        details: '',
      },
    } satisfies PromptFailureResponse

    expectTypeOf(success).toExtend<PromptResponse>()
    expectTypeOf<PromptResponse>().not.toHaveProperty('error')
    expect(new PromptExecutionError(failure).response).toEqual(failure)
  })

  it('formats prompt failures without a nested error', () => {
    expect(
      new PromptExecutionError({
        message: 'Gateway rejected prompt',
      }).toString(),
    ).toBe('Gateway rejected prompt')
  })

  it.for([
    {
      name: 'empty details, as core ComfyUI sends',
      error: {
        type: 'prompt_outputs_failed_validation',
        message: 'Prompt outputs failed validation',
        details: '',
      },
      expected: 'Prompt outputs failed validation',
    },
    {
      name: 'details',
      error: {
        type: 'invalid_prompt',
        message: 'Invalid prompt',
        details:
          'Cannot execute because a node is missing the class_type property.',
      },
      expected:
        'Invalid prompt: Cannot execute because a node is missing the class_type property.',
    },
  ])('formats a prompt-level error with $name', ({ error, expected }) => {
    expect(new PromptExecutionError({ error }).toString()).toBe(expected)
  })

  it.for([
    {
      name: 'omits details, as the cloud contract allows',
      reason: {
        type: 'unknown_node_class',
        message: "this deployment's build does not contain SomeCustomNode.",
      },
      expected:
        '\nSomeCustomNode:\n    - ' +
        "this deployment's build does not contain SomeCustomNode.",
    },
    {
      name: 'sends empty details, as core ComfyUI does',
      reason: {
        type: 'prompt_no_outputs',
        message: 'Prompt has no outputs',
        details: '',
      },
      expected: '\nSomeCustomNode:\n    - Prompt has no outputs',
    },
    {
      name: 'sends details',
      reason: {
        type: 'value_not_in_list',
        message: 'Value not in list',
        details: 'ckpt_name: missing.safetensors',
      },
      expected:
        '\nSomeCustomNode:\n    - Value not in list: ckpt_name: missing.safetensors',
    },
  ])('formats a node error that $name', ({ reason, expected }) => {
    expect(
      new PromptExecutionError({
        node_errors: {
          '12': {
            class_type: 'SomeCustomNode',
            errors: [reason],
            dependent_outputs: [],
          },
        },
      }).toString(),
    ).toBe(expected)
  })

  it.for([
    { name: 'null response', payload: null },
    { name: 'missing data', payload: {} },
    { name: 'non-string data', payload: { data: 17 } },
    { name: 'empty data', payload: { data: '' } },
  ])('rejects $name with the endpoint error', async ({ payload }) => {
    vi.mocked(global.fetch).mockResolvedValue(Response.json(payload))

    await expect(api.getGlobalSubgraphData('blueprint-17')).rejects.toThrow(
      "Global subgraph 'blueprint-17' returned empty data",
    )
  })

  it('returns valid shareable assets', async () => {
    const response: WorkflowApiAssetsResponse = {
      assets: [
        {
          id: 'asset-17',
          in_library: true,
          model: false,
          name: 'preview.png',
          preview_url: '/preview.png',
          public: false,
          storage_url: '/assets/preview.png',
        },
      ],
    }
    vi.mocked(global.fetch).mockResolvedValue(Response.json(response))

    await expect(api.getShareableAssets({})).resolves.toEqual(response)
  })

  it('rejects malformed successful shareable-assets responses', async () => {
    vi.mocked(global.fetch).mockResolvedValue(
      Response.json({
        assets: [
          {
            in_library: true,
            model: false,
            name: 'preview.png',
            preview_url: '/preview.png',
            public: false,
            storage_url: '/assets/preview.png',
          },
        ],
      }),
    )

    await expect(api.getShareableAssets({})).rejects.toMatchObject({
      name: 'ZodError',
    })
  })

  it('keeps the Retry-After a refused prompt was served with', async () => {
    vi.spyOn(api, 'fetchApi').mockResolvedValue(
      new Response(JSON.stringify({ error_type: 'budget_check_unavailable' }), {
        status: 503,
        headers: { 'Retry-After': '1' },
      }),
    )

    await expect(
      api.queuePrompt(0, {
        output: {},
        workflow: zComfyWorkflow.parse(new LGraph().serialize()),
      }),
    ).rejects.toMatchObject({ status: 503, retryAfter: '1' })
  })
})
