import type { IContextMenuValue } from '@/lib/litegraph/src/litegraph'
import { markExtensionMenuSection } from '@/lib/litegraph/src/types/nodeMenu'

import { invalidArgument } from '@/platform/nodeApi/shared/invalidArgument'
import {
  optionalCallback,
  checkedFields
} from '@/platform/nodeApi/v4/checkedFields'
import { callListener } from '@/platform/nodeApi/shared/listeners'
import type { IssuedPack } from '@/platform/nodeApi/v4/packs'
import type {
  NodeHandle,
  NodeMenuItem,
  NodeSubMenuItem
} from '@/platform/nodeApi/v4/types'

type MenuCallbacks = {
  readonly [K in 'label' | 'when' | 'run' | 'items']-?: Extract<
    NodeMenuItem[K],
    (node: NodeHandle) => unknown
  >
}

function menuCallback<K extends keyof MenuCallbacks>(
  field: K,
  value: unknown
): MenuCallbacks[K] | undefined {
  return optionalCallback('addMenuItem', field, value) as
    | MenuCallbacks[K]
    | undefined
}

/** A pack's items show in its own section of the menu, collapsed into one submenu named after the pack when it has more than this many. */
export const PACK_MENU_ITEM_LIMIT = 5

/** A menu item as a pack gave it, checked and copied, with the pack that added it. */
export interface CheckedMenuItem {
  readonly label: NodeMenuItem['label']
  readonly when: ((node: NodeHandle) => unknown) | undefined
  readonly run: MenuCallbacks['run'] | undefined
  readonly items: MenuCallbacks['items'] | undefined
  readonly order: readonly string[]
  readonly pack: IssuedPack
}

const MENU_ITEM_FIELDS = {
  label: true,
  when: true,
  run: true,
  items: true,
  order: true
} satisfies Record<keyof NodeMenuItem, true>

/** Refuses a menu item an untyped caller got wrong, before it is added. */
export function checkedMenuItem(
  item: unknown,
  pack: IssuedPack
): CheckedMenuItem {
  const fields = checkedFields(
    'addMenuItem',
    'a menu item',
    item,
    MENU_ITEM_FIELDS
  )
  const order = checkedOrder(fields.order)
  const label =
    typeof fields.label === 'string'
      ? fields.label
      : menuCallback('label', fields.label)
  const when = menuCallback('when', fields.when)
  const run = menuCallback('run', fields.run)
  const items = menuCallback('items', fields.items)
  if (label === undefined) {
    throw invalidArgument(
      'addMenuItem',
      'a label that is text or a function',
      label
    )
  }
  if ((run === undefined) === (items === undefined)) {
    throw invalidArgument(
      'addMenuItem',
      'either a run or an items function',
      item
    )
  }
  return Object.freeze({ label, when, run, items, order, pack })
}

const DEFAULT_ORDER: readonly string[] = Object.freeze(['0'])
const NUMBER = /^-?\d+(\.\d+)?$/

function checkedOrder(order: unknown): readonly string[] {
  if (order === undefined) return DEFAULT_ORDER
  const segments =
    typeof order === 'string'
      ? order.split('/')
      : Array.isArray(order)
        ? [...order]
        : undefined
  if (
    !segments?.length ||
    !segments.every((segment) => typeof segment === 'string' && segment)
  ) {
    throw invalidArgument(
      'addMenuItem',
      "an order of non-empty segments, as 'seed/2' or ['seed', '2']",
      order
    )
  }
  return Object.freeze(segments as string[])
}

/** Compares two orders segment by segment: two numbers by value, anything else by code unit; a prefix comes first. */
export function compareOrders(
  first: readonly string[],
  second: readonly string[]
): number {
  for (let index = 0; index < Math.min(first.length, second.length); index++) {
    const [a, b] = [first[index], second[index]]
    if (a === b) continue
    if (NUMBER.test(a) && NUMBER.test(b))
      return Number(a) - Number(b) || (a < b ? -1 : 1)
    return a < b ? -1 : 1
  }
  return first.length - second.length
}

/** The group an order puts its item in: its first segment, when it has two or more. */
export function groupOf(order: readonly string[]): string {
  return order.length > 1 ? order[0] : ''
}

