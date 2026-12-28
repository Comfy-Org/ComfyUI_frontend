import { readonly, shallowRef } from 'vue'

const editorWorkspaceId = shallowRef<string | null>(null)

/** The workspace whose billing address editor the Billing tab currently offers, or null when none is on screen. */
export const billingAddressEditorWorkspaceId = readonly(editorWorkspaceId)

/** Records which workspace's billing address editor is on screen. */
export function setBillingAddressEditorWorkspace(workspaceId: string | null) {
  editorWorkspaceId.value = workspaceId
}
