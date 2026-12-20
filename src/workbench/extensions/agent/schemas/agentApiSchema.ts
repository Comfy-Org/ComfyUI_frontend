import {
  zAgentAdmissionError,
  zAgentAnswerAccepted,
  zAgentAskKind,
  zAgentAskResolvedData,
  zAgentAttachmentRejected,
  zAgentCancelAccepted,
  zAgentError as zGeneratedAgentError,
  zAgentExtensionChangedData as zGeneratedAgentExtensionChangedData,
  zAgentIdentity as zGeneratedAgentIdentity,
  zAgentMessage as zGeneratedAgentMessage,
  zAgentPendingAskBase,
  zAgentRunMode as zGeneratedAgentRunMode,
  zAgentThreadListResponse as zGeneratedAgentThreadListResponse,
  zAgentToolCallData as zGeneratedAgentToolCallData,
  zAgentThinkingEntry,
  zAgentTurnAccepted as zGeneratedAgentTurnAccepted,
  zAgentTurnUsage as zGeneratedAgentTurnUsage,
  zToolCallSummary,
  zWorkflowListResponse,
} from '@comfyorg/ingest-types/zod'
import type {
  AgentAnswerAccepted,
  AgentAskKind,
  AgentCancelAccepted,
  AgentRunMode as AgentRunModePreference,
  AgentThreadSummary,
  AgentTurnAccepted as GeneratedAgentTurnAccepted,
} from '@comfyorg/ingest-types'
import { z } from 'zod'

import { isNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'

export { zAgentAdmissionError, zAgentCancelAccepted }
export type {
  AgentAnswerAccepted,
  AgentCancelAccepted,
  AgentRunModePreference,
  AgentThreadSummary,
}

export const zAgentAnswerReceipt = zAgentAnswerAccepted.partial({
  selected: true,
})
export type AgentAnswerReceipt = z.infer<typeof zAgentAnswerReceipt>

const zTurnId = z.string().brand<'TurnId'>()
export type TurnId = z.infer<typeof zTurnId>
export const toTurnId = (value: string): TurnId => zTurnId.parse(value)

export const zAgentTurnAccepted = zGeneratedAgentTurnAccepted
  .extend({
    workflow_id: z.string().optional(),
    model_selection: z
      .record(z.string(), z.unknown())
      .nullish()
      .catch(undefined),
  })
  .passthrough()
export type AgentTurnReceipt = z.infer<typeof zAgentTurnAccepted>
export type AgentTurnAccepted = GeneratedAgentTurnAccepted & {
  workflow_id?: string
}

export const RENDERED_ASK_KINDS = [
  'run_approval',
  'ask_user',
  'delete_approval',
  'paused',
] as const satisfies readonly AgentAskKind[]
export type RenderedAskKind = (typeof RENDERED_ASK_KINDS)[number]

const zTolerantPendingAsk = zAgentPendingAskBase.extend({
  kind: zAgentAskKind.or(z.literal('unknown')).catch('unknown'),
  context: z.unknown().optional(),
})

export const zAgentRunMode = zGeneratedAgentRunMode.superRefine(
  ({ mode, credit_limit }, ctx) => {
    if (
      mode === 'auto_limited' &&
      (credit_limit === null ||
        !Number.isInteger(credit_limit) ||
        credit_limit <= 0)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['credit_limit'],
        message: 'auto_limited requires a positive credit limit',
      })
    }
    if (mode !== 'auto_limited' && credit_limit !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['credit_limit'],
        message: 'credit limit is only valid for auto_limited',
      })
    }
  },
)
export type AgentRunModeValue = AgentRunModePreference['mode']

const SKILL_NAME_MAX = 256

const zSkillName = z
  .string()
  .transform((skill) => Array.from(skill).slice(0, SKILL_NAME_MAX).join(''))
  .nullish()

const zDownloadName = zGeneratedAgentToolCallData.shape.download
  .refine((name) => name === undefined || !/\p{Cc}/u.test(name))
  .catch(undefined)

export const zPersistedToolCallSummary = zToolCallSummary.extend({
  id: z.string(),
  tool_call_id: z.string().nullish(),
  status: z.string().nullish(),
  duration_ms: z
    .custom<number>((val) => typeof val === 'number' && !Number.isNaN(val))
    .nullish(),
  skill: zSkillName,
  compare_pairs: zToolCallSummary.shape.compare_pairs.catch(undefined),
})
export type PersistedToolCallSummary = z.infer<typeof zPersistedToolCallSummary>

