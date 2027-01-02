import { describe, it, expect } from 'vitest'
import { createI18n } from 'vue-i18n'

import en from '@/locales/en/main.json'
import fr from '@/locales/fr/main.json'

import { buildStructuredMenu } from './contextMenuConverter'
import type { MenuOption } from './menuOption'
import {
  CLASSIC_NODE_MENU,
  LITEGRAPH_NODE_MENU_SECTIONS,
  NODE_MENU_SECTIONS,
} from './nodeMenu'

const { t } = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en },
}).global

describe('core node menu sections', () => {
  it.for(['en', 'fr'])(
    'orders core sections independently of labels in %s',
    (locale) => {
      const { t: localized } = createI18n({
        legacy: false,
        locale,
        messages: { en, fr },
      }).global
      const options: MenuOption[] = [
        { id: 'delete', label: localized('contextMenu.Delete') },
        { id: 'color', label: localized('contextMenu.Color') },
        { id: 'pin', label: localized('contextMenu.Unpin') },
        { id: 'copy', label: localized('contextMenu.Copy') },
        { id: 'openImage', label: localized('contextMenu.Open Image') },
        { id: 'widget:graph:1:seed:favorite', label: 'Favorite seed' },
      ]

      expect(
        buildStructuredMenu(options, localized).map(
          (option) => option.label ?? option.type,
        ),
      ).toEqual([
        localized('contextMenu.Open Image'),
        'divider',
        localized('contextMenu.Copy'),
        'divider',
        localized('contextMenu.Unpin'),
        'divider',
        localized('contextMenu.Color'),
        'divider',
        'Favorite seed',
        'divider',
        localized('contextMenu.Delete'),
      ])
    },
  )

  it('orders the litegraph layout like the litegraph native menu', () => {
    const options: MenuOption[] = [
      { id: 'delete', label: 'Delete' },
      { id: 'duplicate', label: 'Duplicate' },
      { id: 'bypass', label: 'Bypass' },
      { id: 'color', label: 'Color' },
      { id: 'pin', label: 'Pin' },
      { id: 'collapse', label: 'Minimize Node' },
      { id: 'rename', label: 'Rename' },
      { id: 'nodeInfo', label: 'Node Info' },
      { id: 'convertSubgraph', label: 'Convert to Subgraph' },
      { id: 'widget:graph:1:seed:favorite', label: 'Favorite seed' },
    ]

    expect(
      buildStructuredMenu(options, t, {
        layout: LITEGRAPH_NODE_MENU_SECTIONS,
      }).map((option) => option.label ?? option.type),
    ).toEqual([
      'Favorite seed',
      'Convert to Subgraph',
      'Node Info',
      'divider',
      'Rename',
      'Minimize Node',
      'Pin',
      'Color',
      'divider',
      'Bypass',
      'Duplicate',
      'divider',
      'Delete',
    ])
  })

  it('keeps every default menu entry in the litegraph layout', () => {
    const defaultEntries = Object.values(NODE_MENU_SECTIONS).flat()
    const litegraphEntries = Object.values(LITEGRAPH_NODE_MENU_SECTIONS).flat()

    expect(litegraphEntries).toEqual(expect.arrayContaining(defaultEntries))
    expect(litegraphEntries).toHaveLength(defaultEntries.length)
  })

  it('restores the original litegraph order and wording under the classic style', () => {
    const options: MenuOption[] = [
      { id: 'delete', label: 'Delete' },
      { id: 'duplicate', label: 'Duplicate' },
      { label: 'Promote seed' },
      { id: 'maskEditor', label: 'Open in Mask Editor' },
      { id: 'bypass', label: 'Remove Bypass' },
      { id: 'color', label: 'Color' },
      { id: 'pin', label: 'Unpin' },
      { id: 'collapse', label: 'Minimize Node' },
      { id: 'rename', label: 'Rename' },
      { id: 'copy', label: 'Copy' },
      { id: 'runBranch', label: 'Run Branch' },
      { id: 'nodeInfo', label: 'Node Info' },
      { id: 'convertSubgraph', label: 'Convert to Subgraph' },
      { id: 'openImage', label: 'Open Image' },
      { id: 'widget:graph:1:seed:favorite', label: 'Favorite seed' },
      { id: 'disconnectSlotLinks', label: 'Disconnect Links' },
    ]

    expect(
      buildStructuredMenu(options, t, CLASSIC_NODE_MENU).map(
        (option) => option.label ?? option.type,
      ),
    ).toEqual([
      'Disconnect Links',
      'divider',
      'Favorite seed',
      'Promote seed',
      'Open Image',
      'Convert to Subgraph',
      'divider',
      'Title',
      'Collapse',
      'Unpin',
      'Colors',
      'divider',
      'Bypass',
      'Open in MaskEditor | Image Canvas',
      'Clone',
      'divider',
      'Remove',
    ])
  })

  it('names the collapse item Expand under the classic style when the node is collapsed', () => {
    expect(
      buildStructuredMenu(
        [{ id: 'collapse', label: 'Expand Node', toggled: true }],
        t,
        CLASSIC_NODE_MENU,
      ).map((option) => option.label),
    ).toEqual(['Expand'])
  })

  it.for([
    {
      style: 'standard',
      profile: { layout: NODE_MENU_SECTIONS },
      expected: [
        {
          icon: 'icon-[lucide--align-start-horizontal]',
          shortcut: 'Ctrl+Shift+A',
          submenu: ['icon-[lucide--align-start-vertical]'],
        },
      ],
    },
    {
      style: 'classic',
      profile: CLASSIC_NODE_MENU,
      expected: [
        { icon: undefined, shortcut: undefined, submenu: [undefined] },
      ],
    },
  ])(
    'shows icons and shortcut hints only when the $style style keeps them',
    ({ profile, expected }) => {
      const options: MenuOption[] = [
        {
          id: 'align',
          label: 'Align Selected To',
          icon: 'icon-[lucide--align-start-horizontal]',
          shortcut: 'Ctrl+Shift+A',
          submenu: [
            { label: 'Top', icon: 'icon-[lucide--align-start-vertical]' },
          ],
        },
      ]

      expect(
        buildStructuredMenu(options, t, profile).map(
          ({ icon, shortcut, submenu }) => ({
            icon,
            shortcut,
            submenu: submenu?.map((entry) => entry.icon),
          }),
        ),
      ).toEqual(expected)
    },
  )

  it.for([
    { name: 'empty', options: [], expected: [] },
    { name: 'separators only', options: [{ type: 'divider' }], expected: [] },
    {
      name: 'Delete only',
      options: [{ id: 'delete', label: 'Delete' }],
      expected: ['Delete'],
    },
    {
      name: 'unclassified core contribution',
      options: [{ label: 'Custom' }],
      expected: ['Extensions', 'Custom'],
    },
  ] satisfies { name: string; options: MenuOption[]; expected: string[] }[])(
    'avoids empty sections and stray dividers for $name',
    ({ options, expected }) => {
      expect(
        buildStructuredMenu(options, t).map(
          (option) => option.label ?? option.type,
        ),
      ).toEqual(expected)
    },
  )
})
