import type { ServerSocketPolicy } from './ComfyApi'

export const agentSocketPolicy: ServerSocketPolicy = {
  statusFeatures: { agent_status: 'agent' },
  identityFeatures: ['agent'],
  isMirroredFrame: (type) => type.startsWith('agent_'),
}
