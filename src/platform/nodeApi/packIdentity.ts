import { zNodePackMetadata } from '@comfyorg/graph-model/workflowSchema'

import { isNodeCanonicalField } from '@/lib/litegraph/src/extensionPersistence'

import type { ServedPack } from './shared/versionHost'
import { reportWarning } from './shared/reportWarning'

/** The pack a module belongs to: its served folder, and the identity the backend gave that folder or `folder:<segment>`. */
export interface PackIdentity {
  readonly segment: string
  readonly id: string
  readonly version: string | undefined
  readonly verified: boolean
}

/** What a pack lookup needed, and what it was given instead. */
interface PackRefusal {
  readonly ok: false
  readonly needed: string
  readonly received: unknown
}

export type PackLookup =
  | { readonly ok: true; readonly pack: PackIdentity }
  | PackRefusal

interface PackIdentities {
  /** The backend's verified packs, or `undefined` when it gave none. A folder the list names ambiguously loads unverified. */
  provide(served: readonly ServedPack[] | undefined): void
  /** The pack of the module whose `import.meta` is `meta`; never throws. */
  identify(meta: unknown): PackLookup
}

interface ServedFolders {
  readonly records: ReadonlyMap<string, PackIdentity>
  readonly ambiguous: ReadonlySet<string>
}

const META_NEEDED = "import.meta, or an object with the module's url"

function refused(needed: string, received: unknown): PackRefusal {
  return { ok: false, needed, received }
}

function isUsableId(id: string): boolean {
  return (
    zNodePackMetadata.shape.cnr_id.safeParse(id).success &&
    !isNodeCanonicalField(id) &&
    id !== 'extensions'
  )
}

function moduleUrl(meta: unknown): unknown {
  if (typeof meta !== 'object' || meta === null) return undefined
  try {
    return Reflect.get(meta, 'url')
  } catch {
    return undefined
  }
}

function decodedSegment(segment: string): string | undefined {
  try {
    return decodeURIComponent(segment)
  } catch {
    return undefined
  }
}

function groupedBy(
  packs: readonly ServedPack[],
  key: (pack: ServedPack) => string,
  value: (pack: ServedPack) => string
): Map<string, string[]> {
  const grouped = new Map<string, string[]>()
  for (const pack of packs) {
    grouped.set(key(pack), [...(grouped.get(key(pack)) ?? []), value(pack)])
  }
  return grouped
}

function ambiguityText(id: string, segments: string[], ids: string[]): string {
  return segments.length > 1
    ? `The backend lists the pack ${id} under the folders ${segments.join(', ')}; they load unverified.`
    : `The backend lists the packs ${ids.join(', ')} under the one folder ${segments.join('')}; it loads unverified.`
}

function verifiedRecord({ segment, id, version }: ServedPack): PackIdentity {
  return Object.freeze({
    segment,
    id,
    version: version ?? undefined,
    verified: true
  })
}

/** Finds the pack of a module from the folder it is served from, under `extensionsUrl()`, and the backend's list of verified packs. */
export function createPackIdentities(
  extensionsUrl: () => string
): PackIdentities {
  let served: ServedFolders | undefined
  const reported = new Set<string>()

  function reportAmbiguous(message: string): void {
    if (reported.has(message)) return
    reported.add(message)
    reportWarning('failure_identifying_node_api_pack', message)
  }

  function servedFolders(packs: readonly ServedPack[]): ServedFolders {
    const segmentsOf = groupedBy(
      packs,
      (pack) => pack.id,
      (pack) => pack.segment
    )
    const idsAt = groupedBy(
      packs,
      (pack) => pack.segment,
      (pack) => pack.id
    )
    const ambiguous = new Set<string>()
    const records = new Map<string, PackIdentity>()
    for (const pack of packs) {
      const segments = segmentsOf.get(pack.id) ?? []
      const ids = idsAt.get(pack.segment) ?? []
      if (segments.length === 1 && ids.length === 1) {
        records.set(pack.segment, verifiedRecord(pack))
        continue
      }
      ambiguous.add(pack.segment)
      reportAmbiguous(ambiguityText(pack.id, segments, ids))
    }
    return { records, ambiguous }
  }

  function segmentOf(url: string): string | PackRefusal {
    const base = new URL(extensionsUrl())
    let module: URL
    try {
      module = new URL(url)
    } catch {
      return refused(META_NEEDED, url)
    }
    const rest = module.pathname.startsWith(base.pathname)
      ? module.pathname.slice(base.pathname.length)
      : ''
    const end = rest.indexOf('/')
    if (module.origin !== base.origin || end <= 0) {
      return refused(`a module under ${base.href}<segment>/`, url)
    }
    return (
      decodedSegment(rest.slice(0, end)) ??
      refused('a module whose folder segment decodes', url)
    )
  }

  function verifiedPack(segment: string): PackLookup {
    const pack = served?.records.get(segment)
    if (!pack) {
      return refused('a module of a pack the backend verified', segment)
    }
    if (!isUsableId(pack.id)) {
      return refused(
        'a pack whose id is a registry id and names no field a node saves',
        pack.id
      )
    }
    return { ok: true, pack }
  }

  function identify(meta: unknown): PackLookup {
    const url = moduleUrl(meta)
    if (typeof url !== 'string') return refused(META_NEEDED, meta)
    const segment = segmentOf(url)
    if (typeof segment !== 'string') return segment
    if (served && !served.ambiguous.has(segment)) return verifiedPack(segment)
    return {
      ok: true,
      pack: Object.freeze({
        segment,
        id: `folder:${segment}`,
        version: undefined,
        verified: false
      })
    }
  }

  return {
    provide(packs) {
      served = packs && servedFolders(packs)
    },
    identify
  }
}
