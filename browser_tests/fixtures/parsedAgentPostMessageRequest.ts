import type { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import type { z } from 'zod'

export type ParsedAgentPostMessageRequest = z.infer<
  typeof zAgentPostMessageRequest
>
