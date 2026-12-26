import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'

import { reportError } from '@comfyorg/telemetry/reportError'
import { BUILT_IN_THEME_PRESETS } from '@comfyorg/theme-core/builtInThemePresets'
import { themeSchema } from '@comfyorg/theme-core/themePresetSchema'
import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import {
  useLegacyColorPaletteService,
  useThemeService,
} from '@/platform/theme/themeService'
import { useThemeStore } from '@/platform/theme/themeStore'
import type { ComfyApp } from '@/scripts/app'

vi.mock(import('@/scripts/app'), async () => {
  const { fromPartial } = await import('@total-typescript/shoehorn')
  return {
    app: fromPartial<ComfyApp>({
      canvas: { default_connection_color_byType: {}, setDirty: vi.fn() },
    }),
  }
})

const EMPTY_COLORS = { node_slot: {}, litegraph_base: {}, comfy_base: {} }

const SHADOW_PROPERTY = '--interface-floating-panel-shadow'

function readRootProperty(property: string) {
  return document.documentElement.style.getPropertyValue(property)
}

function clearRootThemeAfterTest() {
  onTestFinished(() => {
    for (const key of themeSchema.keyof().options) {
      document.documentElement.style.removeProperty(`--${key}`)
    }
    delete document.documentElement.dataset.theme
  })
}