/** The context-menu entry for one item on one node, or `undefined` when it is not shown. */
export function menuEntry(
  item: CheckedMenuItem,
  node: NodeHandle,
  asked: <T>(answer: T) => T,
  isLive: () => boolean
): IContextMenuValue | undefined {
  if (item.when && asked(item.when(node)) !== true) return undefined
  const label =
    typeof item.label === 'function' ? asked(item.label(node)) : item.label
  if (typeof label !== 'string') {
    throw invalidArgument('label', 'to give text', label)
  }
  const { run } = item
  if (run) return { content: label, callback: () => runOn(run, node, isLive) }
  const items = item.items && checkedSubMenu(asked(item.items(node)))
  if (!items?.length) return undefined
  return {
    content: label,
    has_submenu: true,
    submenu: {
      options: items.map((child) => ({
        content: child.label,
        callback: () => runOn(child.run, node, isLive)
      }))
    }
  }
}

function runOn(
  run: (node: NodeHandle) => void,
  node: NodeHandle,
  isLive: () => boolean
): void {
  if (node.isDeleted || !isLive()) return
  callListener('addMenuItem', () => run(node))
}

function checkedSubMenu(items: unknown): readonly NodeSubMenuItem[] {
  if (!Array.isArray(items)) {
    throw invalidArgument('items', 'to give a list', items)
  }
  return Object.freeze(items.map(checkedSubMenuItem))
}

const SUB_MENU_ITEM_FIELDS = {
  label: true,
  run: true
} satisfies Record<keyof NodeSubMenuItem, true>

function checkedSubMenuItem(child: unknown, index: number): NodeSubMenuItem {
  const { label, run } = checkedFields(
    'addMenuItem',
    `items[${index}]`,
    child,
    SUB_MENU_ITEM_FIELDS
  )
  if (typeof label !== 'string' || typeof run !== 'function') {
    throw invalidArgument('addMenuItem', 'items of { label, run }', child)
  }
  return Object.freeze({ label, run: (node: NodeHandle) => run(node) })
}

/** An item shown on one node's menu, with the entry the menu draws. */
export interface ShownMenuItem {
  readonly item: CheckedMenuItem
  readonly entry: IContextMenuValue
}

/**
 * The entries of every pack's section, packs by display name: each pack's items by order, a section per group, and a
 * pack with more than {@link PACK_MENU_ITEM_LIMIT} items as one submenu named after it.
 */
export function packMenuSections(
  shown: readonly ShownMenuItem[]
): IContextMenuValue[] {
  const byPack = new Map<IssuedPack, ShownMenuItem[]>()
  for (const one of shown) {
    byPack.set(one.item.pack, [...(byPack.get(one.item.pack) ?? []), one])
  }
  return [...byPack]
    .sort(
      ([first], [second]) =>
        first.displayName.localeCompare(second.displayName) ||
        (first.packId.id < second.packId.id ? -1 : 1)
    )
    .flatMap(([pack, items]) => {
      const ordered = [...items].sort((first, second) =>
        compareOrders(first.item.order, second.item.order)
      )
      const section = (group: string) => `${pack.packId.id}\u0000${group}`
      if (ordered.length <= PACK_MENU_ITEM_LIMIT) {
        return ordered.map(({ item, entry }) =>
          markExtensionMenuSection(entry, section(groupOf(item.order)))
        )
      }
      return [
        markExtensionMenuSection(
          {
            content: pack.displayName,
            has_submenu: true,
            submenu: { options: collapsed(ordered) }
          },
          section('')
        )
      ]
    })
}

function collapsed(
  ordered: readonly ShownMenuItem[]
): (IContextMenuValue | null)[] {
  return ordered.flatMap(({ item, entry }, index) => {
    const divider =
      index > 0 &&
      groupOf(ordered[index - 1].item.order) !== groupOf(item.order)
        ? [null]
        : []
    const options: IContextMenuValue[] = entry.submenu
      ? entry.submenu.options.flatMap((child) =>
          child && typeof child === 'object'
            ? [{ ...child, content: `${entry.content} › ${child.content}` }]
            : []
        )
      : [entry]
    return [...divider, ...options]
  })
}
