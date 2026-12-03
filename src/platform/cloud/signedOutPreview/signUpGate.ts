import SignUpToContinueDialogContent from '@/platform/cloud/signedOutPreview/SignUpToContinueDialogContent.vue'
import {
  onSignedOutPreviewBlocked,
  signUpPath,
  signedOutPreviewShareId
} from '@/platform/cloud/signedOutPreview/signedOutPreview'
import { useDialogService } from '@/services/dialogService'
import { useDialogStore } from '@/stores/dialogStore'

const DIALOG_KEY = 'signed-out-sign-up'

function showSignUpToContinueDialog(shareId: string) {
  const dialogStore = useDialogStore()
  if (dialogStore.isDialogOpen(DIALOG_KEY)) return
  useDialogService().showLayoutDialog({
    key: DIALOG_KEY,
    component: SignUpToContinueDialogContent,
    props: {
      onClose: () => dialogStore.closeDialog({ key: DIALOG_KEY }),
      onSignUp: () => window.location.assign(signUpPath(shareId))
    }
  })
}

export function blockForSignUp(): boolean {
  const shareId = signedOutPreviewShareId()
  if (!shareId) return false
  showSignUpToContinueDialog(shareId)
  return true
}

onSignedOutPreviewBlocked(blockForSignUp)
