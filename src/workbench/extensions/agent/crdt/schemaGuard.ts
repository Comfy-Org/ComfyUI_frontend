import { SCHEMA_VERSION, readSchemaVersion } from '@comfyorg/comfy-multi-player'
import type * as Y from 'yjs'

import { assert } from '@/base/assert'

export class FollowerSchemaError extends Error {
  constructor(
    readonly found: unknown,
    message: string,
  ) {
    super(message)
    this.name = 'FollowerSchemaError'
  }
}

export function hasReadableSchema(doc: Y.Doc): boolean {
  return readSchemaVersion(doc) === SCHEMA_VERSION
}

export function assertReadableSchema(doc: Y.Doc): void {
  const found = readSchemaVersion(doc)
  if (found === SCHEMA_VERSION) return

  const message =
    `CRDT follower: doc meta.schema_version=${String(found)} is not the ` +
    `v${SCHEMA_VERSION} layout this build reads — refusing to project it ` +
    `(fail-closed, keep-alive invariant KA-11).`

  try {
    assert(
      false,
      'CRDT follower: doc meta.schema_version is not the layout this build reads — refusing to project it (fail-closed, keep-alive invariant KA-11)',
      { found },
    )
  } catch {}
  throw new FollowerSchemaError(found, message)
}
