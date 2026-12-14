import { createPackIdentities } from '@/platform/nodeApi/packIdentity'
import type { PackIdentity, PackLookup } from '@/platform/nodeApi/packIdentity'
import { invalidArgument } from '@/platform/nodeApi/shared/invalidArgument'
import { getNodeSource } from '@/types/nodeSource'
import type { ServedPack } from '@/platform/nodeApi/shared/versionHost'
import type { PackHandle } from './types'

export interface IssuedPack {
  readonly packId: PackHandle
  /** True if the backend verified the pack; a verified pack stamps its nodes. */
  readonly verified: boolean
  /** The name the editor shows for the pack, from its folder as the node source badge shows it. */
  readonly displayName: string
}

export interface Packs {
  /** The backend's verified packs, or `undefined` when it gave none (an older backend). A folder the list names ambiguously loads unverified. */
  provide(served: readonly ServedPack[] | undefined): void
  /** The pack of the module whose `import.meta` is `meta`, from the list `provide` gave; never throws. */
  identify(meta: unknown): PackLookup
  registerPack(meta: unknown): PackHandle
  /** What the host knows of `packId` if `registerPack` issued it; a `TypeError` naming `member` otherwise. */
  checked(member: string, packId: unknown): IssuedPack
}

/** The node properties that name a node's pack, which the host sets and packs may not change. */
export const PACK_PROPERTIES: ReadonlySet<string> = new Set([
  'cnr_id',
  'aux_id',
  'ver'
])

export function refusePackProperty(member: string, name: string): void {
  if (PACK_PROPERTIES.has(name)) {
    throw invalidArgument(
      member,
      `a property other than ${[...PACK_PROPERTIES].join(', ')}`,
      name
    )
  }
}

function shownName(segment: string): string {
  return getNodeSource(`custom_nodes.${segment}`).displayText
}

export function createPacks(extensionsUrl: () => string): Packs {
  const identities = createPackIdentities(extensionsUrl)
  const issuedPacks = new WeakMap<object, IssuedPack>()
  const byIdentity = new Map<string, PackHandle>()

  function issue(pack: PackIdentity): PackHandle {
    const key = JSON.stringify([pack.id, pack.version ?? null])
    const known = byIdentity.get(key)
    if (known) return known
    const packId: PackHandle = Object.freeze({
      id: pack.id,
      version: pack.version
    })
    issuedPacks.set(packId, {
      packId,
      verified: pack.verified,
      displayName: shownName(pack.segment)
    })
    byIdentity.set(key, packId)
    return packId
  }

  return {
    provide: identities.provide,
    identify: identities.identify,
    registerPack(meta) {
      const found = identities.identify(meta)
      if (!found.ok) {
        throw invalidArgument('registerPack', found.needed, found.received)
      }
      return issue(found.pack)
    },
    checked(member, packId) {
      const known =
        typeof packId === 'object' && packId !== null
          ? issuedPacks.get(packId)
          : undefined
      if (!known) {
        throw invalidArgument(
          member,
          'the PackId comfy.registerPack gave',
          packId
        )
      }
      return known
    }
  }
}
