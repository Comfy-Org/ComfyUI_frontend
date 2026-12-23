import { TemplateIncludeOnDistributionEnum } from '@comfyorg/api-client/templateTypes'

export function templateDistributions(
  serverOs: () => string | undefined,
): TemplateIncludeOnDistributionEnum[] {
  switch (__DISTRIBUTION__) {
    case 'cloud':
      return [TemplateIncludeOnDistributionEnum.Cloud]
    case 'localhost':
      return [TemplateIncludeOnDistributionEnum.Local]
    case 'desktop':
    default:
      return [
        TemplateIncludeOnDistributionEnum.Desktop,
        serverOs() === 'darwin'
          ? TemplateIncludeOnDistributionEnum.Mac
          : TemplateIncludeOnDistributionEnum.Windows,
      ]
  }
}