export const zPersistedThinkingEntry = zAgentThinkingEntry
  .pick({ text: true, truncated: true })
  .extend({ tool_call_id: z.string().nullish() })
export type PersistedThinkingEntry = z.infer<typeof zPersistedThinkingEntry>

const zAgentMessageContent = z
  .object({
    tool_calls: z.unknown().optional(),
  })
  .passthrough()

export const zAgentMessage = zGeneratedAgentMessage
  .extend({
    content: zAgentMessageContent.optional(),
    pending_ask: zTolerantPendingAsk.optional(),
  })
  .passthrough()

export const zAgentMessages = z.array(zAgentMessage)
export type AgentMessages = z.infer<typeof zAgentMessages>

export const zAgentThreads = zGeneratedAgentThreadListResponse.passthrough()

export const zCloudWorkflowIndex = zWorkflowListResponse
  .pick({ pagination: true })
  .extend({
    data: z.array(
      z.object({ id: z.string(), name: z.string().optional() }).passthrough(),
    ),
  })
export type CloudWorkflowEntry = z.infer<
  typeof zCloudWorkflowIndex
>['data'][number]

export const zAgentError = z.union([zGeneratedAgentError, zAgentAdmissionError])

export const zAttachmentRejection = zAgentAttachmentRejected.pick({
  rejected: true,
  rejected_count: true,
  type: true,
})

export const zAgentErrorCode = zGeneratedAgentError
  .pick({ code: true })
  .required()

export const zLoopbackOnlyRefusal = zGeneratedAgentError
  .extend({
    error: z.string().trim().min(1),
    code: z.literal('agent_loopback_only'),
  })
  .passthrough()

export const zDisownedWorkflowError = z.object({
  error: z.literal('workflow not found or access denied'),
})

export const zCredentialNotOwnerError = z.object({
  code: z.literal('credential_not_owner'),
})

export const zTurnInProgressError = z
  .object({
    type: z.literal('TURN_IN_PROGRESS'),
    active_message_id: z.string().optional(),
    turn_id: z.string().optional(),
  })
  .passthrough()

const zAgentThinkingData = z
  .object({
    delta: z.string(),
    message_id: z.string(),
    thread_id: z.string(),
    tool_call_id: z.string().optional().catch(undefined),
  })
  .passthrough()

const zAgentToolCallData = zGeneratedAgentToolCallData
  .extend({
    skill: zSkillName,
    download: zDownloadName,
    download_bytes:
      zGeneratedAgentToolCallData.shape.download_bytes.catch(undefined),
    download_total_bytes:
      zGeneratedAgentToolCallData.shape.download_total_bytes.catch(undefined),
    args: z.never().optional(),
    compare_pairs:
      zGeneratedAgentToolCallData.shape.compare_pairs.catch(undefined),
    workflow_id: zGeneratedAgentToolCallData.shape.workflow_id.catch(undefined),
    op_ids: zGeneratedAgentToolCallData.shape.op_ids.catch(undefined),
    doc_seq: zGeneratedAgentToolCallData.shape.doc_seq.catch(undefined),
    doc_lineage_seq:
      zGeneratedAgentToolCallData.shape.doc_lineage_seq.catch(undefined),
    job_id: z
      .string()
      .min(1)
      .max(128)
      .refine(
        (value) =>
          !value.includes('\u0000') &&
          !value.includes('\n') &&
          !value.includes('\r') &&
          !value.includes('\t'),
      )
      .optional()
      .catch(undefined),
    job_workflow_id: z.string().min(1).optional().catch(undefined),
  })
  .passthrough()

const zAgentMessageDeltaData = z
  .object({
    delta: z.string(),
    message_id: z.string(),
    thread_id: z.string(),
  })
  .passthrough()

const zAgentMessageDraftData = z
  .object({
    text: z.string(),
    message_id: z.string(),
    thread_id: z.string(),
  })
  .passthrough()

const zAgentToolCallDraftData = z
  .object({
    tool_call_id: z.string(),
    tool_name: z.string(),
    message_id: z.string(),
    thread_id: z.string(),
  })
  .passthrough()

const zAgentUsage = z
  .object({
    input_tokens: z.number().nullish(),
    output_tokens: z.number().nullish(),
    total_tokens: z.number().nullish(),
    cache_read_input_tokens: z.number().nullish(),
    cache_creation_input_tokens: z.number().nullish(),
    charge_micro_usd: zGeneratedAgentTurnUsage.shape.charge_micro_usd,
  })
  .passthrough()

