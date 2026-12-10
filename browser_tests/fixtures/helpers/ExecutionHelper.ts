import type { WebSocketRoute } from '@playwright/test'

import type {
  NodeError,
  PromptFailureResponse
} from '@comfyorg/api-client/types'
import type {
  ExecutionErrorWsMessage,
  NodeProgressState
} from '@comfyorg/api-client/executionTypes'
import type {
  PromptOutputsSkippedFrame,
  PromptOutputsSkippedNodeError
} from '@comfyorg/ingest-types'
import type { RawJobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { createMockJob } from '@e2e/fixtures/helpers/AssetsHelper'

const PROMPT_ROUTE_PATTERN = /\/api\/prompt$/
const PREVIEW_IMAGE_WITH_METADATA = 4
const RED_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mP4z8AAAAMBAQD3A0FDAAAAAElFTkSuQmCC',
  'base64'
)
export const BLUE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNQTX4NAAIkAXSaGkHUAAAAAElFTkSuQmCC',
  'base64'
)

type CloudExecutionErrorFrame = {
  type: 'execution_error'
  data: ExecutionErrorWsMessage
}

type RunOptions = {
  start?: boolean
  nodeErrors?: Record<string, NodeError>
  onPromptRequest?: (requestBody: unknown) => void | Promise<void>
  beforePromptResponse?: (jobId: string) => void | Promise<void>
}

/**
 * Build a `NodeError` describing a single failed input on a KSampler node.
 * Shared between specs that surface validation rings via 400 responses.
 */
export function buildKSamplerError(
  type: NodeError['errors'][number]['type'],
  inputName: string,
  message: string
): NodeError {
  return {
    class_type: 'KSampler',
    dependent_outputs: [],
    errors: [
      {
        type,
        message,
        details: '',
        extra_info: { input_name: inputName }
      }
    ]
  }
}

/**
 * Helper for simulating prompt execution in e2e tests.
 */
export class ExecutionHelper {
  private jobCounter = 0
  private readonly completedJobs: RawJobListItem[] = []
  private readonly page: ComfyPage['page']
  private readonly command: ComfyPage['command']
  private readonly assets: ComfyPage['assets']

  constructor(
    comfyPage: ComfyPage,
    private readonly ws?: WebSocketRoute
  ) {
    this.page = comfyPage.page
    this.command = comfyPage.command
    this.assets = comfyPage.assets
  }

  private requireWs(): WebSocketRoute {
    if (!this.ws) {
      throw new Error(
        'ExecutionHelper was constructed without a WebSocketRoute; ' +
          'pass `ws` to use methods that send WS frames.'
      )
    }
    return this.ws
  }