describe('useThemeService theme variables', () => {
  it('applies Classic colors and node shapes, then restores default shapes', async () => {
    clearRootThemeAfterTest()
    const service = useThemeService()

    await service.setActiveTheme('classic')

    expect({
      node: readRootProperty('--node'),
      header: readRootProperty('--node-header'),
      foreground: readRootProperty('--node-foreground'),
      radius: readRootProperty('--node-radius'),
      titleSize: readRootProperty('--node-title-font-size'),
      widgetHeight: readRootProperty('--node-widget-height'),
      widgetRadius: readRootProperty('--node-widget-radius'),
      widgetBorderWidth: readRootProperty('--node-widget-border-width'),
      stylesheet: document.documentElement.dataset.theme,
    }).toEqual({
      node: '#353535',
      header: '#333',
      foreground: '#AAA',
      radius: '8px',
      titleSize: '14px',
      widgetHeight: '20px',
      widgetRadius: '9999px',
      widgetBorderWidth: '1px',
      stylesheet: 'classic',
    })

    await service.setActiveTheme('dark')

    expect([
      readRootProperty('--node-radius'),
      readRootProperty('--node-title-font-size'),
      readRootProperty('--node-widget-height'),
      readRootProperty('--node-widget-radius'),
      readRootProperty('--node-widget-border-width'),
      document.documentElement.dataset.theme,
    ]).toEqual(['', '', '', '', '', undefined])
  })

  it.for([
    {
      paletteId: 'dark',
      expected: {
        '--background': '#171718',
        '--node': 'var(--card)',
        '--node-header': '#202121',
        '--node-foreground': '#a0a0a0',
        '--secondary': '#262729',
        '--border': '#494a50',
      },
    },
    {
      paletteId: 'light',
      expected: {
        '--background': '#ffffff',
        '--node': 'var(--card)',
        '--node-header': 'var(--secondary)',
        '--node-foreground': '#606060',
        '--secondary': '#e9e9e9',
        '--border': '#b4b4b4',
      },
    },
    {
      paletteId: 'nord',
      expected: {
        '--background': '#161b22',
        '--node': '#161b22',
        '--node-header': '#2e3440',
        '--node-foreground': '#bcc2c8',
        '--secondary': '#2e3440',
        '--border': 'color-mix(in srgb, #161b22 75.5%, #fff)',
      },
    },
    {
      paletteId: 'solarized',
      expected: {
        '--background': '#073642',
        '--node': '#073642',
        '--node-header': '#094656',
        '--node-foreground': '#657b83',
        '--secondary': '#094656',
        '--border': 'color-mix(in srgb, #073642 75.5%, #fff)',
      },
    },
  ])(
    'applies the $paletteId palette to the theme variables',
    async ({ paletteId, expected }) => {
      clearRootThemeAfterTest()

      await useThemeService().setActiveTheme(paletteId)

      expect({
        '--background': readRootProperty('--background'),
        '--node': readRootProperty('--node'),
        '--node-header': readRootProperty('--node-header'),
        '--node-foreground': readRootProperty('--node-foreground'),
        '--secondary': readRootProperty('--secondary'),
        '--border': readRootProperty('--border'),
      }).toEqual(expected)
    },
  )

  it('lets a palette theme override derived values and restores the core theme when a core palette loads', async () => {
    clearRootThemeAfterTest()
    const store = useThemeStore()
    const nord = store.presetsLookup.nord
    assert.exists(nord)
    store.addCustomPreset({
      ...nord,
      id: 'custom-theme',
      colors: {
        ...nord.colors,
        theme: {
          node: '#123456',
          muted: '#654321',
          'node-widget-value': '#0a1b2c',
        },
      },
    })
    const service = useThemeService()

    await service.setActiveTheme('custom-theme')
    expect([
      readRootProperty('--node'),
      readRootProperty('--muted'),
      readRootProperty('--node-widget-value'),
      readRootProperty('--background'),
    ]).toEqual(['#123456', '#654321', '#0a1b2c', '#161b22'])

    await service.setActiveTheme('dark')
    expect([
      readRootProperty('--node'),
      readRootProperty('--muted'),
      readRootProperty('--node-widget-value'),
      readRootProperty('--background'),
    ]).toEqual(['var(--card)', '#3c3d42', '', '#171718'])
  })

  it('starts a light custom palette without a theme from the light theme', async () => {
    clearRootThemeAfterTest()
    const store = useThemeStore()
    const nord = store.presetsLookup.nord
    assert.exists(nord)
    store.addCustomPreset({ ...nord, id: 'custom-light', light_theme: true })

    await useThemeService().setActiveTheme('custom-light')

    expect({
      '--primary': readRootProperty('--primary'),
      '--warning': readRootProperty('--warning'),
      '--success': readRootProperty('--success'),
      colorScheme: document.documentElement.style.colorScheme,
    }).toEqual({
      '--primary': '#31b9f4',
      '--warning': '#c77700',
      '--success': '#00854a',
      colorScheme: 'light',
    })
  })

  it('re-enables transitions when applying a palette fails', async () => {
    clearRootThemeAfterTest()
    vi.useFakeTimers({ toFake: ['requestAnimationFrame'] })
    vi.spyOn(
      CSSStyleDeclaration.prototype,
      'setProperty',
    ).mockImplementationOnce(() => {
      throw new Error('style not writable')
    })

    await useThemeService().setActiveTheme('nord')
    vi.runAllTimers()

    expect(document.documentElement.dataset.paletteSwitching).toBeUndefined()
  })

  it('keeps transitions off until the latest of two quick switches settles', async () => {
    clearRootThemeAfterTest()
    vi.useFakeTimers({ toFake: ['requestAnimationFrame'] })
    const service = useThemeService()

    await service.setActiveTheme('nord')
    vi.advanceTimersToNextFrame()
    await service.setActiveTheme('solarized')
    vi.advanceTimersToNextFrame()

    expect(document.documentElement.dataset.paletteSwitching).toBe('')
    vi.runAllTimers()
    expect(document.documentElement.dataset.paletteSwitching).toBeUndefined()
  })

  it('leaves legacy palette variables to the theme aliases for core palettes', async () => {
    clearRootThemeAfterTest()
    onTestFinished(() => {
      document.documentElement.style.removeProperty('--comfy-menu-bg')
    })
    const service = useThemeService()

    await service.setActiveTheme('nord')
    const nordMenuBg = readRootProperty('--comfy-menu-bg')
    await service.setActiveTheme('dark')

    expect([nordMenuBg, readRootProperty('--comfy-menu-bg')]).toEqual([
      '#161b22',
      '',
    ])
  })

  it.for([
    { paletteId: 'dark', expected: ['#222', '#ddd', '#4e4e4e'] },
    { paletteId: 'light', expected: ['#C9C9C9', '#222', '#888'] },
  ])(
    'restores the $paletteId legacy control colors after switching palettes',
    async ({ paletteId, expected }) => {
      clearRootThemeAfterTest()
      onTestFinished(() => {
        document.documentElement.style.removeProperty('--comfy-input-bg')
        document.documentElement.style.removeProperty('--input-text')
        document.documentElement.style.removeProperty('--border-color')
      })
      const service = useThemeService()

      await service.setActiveTheme('solarized')
      await service.setActiveTheme(paletteId)

      expect([
        readRootProperty('--comfy-input-bg'),
        readRootProperty('--input-text'),
        readRootProperty('--border-color'),
      ]).toEqual(expected)
    },
  )

  it('keeps the dark palette theme equal to the stylesheet defaults', () => {
    const cssDir = join(
      process.cwd(),
      'packages',
      'design-system',
      'src',
      'css',
    )
    const paletteCss = readFileSync(join(cssDir, '_palette.css'), 'utf8')
    const palette = Object.fromEntries(
      [...paletteCss.matchAll(/--color-([\w-]+):\s*(#[0-9a-f]{6});/gi)].map(
        ([, name, hex]) => [name, hex.toLowerCase()],
      ),
    )
    palette.white = '#ffffff'
    const rootBlock = ['_baseline.css', 'theme.css']
      .map((file) => {
        const css = readFileSync(join(cssDir, file), 'utf8')
        const start = css.indexOf(':root {')
        return css.slice(start, css.indexOf('}', start))
      })
      .join('\n')
    const stylesheetDefaults = Object.fromEntries(
      [...rootBlock.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(
        ([, token, value]) => [
          token,
          palette[/^var\(--color-([\w-]+)\)$/.exec(value)?.[1] ?? ''] ?? value,
        ],
      ),
    )
    const darkTheme = useThemeStore().presetsLookup.dark?.colors.theme

    expect(darkTheme).toEqual(
      Object.fromEntries(
        Object.keys(darkTheme ?? {}).map((token) => [
          token,
          stylesheetDefaults[token],
        ]),
      ),
    )
  })

  it.for(
    Object.values(BUILT_IN_THEME_PRESETS).flatMap(({ id, colors }) =>
      colors.theme ? [{ paletteId: id, theme: colors.theme }] : [],
    ),
  )(
    'applies every theme token the $paletteId palette sets',
    async ({ paletteId, theme }) => {
      clearRootThemeAfterTest()

      await useThemeService().setActiveTheme(paletteId)

      const tokens = Object.keys(theme).map((token) => `--${token}`)
      expect(
        Object.fromEntries(
          tokens.map((name) => [name, readRootProperty(name)]),
        ),
      ).toEqual(
        Object.fromEntries(
          Object.entries(theme).map(([token, value]) => [`--${token}`, value]),
        ),
      )
    },
  )

  it.for(
    Object.values(BUILT_IN_THEME_PRESETS).flatMap(({ id, colors }) => {
      const image = colors.litegraph_base.BACKGROUND_IMAGE
      return image?.startsWith('/assets/') ? [{ paletteId: id, image }] : []
    }),
  )('ships the $paletteId canvas background image', ({ image }) => {
    expect(existsSync(join(process.cwd(), 'public', image))).toBe(true)
  })

  it('can load every shipped palette file', () => {
    const shipped = readdirSync(
      join(process.cwd(), 'packages/theme-core/src/presets'),
    )
      .filter((file) => file.endsWith('.json'))
      .map((file) => basename(file, '.json'))

    expect(Object.keys(useThemeStore().presetsLookup)).toEqual(
      expect.arrayContaining(shipped),
    )
  })

  it.for([
    { activeId: 'dark', selectable: ['dark', 'light', 'my-theme'] },
    { activeId: 'light', selectable: ['dark', 'light', 'my-theme'] },
    { activeId: 'nord', selectable: ['dark', 'light', 'nord', 'my-theme'] },
    {
      activeId: 'morning-class',
      selectable: ['dark', 'light', 'morning-class', 'my-theme'],
    },
  ])(
    'offers Dark, Light, custom palettes, and the active $activeId palette',
    ({ activeId, selectable }) => {
      const store = useThemeStore()
      const light = store.presetsLookup.light
      assert.exists(light)
      store.addCustomPreset({ ...light, id: 'my-theme', name: 'My theme' })
      store.activePresetId = activeId

      expect(store.presets.map(({ id }) => id)).toEqual(selectable)
    },
  )

  it('offers a provided theme in the pickers while another palette is active', async () => {
    await useThemeService().registerProvidedThemes('Chalk.Extension', [
      { preset: { id: 'chalk', name: 'Chalk', colors: EMPTY_COLORS } },
    ])

    expect(useThemeStore().presets.map(({ id }) => id)).toEqual([
      'dark',
      'light',
      'chalk',
    ])
  })

  it('imports the stylesheet of every built-in palette that names one', () => {
    const appCss = readFileSync(
      join(process.cwd(), 'src/assets/css/style.css'),
      'utf8',
    )
    const stylesheets = Object.values(BUILT_IN_THEME_PRESETS).flatMap(
      ({ stylesheet }) => (stylesheet ? [stylesheet] : []),
    )

    expect(stylesheets).toEqual(
      expect.arrayContaining(['classic', 'morning-class']),
    )
    expect(
      stylesheets.filter(
        (name) => !appCss.includes(`@comfyorg/theme-core/presets/${name}.css`),
      ),
    ).toEqual([])
  })
})

describe('useThemeService', () => {
  it('keeps the extension palette getter synchronous and mutable after a legacy load', async () => {
    clearRootThemeAfterTest()
    const service = useLegacyColorPaletteService()

    await service.loadColorPalette('light')
    const palette = service.getActiveColorPalette()
    Object.assign(palette.colors.node_slot, { EXTENSION_TYPE: '#123456' })

    expect(service.getActiveColorPalette()).toMatchObject({
      id: 'light',
      light_theme: true,
      colors: { node_slot: { EXTENSION_TYPE: '#123456' } },
    })
    expect(readRootProperty('--background')).toBe('#ffffff')
  })

  it.for([
    { paletteId: 'dark', expected: 'rgb(0 0 0 / 0.4)' },
    { paletteId: 'light', expected: 'rgb(0 0 0 / 0.15)' },
  ])(
    'sets the shadow color from the $paletteId palette theme',
    async ({ paletteId, expected }) => {
      clearRootThemeAfterTest()

      await useThemeService().setActiveTheme(paletteId)

      expect(readRootProperty('--shadow-color')).toBe(expected)
    },
  )

  it('keeps the current palette and reports an error when asked to load an unknown palette', async () => {
    clearRootThemeAfterTest()
    const service = useThemeService()
    await service.setActiveTheme('nord')

    await service.setActiveTheme('unknown')

    expect(readRootProperty('--background')).toBe('#161b22')
    expect(useToast().toasts).toContainEqual(
      expect.objectContaining({
        kind: 'error',
        description: 'Color palette unknown not found',
      }),
    )
  })

  it('lists a provided theme without saving it and keeps the hidden saved palette from deletion', async () => {
    const themeStore = useThemeStore()
    themeStore.customPresets = {
      chalk: { id: 'chalk', name: 'Saved chalk', colors: EMPTY_COLORS },
    }

    const service = useThemeService()
    await service.registerProvidedThemes('Chalk.Extension', [
      { preset: { id: 'chalk', name: 'Provided chalk', colors: EMPTY_COLORS } },
    ])
    await service.deleteCustomThemePreset('chalk')

    expect({
      listed: themeStore.presetsLookup.chalk?.name,
      saved: themeStore.customPresets.chalk.name,
    }).toEqual({
      listed: 'Provided chalk',
      saved: 'Saved chalk',
    })
  })

  it('skips a legacy palette save for an id an extension provides, without a toast or a theme switch', async () => {
    const themeStore = useThemeStore()
    await useThemeService().registerProvidedThemes('Chalk.Extension', [
      { preset: { id: 'chalk', name: 'Provided chalk', colors: EMPTY_COLORS } },
    ])

    await useLegacyColorPaletteService().addCustomColorPalette({
      id: 'chalk',
      name: 'Legacy chalk',
      colors: EMPTY_COLORS,
    })

    expect({
      saved: Object.keys(themeStore.customPresets),
      active: themeStore.activePresetId,
      toasts: useToast().toasts,
    }).toEqual({ saved: [], active: 'dark', toasts: [] })
  })

  it('refuses an explicit palette save for an id an extension provides with an error toast', async () => {
    const service = useThemeService()
    await service.registerProvidedThemes('Chalk.Extension', [
      { preset: { id: 'chalk', name: 'Provided chalk', colors: EMPTY_COLORS } },
    ])

    await service.addCustomThemePreset({
      id: 'chalk',
      name: 'Imported chalk',
      colors: EMPTY_COLORS,
    })

    expect({
      saved: Object.keys(useThemeStore().customPresets),
      toasts: useToast().toasts,
    }).toEqual({
      saved: [],
      toasts: [
        expect.objectContaining({
          kind: 'error',
          description: 'Palette with id chalk already exists',
        }),
      ],
    })
  })

  it('keeps the first provider of an id and rejects built-in ids with one warning each', async () => {
    const service = useThemeService()

    await service.registerProvidedThemes('First.Extension', [
      { preset: { id: 'chalk', name: 'First chalk', colors: EMPTY_COLORS } },
    ])
    await service.registerProvidedThemes('Second.Extension', [
      { preset: { id: 'chalk', name: 'Second chalk', colors: EMPTY_COLORS } },
      { preset: { id: 'dark', name: 'Fake dark', colors: EMPTY_COLORS } },
    ])

    expect(useThemeStore().presetsLookup.chalk?.name).toBe('First chalk')
    expect(useThemeStore().presetsLookup.dark?.name).toBe(
      BUILT_IN_THEME_PRESETS.dark.name,
    )
    expect(vi.mocked(reportError).mock.calls).toEqual([
      [
        new Error(
          'Second.Extension provided theme chalk, which First.Extension already provides',
        ),
        {
          errorType: 'error_registering_provided_theme',
          surface: 'platform',
          level: 'warning',
          tags: { extension: 'Second.Extension', reason: 'duplicate_id' },
        },
      ],
      [
        new Error(
          'Second.Extension provided theme dark, which core already provides',
        ),
        {
          errorType: 'error_registering_provided_theme',
          surface: 'platform',
          level: 'warning',
          tags: { extension: 'Second.Extension', reason: 'duplicate_id' },
        },
      ],
    ])
  })

  it('keeps the committed theme stylesheet until the next one loads, then replaces it', async () => {
    clearRootThemeAfterTest()
    const service = useThemeService()
    await service.registerProvidedThemes('Board.Extension', [
      {
        preset: { id: 'chalk', name: 'Chalk', colors: EMPTY_COLORS },
        stylesheetUrl: '/chalk.css',
      },
      {
        preset: { id: 'slate', name: 'Slate', colors: EMPTY_COLORS },
        stylesheetUrl: '/slate.css',
      },
    ])
    const attachedSheets = () =>
      Array.from(
        document.querySelectorAll<HTMLStyleElement>(
          'style[data-theme-stylesheet]',
        ),
        (sheet) => sheet.dataset.themeStylesheet,
      )

    const toChalk = service.setActiveTheme('chalk')
    document
      .querySelector('style[data-theme-stylesheet="/chalk.css"]')
      ?.dispatchEvent(new Event('load'))
    await toChalk
    const toSlate = service.setActiveTheme('slate')
    const whileSlateLoads = attachedSheets()
    document
      .querySelector('style[data-theme-stylesheet="/slate.css"]')
      ?.dispatchEvent(new Event('load'))
    await toSlate

    expect({
      whileSlateLoads,
      afterSlateLoads: attachedSheets(),
      active: useThemeStore().activePresetId,
    }).toEqual({
      whileSlateLoads: ['/chalk.css', '/slate.css'],
      afterSlateLoads: ['/slate.css'],
      active: 'slate',
    })
  })

  it('drops a pending theme stylesheet as soon as a newer theme switch starts', async () => {
    clearRootThemeAfterTest()
    const service = useThemeService()
    await service.registerProvidedThemes('Chalk.Extension', [
      {
        preset: { id: 'chalk', name: 'Chalk', colors: EMPTY_COLORS },
        stylesheetUrl: '/never-loads.css',
      },
    ])

    const superseded = service.setActiveTheme('chalk')
    await service.setActiveTheme('dark')
    await superseded

    expect({
      active: useThemeStore().activePresetId,
      sheets: document.querySelectorAll('style[data-theme-stylesheet]').length,
    }).toEqual({ active: 'dark', sheets: 0 })
  })

  it('applies a theme without its stylesheet when the stylesheet fails to load', async () => {
    clearRootThemeAfterTest()
    const service = useThemeService()
    await service.registerProvidedThemes('Chalk.Extension', [
      {
        preset: { id: 'chalk', name: 'Chalk', colors: EMPTY_COLORS },
        stylesheetUrl: '/missing.css',
      },
    ])

    const toChalk = service.setActiveTheme('chalk')
    document
      .querySelector('style[data-theme-stylesheet="/missing.css"]')
      ?.dispatchEvent(new Event('error'))
    await toChalk

    expect({
      active: useThemeStore().activePresetId,
      sheets: document.querySelectorAll('style[data-theme-stylesheet]').length,
      warnings: vi.mocked(console.warn).mock.calls,
    }).toEqual({
      active: 'chalk',
      sheets: 0,
      warnings: [['Theme stylesheet /missing.css failed to load']],
    })
  })

  it.for([
    {
      problem: 'a stylesheet URL that is not a string',
      themes: [
        {
          preset: { id: 'chalk', name: 'Chalk', colors: EMPTY_COLORS },
          stylesheetUrl: 42,
        },
      ],
    },
    {
      problem: 'a stylesheet URL that cannot be parsed',
      themes: [
        {
          preset: { id: 'chalk', name: 'Chalk', colors: EMPTY_COLORS },
          stylesheetUrl: 'http://[',
        },
      ],
    },
    {
      problem: 'a preset without colors',
      themes: [{ preset: { id: 'chalk', name: 'Chalk' } }],
    },
    {
      problem: 'themes that are not an array',
      themes: {
        preset: { id: 'chalk', name: 'Chalk', colors: EMPTY_COLORS },
      },
    },
  ])(
    'leaves a theme out of the palette list and reports a warning for $problem',
    async ({ themes }) => {
      await useThemeService().registerProvidedThemes('Chalk.Extension', themes)

      expect({
        listed: Object.hasOwn(useThemeStore().presetsLookup, 'chalk'),
        reports: vi
          .mocked(reportError)
          .mock.calls.map(([, options]) => options),
        toasts: useToast().toasts,
      }).toEqual({
        listed: false,
        reports: [
          {
            errorType: 'error_registering_provided_theme',
            surface: 'platform',
            level: 'warning',
            tags: { extension: 'Chalk.Extension', reason: 'invalid' },
          },
        ],
        toasts: [],
      })
    },
  )

  it('removes a custom palette legacy shadow once the next palette omits it', async () => {
    clearRootThemeAfterTest()
    onTestFinished(() => {
      document.documentElement.style.removeProperty(SHADOW_PROPERTY)
    })
    const store = useThemeStore()
    const dark = store.presetsLookup.dark
    assert.exists(dark)
    const customShadow = '0 0 0 9px rgb(1 2 3)'
    store.addCustomPreset({
      ...dark,
      id: 'custom-shadow',
      colors: {
        ...dark.colors,
        comfy_base: {
          ...dark.colors.comfy_base,
          'interface-floating-panel-shadow': customShadow,
        },
      },
    })
    const service = useThemeService()

    await service.setActiveTheme('custom-shadow')
    const customValue = readRootProperty(SHADOW_PROPERTY)
    await service.setActiveTheme('dark')

    expect([customValue, readRootProperty(SHADOW_PROPERTY)]).toEqual([
      customShadow,
      '',
    ])
  })

  it('applies a palette widget gap to both renderers and restores the default', async () => {
    clearRootThemeAfterTest()
    onTestFinished(() => {
      document.documentElement.style.removeProperty('--node-widget-gap')
    })
    const store = useThemeStore()
    const dark = store.presetsLookup.dark
    assert.exists(dark)
    store.addCustomPreset({
      ...dark,
      id: 'custom-gap',
      colors: {
        ...dark.colors,
        litegraph_base: { ...dark.colors.litegraph_base, NODE_WIDGET_GAP: 10 },
      },
    })
    const service = useThemeService()

    await service.setActiveTheme('custom-gap')
    const custom = [
      readRootProperty('--node-widget-gap'),
      LiteGraph.NODE_WIDGET_GAP,
    ]
    await service.setActiveTheme('dark')

    expect([
      custom,
      [readRootProperty('--node-widget-gap'), LiteGraph.NODE_WIDGET_GAP],
    ]).toEqual([
      ['10px', 10],
      ['4px', 4],
    ])
  })
})
