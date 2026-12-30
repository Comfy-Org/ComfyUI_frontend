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

describe('core node menu sections', () => {
  it.for(['en', 'fr'])(
    'orders core sections independently of labels in %s',
    (locale) => {
      const { t } = createI18n({
        legacy: false,
        locale,
        messages: { en, fr },
      }).global
      const options: MenuOption[] = [
        { id: 'delete', label: t('contextMenu.Delete') },
        { id: 'color', label: t('contextMenu.Color') },
        { id: 'pin', label: t('contextMenu.Unpin') },
        { id: 'copy', label: t('contextMenu.Copy') },
        { id: 'openImage', label: t('contextMenu.Open Image') },
        { id: 'widget:graph:1:seed:favorite', label: 'Favorite seed' },
      ]

      expect(
        buildStructuredMenu(options, 'Extensions').map(
          (option) => option.label ?? option.type,
        ),
      ).toEqual([
        t('contextMenu.Open Image'),
        'divider',
        t('contextMenu.Copy'),
        'divider',
        t('contextMenu.Unpin'),
        'divider',
        t('contextMenu.Color'),
        'divider',
        'Favorite seed',
        'divider',
        t('contextMenu.Delete'),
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
      buildStructuredMenu(options, 'Extensions', {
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

  it.for([
    { collapsed: false, label: 'Minimize Node', collapseLabel: 'Collapse' },
    { collapsed: true, label: 'Expand Node', collapseLabel: 'Expand' },
  ])(
    'restores the original litegraph order and wording when collapsed is $collapsed',
    ({ collapsed, label, collapseLabel }) => {
      const { t } = createI18n({
        legacy: false,
        locale: 'en',
        messages: { en },
      }).global
      const options: MenuOption[] = [
        { id: 'delete', label: 'Delete' },
        { id: 'duplicate', label: 'Duplicate' },
        { label: 'Promote seed' },
        { id: 'maskEditor', label: 'Open in Mask Editor' },
        { id: 'bypass', label: 'Remove Bypass' },
        { id: 'color', label: 'Color' },
        { id: 'pin', label: 'Unpin' },
        { id: 'collapse', label, toggled: collapsed },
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
        buildStructuredMenu(options, 'Extensions', CLASSIC_NODE_MENU, t).map(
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
        collapseLabel,
        'Unpin',
        'Colors',
        'divider',
        'Bypass',
        'Open in MaskEditor | Image Canvas',
        'Clone',
        'divider',
        'Remove',
      ])
    },
  )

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
    'shows icons and shortcut hints only when the $style style keeps decorations',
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
        buildStructuredMenu(options, 'Extensions', profile).map(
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
        buildStructuredMenu(options, 'Extensions').map(
          (option) => option.label ?? option.type,
        ),
      ).toEqual(expected)
    },
  )
})