const zAgentMessageDoneData = z
  .object({
    message_id: z.string(),
    thread_id: z.string(),
    usage: zAgentUsage.nullish().catch(undefined),
  })
  .passthrough()

const zAgentActiveTabData = z
  .object({
    workflow_id: z.string(),
    node_locator_id: z
      .string()
      .max(256)
      .refine((value): boolean => isNodeLocatorId(value))
      .optional(),
    name: z.string().optional(),
    thread_id: z.string().optional(),
    message_id: z.string().optional(),
  })
  .passthrough()
export type AgentActiveTabData = z.infer<typeof zAgentActiveTabData>

const zAgentThinkingEvent = z.object({
  type: z.literal('agent_thinking'),
  data: zAgentThinkingData,
})

const zAgentToolCallEvent = z.object({
  type: z.literal('agent_tool_call'),
  data: zAgentToolCallData,
})

const zAgentMessageDeltaEvent = z.object({
  type: z.literal('agent_message_delta'),
  data: zAgentMessageDeltaData,
})

const zAgentMessageDraftEvent = z.object({
  type: z.literal('agent_message_draft'),
  data: zAgentMessageDraftData,
})

const zAgentThinkingDraftEvent = z.object({
  type: z.literal('agent_thinking_draft'),
  data: zAgentMessageDraftData,
})

const zAgentToolCallDraftEvent = z.object({
  type: z.literal('agent_tool_call_draft'),
  data: zAgentToolCallDraftData,
})

const zAgentMessageDoneEvent = z.object({
  type: z.literal('agent_message_done'),
  data: zAgentMessageDoneData,
})

const zAgentActiveTabEvent = z.object({
  type: z.literal('agent_active_tab'),
  data: zAgentActiveTabData,
})

const zAgentAskEvent = z.object({
  type: z.literal('agent_ask'),
  data: zTolerantPendingAsk.extend({ thread_id: z.string() }),
})

const zAgentAskResolvedEvent = z.object({
  type: z.literal('agent_ask_resolved'),
  data: zAgentAskResolvedData,
})

const zAgentExtensionChangedEvent = z.object({
  type: z.literal('agent_extension_changed'),
  data: zGeneratedAgentExtensionChangedData
    .extend({
      pack: zGeneratedAgentExtensionChangedData.shape.pack
        .max(256)
        .refine((pack) => !/[\p{Cc}\p{Cf}]/u.test(pack)),
    })
    .passthrough(),
})

const zAgentTurnStatusData = z
  .object({
    phase: z.enum(['wait', 'pause', 'fail']),
    reason: z.string(),
    position: z.number().int().min(0),
    wait_seconds: z.number().int().min(0),
    limit: z.number().int().positive().optional(),
    thread_id: z.string(),
    message_id: z.string(),
  })
  .passthrough()

const zAgentTurnStatusEvent = z.object({
  type: z.literal('agent_turn_status'),
  data: zAgentTurnStatusData,
})

export const zAgentWsEvent = z.discriminatedUnion('type', [
  zAgentThinkingEvent,
  zAgentToolCallEvent,
  zAgentMessageDeltaEvent,
  zAgentMessageDraftEvent,
  zAgentThinkingDraftEvent,
  zAgentToolCallDraftEvent,
  zAgentMessageDoneEvent,
  zAgentActiveTabEvent,
  zAgentAskEvent,
  zAgentAskResolvedEvent,
  zAgentExtensionChangedEvent,
  zAgentTurnStatusEvent,
])
export type AgentWsEvent = z.infer<typeof zAgentWsEvent>

const AGENT_WS_EVENT_TYPES: ReadonlySet<AgentWsEvent['type']> = new Set(
  zAgentWsEvent.options.map((option) => option.shape.type.value),
)

export function isAgentEvent(type: string): type is AgentWsEvent['type'] {
  return AGENT_WS_EVENT_TYPES.has(type as AgentWsEvent['type'])
}

export function parseAgentWsEvent(
  value: unknown,
): z.ZodSafeParseResult<AgentWsEvent> {
  return zAgentWsEvent.safeParse(value)
}

export const zAgentIdentity = zGeneratedAgentIdentity.extend({
  user_id: z.string().min(1),
})
