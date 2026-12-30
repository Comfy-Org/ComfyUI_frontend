import type { PreviewBlock } from '@/core/graph/preview/previewRegistry'

export const previewBlockMessages = {
  formatSyntax: 'g.textPreviewBlock.formatSyntax',
  formatValue: 'g.textPreviewBlock.formatValue',
  regexPattern: 'g.textPreviewBlock.regexPattern',
  regexCaseFolding: 'g.textPreviewBlock.regexCaseFolding',
  regexExtractMode: 'g.textPreviewBlock.regexExtractMode',
  regexReplacement: 'g.textPreviewBlock.regexReplacement',
  invalidJson: 'g.textPreviewBlock.invalidJson',
  jsonValue: 'g.textPreviewBlock.jsonValue',
  unicodeCaseConversion: 'g.textPreviewBlock.unicodeCaseConversion',
  pythonSerialization: 'g.textPreviewBlock.pythonSerialization',
  textLimit: 'g.textPreviewBlock.textLimit',
} satisfies Record<PreviewBlock['reason'], string>
