import type { CustomDeploymentEntry } from '@comfyorg/telemetry/types'
import { nextTick } from 'vue'
import type { Component } from 'vue'

import { useErrorHandling } from '@/composables/useErrorHandling'
import { t } from '@/i18n'
import {
  DEPLOY_VIDEO_POSTER_SRC,
  DEPLOY_VIDEO_SOURCES,
} from '@/platform/workflow/deploy/constants'
import { CUSTOM_DEPLOYMENT_BRIEF } from '@/platform/workspace/customDeploymentBrief'
import { customDeploymentPitch } from '@/platform/workspace/customDeploymentPitch'
import type { CustomDeploymentPitch } from '@/platform/workspace/customDeploymentPitch'
import { issuesToastBuildOfferButton } from '@/platform/workspace/issuesToastBuildOfferButton'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import type { PlatformFrameRequest } from '@/platform/workspace/platformFrame/platformFrameUrl'
import { useDialogStore } from '@/stores/dialogStore'

function cardOf(module: { default?: Component } | undefined): Component {
  if (!module?.default)
    throw new TypeError('Failed to fetch dynamically imported module')
  return module.default
}

/** Lazily opens a headless deployment card; a failed load shows a toast and resolves false. */
export async function openCardDialog(
  key: string,
  load: () => Promise<{ default?: Component } | undefined>,
  props: Record<string, unknown>,
  isStillWanted: () => boolean = () => true,
  returnFocusTo?: () => HTMLElement | null,
): Promise<boolean> {
  const card = await load()
    .then(cardOf)
    .catch((error: unknown) => {
      useErrorHandling().toastErrorHandler(error)
      return null
    })
  if (card === null || !isStillWanted()) return false
  const dialogStore = useDialogStore()
  const hide = () => dialogStore.closeDialog({ key })
  dialogStore.showDialog({
    key,
    component: card,
    props: { ...props, onDone: hide, onDismiss: hide },
    dialogComponentProps: {
      dismissOnPointerDownOutside: true,
      headless: true,
      returnFocusTo,
    },
  })
  return true
}

function openCustomDeploymentDialog(
  key: string,
  pitch: CustomDeploymentPitch,
  frameRequest?: PlatformFrameRequest,
): Promise<boolean> {
  return openCardDialog(
    key,
    () => import('@/platform/workspace/components/CustomDeploymentCard.vue'),
    {
      pitch,
      frameRequest,
      frameEntry: frameRequest ? 'overview_dialog' : undefined,
      videoSources: DEPLOY_VIDEO_SOURCES,
      posterSrc: DEPLOY_VIDEO_POSTER_SRC,
    },
  )
}

/** Opens the Create a custom deployment dialog; false if it could not load. */
export function openCreateCustomDeploymentDialog(): Promise<boolean> {
  return openCustomDeploymentDialog(
    'global-create-custom-deployment',
    customDeploymentPitch(),
  )
}

/** Opens the Extensions dialog on Comfy Cloud; false if it could not load. */
export function openDeployCustomNodesDialog(
  frameRequest?: PlatformFrameRequest,
): Promise<boolean> {
  return openCustomDeploymentDialog(
    'global-deploy-custom-nodes',
    {
      title: t('deploymentSwitcher.deployCustomNodes.title'),
      body: t('deploymentSwitcher.deployCustomNodes.body'),
      points: [
        t('deploymentSwitcher.deployCustomNodes.pointNodes'),
        t('deploymentSwitcher.customDeployment.pointGpu'),
        t('deploymentSwitcher.customDeployment.pointApi'),
      ],
      platformLabel: frameRequest
        ? t('platformFrame.getStarted')
        : t('deployToComfyApi.deployOnPlatform'),
      brief: CUSTOM_DEPLOYMENT_BRIEF,
    },
    frameRequest,
  )
}

const WORKFLOW_NEEDS_DEPLOYMENT_KEY = 'global-workflow-needs-deployment'

function loadWorkflowNeedsDeploymentCard() {
  return import('@/platform/workspace/components/WorkflowNeedsDeploymentCard.vue')
}

/** Preloads the workflow deployment dialog; false if loading fails. */
export function preloadWorkflowNeedsDeploymentDialog(): Promise<boolean> {
  return loadWorkflowNeedsDeploymentCard()
    .then(cardOf)
    .then(
      () => true,
      () => false,
    )
}

/** Whether the workflow deployment dialog is open. */
export function isWorkflowNeedsDeploymentDialogOpen(): boolean {
  return useDialogStore().isDialogOpen(WORKFLOW_NEEDS_DEPLOYMENT_KEY)
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

function isTextField(element: Element | null): element is HTMLElement {
  return (
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement ||
    (element instanceof HTMLInputElement &&
      !NON_TEXT_INPUT_TYPES.has(element.type)) ||
    (element instanceof HTMLElement && element.isContentEditable)
  )
}

function issuesToastBuildOfferUnlessTyping(): () => HTMLElement | null {
  const focusedAtOpen = document.activeElement
  return () => {
    if (isTextField(focusedAtOpen) && focusedAtOpen.isConnected) return null
    if (usePlatformFrameStore().isShown) return null
    return issuesToastBuildOfferButton.value
  }
}

/** Opens the workflow deployment dialog, replacing an earlier one. Opened on its own, it hands focus to the issues toast's offer when it closes. */
export async function openWorkflowNeedsDeploymentDialog(
  entry: CustomDeploymentEntry = 'workflow_dialog',
): Promise<boolean> {
  const dialogStore = useDialogStore()
  if (isWorkflowNeedsDeploymentDialogOpen()) {
    dialogStore.closeDialog({ key: WORKFLOW_NEEDS_DEPLOYMENT_KEY })
    await nextTick()
  }
  return openCardDialog(
    WORKFLOW_NEEDS_DEPLOYMENT_KEY,
    loadWorkflowNeedsDeploymentCard,
    { entry },
    undefined,
    entry === 'workflow_dialog'
      ? issuesToastBuildOfferUnlessTyping()
      : undefined,
  )
}
