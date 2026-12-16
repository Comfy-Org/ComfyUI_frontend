/**
 * Workflow documents this page stopped following while a tab showed them (a
 * tab switch or a chat switch). The document can move on without the tab, so
 * the tab's canvas may be older than the document until a catch-up for that
 * document has been applied. A send must not hand that canvas to the server
 * as the turn's draft: the server seeds the document from it, which writes the
 * older graph back over everything the tab missed (PM-2041).
 *
 * Page-scoped on purpose: a chat switch rebinds the follower, which clears its
 * own staleness, while the tab keeps showing the old canvas.
 */
const unfollowed = new Set<string>()

export function markDocumentUnfollowed(workflowId: string): void {
  unfollowed.add(workflowId)
}

export function markDocumentCaughtUp(workflowId: string): void {
  unfollowed.delete(workflowId)
}

export function documentMayHaveMissedFrames(workflowId: string): boolean {
  return unfollowed.has(workflowId)
}
