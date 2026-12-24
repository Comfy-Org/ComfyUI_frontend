import { agentSocketPolicy } from '@comfyorg/api-client/agentWsPolicy'
import type { ServerSocketPolicy } from '@comfyorg/api-client/ComfyApi'

import { isAssetSeedFrame } from '@/platform/assets/constants/assetEvents'

export const appSocketPolicy: ServerSocketPolicy = {
  ...agentSocketPolicy,
  isMirroredFrame: (type) =>
    agentSocketPolicy.isMirroredFrame(type) || isAssetSeedFrame(type),
}
