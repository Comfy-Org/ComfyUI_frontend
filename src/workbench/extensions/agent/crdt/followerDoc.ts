import * as Y from 'yjs'

/** A Yjs delete set; yjs exports the constructor but not its type. */
export type DeleteSet = ReturnType<typeof Y.createDeleteSet>

const REMOTE_DOC_UPDATE_ORIGIN = Symbol('remote-doc-update')

export class FollowerDoc extends EventTarget {
  readonly doc = new Y.Doc()
  updatesApplied = 0
  private lastDeletions: DeleteSet = Y.createDeleteSet()
  private claimedDeletions: DeleteSet = Y.createDeleteSet()

  /**
   * `Y.applyUpdate` integrates structs as it decodes them, so a malformed
   * frame would leave the doc holding its readable prefix. Decoding the whole
   * frame first makes the apply all-or-nothing.
   */
  applyRemoteUpdate(update: Uint8Array): void {
    Y.decodeUpdate(update)
    // A host update carries the document's whole delete set, so only the
    // transaction's own set says what this update newly deleted.
    let deletions = Y.createDeleteSet()
    const capture = (transaction: Y.Transaction) => {
      if (transaction.origin === REMOTE_DOC_UPDATE_ORIGIN)
        deletions = Y.mergeDeleteSets([deletions, transaction.deleteSet])
    }
    this.doc.on('afterTransaction', capture)
    try {
      Y.applyUpdate(this.doc, update, REMOTE_DOC_UPDATE_ORIGIN)
    } finally {
      this.doc.off('afterTransaction', capture)
    }
    this.lastDeletions = deletions
    this.updatesApplied++
    this.dispatchEvent(
      new CustomEvent('update', {
        detail: { update, updatesApplied: this.updatesApplied },
      }),
    )
  }

  /**
   * Marks what the latest update deleted as deleted by this tab's own ops.
   * Call it for the echo of this tab's own batch only.
   */
  claimLatestDeletions(): void {
    this.claimedDeletions = Y.mergeDeleteSets([
      this.claimedDeletions,
      this.lastDeletions,
    ])
  }

  /** Every deletion {@link claimLatestDeletions} has claimed. */
  get ownDeletions(): DeleteSet {
    return this.claimedDeletions
  }

  stateVector(): Uint8Array {
    return Y.encodeStateVector(this.doc)
  }

  destroy(): void {
    this.doc.destroy()
  }
}
