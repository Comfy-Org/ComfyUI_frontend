import { describe, it, expect } from 'vitest'
import { createI18n } from 'vue-i18n'

import en from '@/locales/en/main.json'
import fr from '@/locales/fr/main.json'

import type { MenuOption } from './menuOption'
import { buildStructuredMenu } from './contextMenuConverter'
import { CLASSIC_NODE_MENU_SECTIONS, NODE_MENU_SECTIONS } from './nodeMenu'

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

  it('orders the classic layout like the litegraph native menu', () => {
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
      buildStructuredMenu(
        options,
        'Extensions',
        CLASSIC_NODE_MENU_SECTIONS,
      ).map((option) => option.label ?? option.type),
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

  it('keeps every default menu entry in the classic layout', () => {
    const defaultEntries = Object.values(NODE_MENU_SECTIONS).flat()
    const classicEntries = Object.values(CLASSIC_NODE_MENU_SECTIONS).flat()

    expect(classicEntries).toEqual(expect.arrayContaining(defaultEntries))
    expect(classicEntries).toHaveLength(defaultEntries.length)
  })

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
