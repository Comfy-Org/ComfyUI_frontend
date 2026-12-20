import { t } from '@/i18n'
import { CUSTOM_DEPLOYMENT_BRIEF } from '@/platform/workspace/customDeploymentBrief'
import { platformSurfaceLink } from '@/platform/workspace/utils/platformLink'
import type { PlatformLinkSurface } from '@/platform/workspace/utils/platformLink'

export interface MissingItemsRow {
  label: string
  name: string
  more?: string
  others?: string
}

interface BriefWorkflow {
  fileName: string
  serialize: () => string | null
}

export interface CustomDeploymentPitch {
  title: string
  body?: string
  points: readonly string[]
  platformLabel: string
  brief: string
  workflow?: BriefWorkflow
  missing?: readonly MissingItemsRow[]
}

export function customDeploymentCreateUrl(
  surface: PlatformLinkSurface,
): string {
  return platformSurfaceLink('/profile/builds', surface)
}

export function customDeploymentPitch(): CustomDeploymentPitch {
  return {
    title: t('deploymentSwitcher.customDeployment.title'),
    body: t('deploymentSwitcher.customDeployment.body'),
    points: [
      t('deploymentSwitcher.customDeployment.pointNodes'),
      t('deploymentSwitcher.customDeployment.pointGpu'),
      t('deploymentSwitcher.customDeployment.pointApi'),
    ],
    platformLabel: t('deploymentSwitcher.customDeployment.createOnPlatform'),
    brief: CUSTOM_DEPLOYMENT_BRIEF,
  }
}
