import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'

type ExecutionStatusKey =
  | 'generating'
  | 'saving'
  | 'loading'
  | 'encoding'
  | 'decoding'
  | 'processing'
  | 'resizing'
  | 'generatingVideo'
  | 'processingVideo'
  | 'training'

const statusByUnconventionalNodeType: Record<string, ExecutionStatusKey> = {
  'Video Slice': 'processingVideo',
  GetVideoComponents: 'processingVideo',
  CreateVideo: 'processingVideo',

  TrainLoraNode: 'training',
}

function pascalId(...ids: string[]): RegExp {
  return new RegExp('(?:' + ids.join('|') + ')(?![a-z])')
}

const identifierRules: [RegExp, ExecutionStatusKey][] = [
  [pascalId('Save', 'Preview'), 'saving'],
  [pascalId('Load', 'Loader'), 'loading'],
  [pascalId('Encode'), 'encoding'],
  [pascalId('Decode'), 'decoding'],
  [pascalId('Compile', 'Conditioning', 'Merge'), 'processing'],
  [pascalId('Upscale', 'Resize'), 'resizing'],
  [pascalId('ToVideo'), 'generatingVideo'],
  [pascalId('Sampler'), 'generating'],
]

export function getExecutionStatusMessage(
  t: (key: string) => string,
  nodeType: string,
  nodeDef?: ComfyNodeDefImpl | null,
  properties?: Record<string, unknown>,
): string | null {
  const customMessage = properties?.['Execution Message']
  if (typeof customMessage === 'string' && customMessage.trim()) {
    return customMessage.trim()
  }

  if (nodeType in statusByUnconventionalNodeType)
    return t(`execution.${statusByUnconventionalNodeType[nodeType]}`)

  for (const [pattern, key] of identifierRules) {
    if (pattern.test(nodeType)) return t(`execution.${key}`)
  }

  if (nodeDef?.api_node) return t('execution.processing')

  return null
}
