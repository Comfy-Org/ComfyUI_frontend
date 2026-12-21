import {
  leaveForSignUp,
  onSignedOutPreviewBlocked,
  signedOutPreviewShareId,
} from '@/platform/cloud/signedOutPreview/signedOutPreview'
import SignUpToContinueDialogContent from '@/platform/cloud/signedOutPreview/SignUpToContinueDialogContent.vue'
import { useDialogService } from '@/services/dialogService'
import { useDialogStore } from '@/stores/dialogStore'

const DIALOG_KEY = 'signed-out-sign-up'

function showSignUpToContinueDialog() {
  const dialogStore = useDialogStore()
  if (dialogStore.isDialogOpen(DIALOG_KEY)) return
  useDialogService().showLayoutDialog({
    key: DIALOG_KEY,
    component: SignUpToContinueDialogContent,
    props: {
      onClose: () => dialogStore.closeDialog({ key: DIALOG_KEY }),
      onSignUp: leaveForSignUp,
    },
  })
}

export function blockForSignUp(): boolean {
  if (!signedOutPreviewShareId()) return false
  showSignUpToContinueDialog()
  return true
}

onSignedOutPreviewBlocked(blockForSignUp)