  /** Queues the active workflow against a mocked /api/prompt and returns its job id. */
  async run(options: RunOptions = {}): Promise<string> {
    const jobId = `test-job-${++this.jobCounter}`
    const {
      start = this.ws !== undefined,
      nodeErrors = {},
      onPromptRequest,
      beforePromptResponse
    } = options

    let fulfilled!: () => void
    const prompted = new Promise<void>((r) => {
      fulfilled = r
    })

    await this.page.route(
      PROMPT_ROUTE_PATTERN,
      async (route) => {
        await onPromptRequest?.(route.request().postDataJSON())
        await beforePromptResponse?.(jobId)
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            prompt_id: jobId,
            node_errors: nodeErrors
          })
        })
        fulfilled()
      },
      { times: 1 }
    )

    await this.command.executeCommand('Comfy.QueuePrompt')
    await prompted
    if (start) this.executionStart(jobId)

    return jobId
  }

  async mockValidationFailure(
    nodeErrors: Record<string, NodeError>
  ): Promise<void> {
    const response: PromptFailureResponse = {
      node_errors: nodeErrors,
      error: {
        type: 'prompt_outputs_failed_validation',
        message: 'Prompt outputs failed validation',
        details: ''
      }
    }

    await this.page.route(
      PROMPT_ROUTE_PATTERN,
      async (route) => {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify(response)
        })
      },
      { times: 1 }
    )
  }

  /** Send a binary `b_preview_with_metadata` WS message carrying `png`, a 1x1 red frame by default. */
  latentPreview(jobId: string, nodeId: string, png = RED_PIXEL_PNG): void {
    const metadata = JSON.stringify({
      node_id: nodeId,
      display_node_id: nodeId,
      parent_node_id: nodeId,
      real_node_id: nodeId,
      prompt_id: jobId,
      image_type: 'image/png'
    })
    const metadataBytes = new TextEncoder().encode(metadata)

    const buf = new ArrayBuffer(8 + metadataBytes.length + png.length)
    const view = new DataView(buf)
    view.setUint32(0, PREVIEW_IMAGE_WITH_METADATA)
    view.setUint32(4, metadataBytes.length)
    new Uint8Array(buf, 8, metadataBytes.length).set(metadataBytes)
    new Uint8Array(buf, 8 + metadataBytes.length).set(png)

    this.requireWs().send(Buffer.from(buf))
  }

  /** Send a binary `progress_text` WS message (type 3) in the prompt-id layout. */
  progressText(jobId: string, nodeId: string, text: string): void {
    const prompt = Buffer.from(jobId, 'utf8')
    const id = Buffer.from(nodeId, 'utf8')
    const body = Buffer.from(text, 'utf8')
    const frame = Buffer.alloc(12 + prompt.length + id.length + body.length)
    let offset = frame.writeUInt32BE(3, 0)
    offset = frame.writeUInt32BE(prompt.length, offset)
    offset += prompt.copy(frame, offset)
    offset = frame.writeUInt32BE(id.length, offset)
    offset += id.copy(frame, offset)
    body.copy(frame, offset)
    this.requireWs().send(frame)
  }

  /** Send `execution_start` WS event. */
  executionStart(jobId: string): void {
    this.requireWs().send(
      JSON.stringify({
        type: 'execution_start',
        data: { prompt_id: jobId, timestamp: Date.now() }
      })
    )
  }

  /** Send `executing` WS event to signal which node is currently running. */
  executing(jobId: string, nodeId: string | null): void {
    this.requireWs().send(
      JSON.stringify({
        type: 'executing',
        data: { prompt_id: jobId, node: nodeId }
      })
    )
  }

  /** Send `executed` WS event with node output. */
  executed(
    jobId: string,
    nodeId: string,
    output: Record<string, unknown> | null | undefined
  ): void {
    this.requireWs().send(
      JSON.stringify({
        type: 'executed',
        data: {
          prompt_id: jobId,
          node: nodeId,
          display_node: nodeId,
          output
        }
      })
    )
  }

  /** Send `execution_success` WS event. */
  executionSuccess(jobId: string): void {
    this.requireWs().send(
      JSON.stringify({
        type: 'execution_success',
        data: { prompt_id: jobId, timestamp: Date.now() }
      })
    )
  }

  /** Send `execution_error` WS event. */
  executionError(jobId: string, nodeId: string, message: string): void {
    this.requireWs().send(
      JSON.stringify({
        type: 'execution_error',
        data: {
          prompt_id: jobId,
          timestamp: Date.now(),
          node_id: nodeId,
          node_type: 'Unknown',
          exception_message: message,
          exception_type: 'RuntimeError',
          traceback: []
        }
      })
    )
  }

  /** Send `execution_error` WS event carrying cloud validation node errors. */
  validationError(
    jobId: string,
    nodeId: string,
    nodeErrors: Record<string, NodeError>
  ): void {
    this.requireWs().send(
      JSON.stringify({
        type: 'execution_error',
        data: {
          prompt_id: jobId,
          timestamp: Date.now(),
          node_id: nodeId,
          node_type: 'Unknown',
          exception_message: JSON.stringify({ node_errors: nodeErrors }),
          exception_type: 'prompt_outputs_failed_validation',
          traceback: []
        }
      })
    )
  }

  promptRejectedAtValidation(
    jobId: string,
    nodeId: string,
    summary: string,
    nodeErrors: Record<string, PromptOutputsSkippedNodeError>
  ): void {
    this.requireWs().send(
      JSON.stringify({
        type: 'execution_error',
        data: {
          prompt_id: jobId,
          timestamp: Date.now(),
          node_id: nodeId,
          node_type: nodeErrors[nodeId].class_type,
          executed: [],
          exception_message: summary,
          exception_type: 'ValidationError',
          traceback: [],
          node_errors: nodeErrors
        }
      } satisfies CloudExecutionErrorFrame)
    )
  }

  /** Send `prompt_outputs_skipped` WS event for outputs Cloud skipped. */
  outputsSkipped(
    jobId: string,
    nodeErrors: Record<string, PromptOutputsSkippedNodeError>
  ): void {
    this.requireWs().send(
      JSON.stringify({
        type: 'prompt_outputs_skipped',
        data: { prompt_id: jobId, node_errors: nodeErrors }
      } satisfies PromptOutputsSkippedFrame)
    )
  }

  /** Send `execution_interrupted` WS event (user-initiated stop). */
  executionInterrupted(jobId: string, nodeId: string): void {
    this.requireWs().send(
      JSON.stringify({
        type: 'execution_interrupted',
        data: {
          prompt_id: jobId,
          timestamp: Date.now(),
          node_id: nodeId,
          node_type: 'Unknown',
          executed: []
        }
      })
    )
  }

  /** Send a binary `progress_text` WS message (type 3) without a job id. */
  progressText(nodeId: string, text: string): void {
    const id = Buffer.from(nodeId, 'utf8')
    const body = Buffer.from(text, 'utf8')
    const frame = Buffer.alloc(8 + id.length + body.length)
    frame.writeUInt32BE(3, 0)
    frame.writeUInt32BE(id.length, 4)
    id.copy(frame, 8)
    body.copy(frame, 8 + id.length)
    this.requireWs().send(frame)
  }

  /** Send `progress` WS event. */
  progress(jobId: string, nodeId: string, value: number, max: number): void {
    this.requireWs().send(
      JSON.stringify({
        type: 'progress',
        data: { prompt_id: jobId, node: nodeId, value, max }
      })
    )
  }

  /**
   * Put a single node into the `running` state at the given step progress,
   * emitting both the `progress_state` and `progress` events the backend sends.
   */
  nodeRunning(jobId: string, nodeId: string, value: number, max: number): void {
    const state: NodeProgressState = {
      node_id: nodeId,
      display_node_id: nodeId,
      real_node_id: nodeId,
      prompt_id: jobId,
      state: 'running',
      value,
      max
    }
    this.progressState(jobId, { [nodeId]: state })
    this.progress(jobId, nodeId, value, max)
  }

  /** Send `progress_state` WS event with per-node execution state. */
  progressState(jobId: string, nodes: Record<string, NodeProgressState>): void {
    this.requireWs().send(
      JSON.stringify({
        type: 'progress_state',
        data: { prompt_id: jobId, nodes }
      })
    )
  }

  /**
   * Complete a job by adding it to mock history, sending execution_success,
   * and triggering a history refresh via a status event.
   *
   * Requires an {@link AssetsHelper} to be passed in the constructor.
   */
  async completeWithHistory(
    jobId: string,
    previewOutput: NonNullable<RawJobListItem['preview_output']>
  ): Promise<void> {
    this.completedJobs.push(
      createMockJob({
        id: jobId,
        preview_output: previewOutput
      })
    )

    await this.assets.mockOutputHistory(this.completedJobs)
    this.executionSuccess(jobId)
    // Trigger queue/history refresh
    this.status(0)
  }

  /** Send `status` WS event to update queue count. */
  status(queueRemaining: number): void {
    this.requireWs().send(
      JSON.stringify({
        type: 'status',
        data: { status: { exec_info: { queue_remaining: queueRemaining } } }
      })
    )
  }
}
