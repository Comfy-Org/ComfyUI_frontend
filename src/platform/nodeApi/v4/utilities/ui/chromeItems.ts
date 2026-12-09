import { invalidArgument } from '@/platform/nodeApi/shared/invalidArgument'
import { callListener } from '@/platform/nodeApi/shared/listeners'
import { checkedFields } from '@/platform/nodeApi/v4/checkedFields'
import type {
  BadgeContribution,
  ButtonContribution,
  ChromeItemHandle
} from '@/platform/nodeApi/v4/types'
import { useActionBarButtonStore } from '@/stores/actionBarButtonStore'
import { useTopbarBadgeStore } from '@/stores/topbarBadgeStore'
import type { ActionBarButton, TopbarBadge } from '@/types/comfy'

import {
  isCallback,
  isName,
  isText,
  packObject
} from '@/platform/nodeApi/v4/utilities/packArguments'

interface ChromeSlot<TItem extends { readonly id: string }> {
  add(item: unknown): ChromeItemHandle<TItem>
}

/** The host store a slot shows its items in. Its keys start with `nodeApi:`, apart from the extension API's `packId.id` keys in the same store. */
interface ChromeShelf<THost> {
  show(key: string, item: THost): void
  hide(key: string): void
}

type ReadItem<TItem> = (value: unknown, member: string) => TItem

const BADGE_CHANGES = {
  text: true,
  label: true,
  variant: true,
  tooltip: true
} satisfies Record<keyof Omit<BadgeContribution, 'id'>, true>

const BADGE_FIELDS = {
  id: true,
  ...BADGE_CHANGES
} satisfies Record<keyof BadgeContribution, true>

const BUTTON_CHANGES = {
  icon: true,
  label: true,
  tooltip: true,
  run: true
} satisfies Record<keyof Omit<ButtonContribution, 'id'>, true>

const BUTTON_FIELDS = {
  id: true,
  ...BUTTON_CHANGES
} satisfies Record<keyof ButtonContribution, true>

export function createBadgeSlot(): ChromeSlot<BadgeContribution> {
  return createChromeSlot(
    'ui.addTopBarBadge',
    BADGE_CHANGES,
    readBadge,
    (badge): TopbarBadge => ({
      text: badge.text,
      label: badge.label,
      variant: badge.variant,
      tooltip: badge.tooltip
    }),
    {
      show: (key, badge) =>
        useTopbarBadgeStore().registerDynamicBadge(key, badge),
      hide: (key) => useTopbarBadgeStore().unregisterDynamicBadge(key)
    }
  )
}

export function createButtonSlot(): ChromeSlot<ButtonContribution> {
  return createChromeSlot(
    'ui.addActionBarButton',
    BUTTON_CHANGES,
    readButton,
    (button): ActionBarButton => ({
      icon: button.icon,
      label: button.label,
      tooltip: button.tooltip,
      onClick: (event?: unknown) =>
        callListener('ui.addActionBarButton', () =>
          button.run(event instanceof MouseEvent ? event : undefined)
        )
    }),
    {
      show: (key, button) =>
        useActionBarButtonStore().registerDynamicButton(key, button),
      hide: (key) => useActionBarButtonStore().unregisterDynamicButton(key)
    }
  )
}

function createChromeSlot<TItem extends { readonly id: string }, THost>(
  member: string,
  changeable: Readonly<Record<string, true>>,
  readItem: ReadItem<TItem>,
  toHost: (item: TItem) => THost,
  shelf: ChromeShelf<THost>
): ChromeSlot<TItem> {
  const shownIds = new Set<string>()

  return {
    add(value) {
      const item = readItem(value, member)
      if (shownIds.has(item.id)) {
        throw invalidArgument(member, 'an id nothing shown has', item.id)
      }
      shownIds.add(item.id)
      const storeKey = `nodeApi:${item.id}`
      shelf.show(storeKey, toHost(item))
      let current: TItem | undefined = item
      return Object.freeze({
        update(changes: unknown) {
          if (!current) return false
          const given = checkedFields(
            'update',
            'the fields to change',
            changes,
            changeable
          )
          current = readItem({ ...current, ...given, id: item.id }, 'update')
          shelf.show(storeKey, toHost(current))
          return true
        },
        remove() {
          if (!current) return
          current = undefined
          shownIds.delete(item.id)
          shelf.hide(storeKey)
        }
      })
    }
  }
}

function readBadge(value: unknown, member: string): BadgeContribution {
  const fields = packObject(member, 'a badge', value, BADGE_FIELDS)
  return Object.freeze({
    id: fields.required('id', isName, 'a non-empty string'),
    text: fields.required('text', isText, 'a string'),
    label: fields.optional('label', isText, 'a string'),
    variant: fields.optional('variant', isVariant, 'info, warning or error'),
    tooltip: fields.optional('tooltip', isText, 'a string')
  })
}

function isVariant(value: unknown): value is BadgeContribution['variant'] {
  return value === 'info' || value === 'warning' || value === 'error'
}

function readButton(value: unknown, member: string): ButtonContribution {
  const fields = packObject(member, 'a button', value, BUTTON_FIELDS)
  return Object.freeze({
    id: fields.required('id', isName, 'a non-empty string'),
    icon: fields.required('icon', isName, 'an icon class'),
    label: fields.optional('label', isText, 'a string'),
    tooltip: fields.optional('tooltip', isText, 'a string'),
    run: fields.required('run', isCallback, 'a function')
  })
}
