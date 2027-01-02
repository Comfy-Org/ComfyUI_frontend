import { describe, expect, it } from 'vitest'

import { DEPLOY_VIDEO_SOURCES } from '@/platform/workflow/deploy/constants'
import { CUSTOM_DEPLOYMENT_BRIEF } from '@/platform/workspace/customDeploymentBrief'
import { issuesToastBuildOfferButton } from '@/platform/workspace/issuesToastBuildOfferButton'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import { NEW_DEPLOYMENT_FOR_WORKFLOW } from '@/platform/workspace/platformFrame/platformFrameWaysIn'
import { useDialogStore } from '@/stores/dialogStore'

import {
  openCreateCustomDeploymentDialog,
  openDeployCustomNodesDialog,
  openWorkflowNeedsDeploymentDialog,
} from './openCustomDeploymentDialog'

const WORKFLOW_DIALOG_KEY = 'global-workflow-needs-deployment'

function workflowDialog() {
  return useDialogStore().dialogStack.find(
    (entry) => entry.key === WORKFLOW_DIALOG_KEY,
  )
}

async function returnFocusAfterClosing(
  entry?: Parameters<typeof openWorkflowNeedsDeploymentDialog>[0],
) {
  expect(await openWorkflowNeedsDeploymentDialog(entry)).toBe(true)
  const returnFocusTo = workflowDialog()?.dialogComponentProps.returnFocusTo
  useDialogStore().closeDialog({ key: WORKFLOW_DIALOG_KEY })
  return returnFocusTo
}

describe('custom deployment dialogs', () => {
  it.for([
    {
      open: openCreateCustomDeploymentDialog,
      key: 'global-create-custom-deployment',
      title: 'Create a Custom Build',
      firstPoint: "Use custom nodes and models that aren't on Comfy Cloud",
      platformLabel: 'Create on Platform',
    },
    {
      open: openDeployCustomNodesDialog,
      key: 'global-deploy-custom-nodes',
      title: 'Deploy Custom Nodes on Comfy Cloud',
      firstPoint: 'Deploy the custom or private node packs your workflows need',
      platformLabel: 'Deploy on Platform',
    },
  ])(
    'opens $key with its own pitch, the video and the custom deployment brief',
    async ({ open, key, title, firstPoint, platformLabel }) => {
      await open()

      const dialog = useDialogStore().dialogStack.find(
        (entry) => entry.key === key,
      )
      expect(dialog?.contentProps).toMatchObject({
        pitch: {
          title,
          points: [
            firstPoint,
            'Work in ComfyUI on the GPU you choose',
            'Call it from your product as an autoscaling API',
          ],
          platformLabel,
          brief: CUSTOM_DEPLOYMENT_BRIEF,
        },
        videoSources: DEPLOY_VIDEO_SOURCES,
      })
    },
  )

  it('marks Get started in Extensions as the overview dialog way in', async () => {
    await openDeployCustomNodesDialog(NEW_DEPLOYMENT_FOR_WORKFLOW)

    const dialog = useDialogStore().dialogStack.find(
      (entry) => entry.key === 'global-deploy-custom-nodes',
    )
    expect(dialog?.contentProps).toMatchObject({
      frameRequest: NEW_DEPLOYMENT_FOR_WORKFLOW,
      frameEntry: 'overview_dialog',
    })
  })

  describe('focus when the workflow deployment dialog closes', () => {
    it('goes to the issues toast offer when the dialog opened on its own', async () => {
      const toastButton = document.createElement('button')
      issuesToastBuildOfferButton.value = toastButton

      const returnFocusTo = await returnFocusAfterClosing()

      expect(returnFocusTo?.()).toBe(toastButton)
    })

    it('stays with the Platform frame once it is shown', async () => {
      issuesToastBuildOfferButton.value = document.createElement('button')
      const returnFocusTo = await returnFocusAfterClosing()

      const frames = usePlatformFrameStore()
      frames.session = { id: 1 } as typeof frames.session

      expect(returnFocusTo?.()).toBeNull()
    })

    it('goes back to a text field the user was typing in when it opened', async () => {
      issuesToastBuildOfferButton.value = document.createElement('button')
      const prompt = document.createElement('textarea')
      document.body.append(prompt)
      prompt.focus()

      const returnFocusTo = await returnFocusAfterClosing()

      expect(returnFocusTo?.()).toBeNull()
      prompt.remove()
    })

    it.for(['issues_toast', 'errors_panel'] as const)(
      'goes back to its opener when opened from %s',
      async (entry) => {
        issuesToastBuildOfferButton.value = document.createElement('button')

        const returnFocusTo = await returnFocusAfterClosing(entry)

        expect(returnFocusTo).toBeUndefined()
      },
    )
  })
})
