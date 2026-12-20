export type {
  GetFeaturesResponse,
  GetModelsInFolderResponse,
  PromptRequest,
  PromptResponse,
} from './generated'
export { zGetModelsInFolderResponse } from './generated/zod.gen'

import type { GetFeaturesResponse, PromptRequest } from './generated'

type StringMap<T extends Record<string, string>> = T

export type PromptWorkflowMetadata = StringMap<
  NonNullable<PromptRequest['workflow_metadata']>
>

export type ComfyAgentFeature = NonNullable<GetFeaturesResponse['agent']>
