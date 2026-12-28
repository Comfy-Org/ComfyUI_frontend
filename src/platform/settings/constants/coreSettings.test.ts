import { reportError } from '@comfyorg/telemetry/reportError'
import { breakpointsTailwind } from '@vueuse/core'
import { describe, expect, it, vi } from 'vitest'

import { CORE_SETTINGS } from '@/platform/settings/constants/coreSettings'

function readDefault(id: string): unknown {
  const defaultValue = CORE_SETTINGS.find(
    (setting) => setting.id === id,
  )?.defaultValue
  return typeof defaultValue === 'function' ? defaultValue() : defaultValue
}

function stubReducedMotion(matches: boolean) {
  vi.spyOn(window, 'matchMedia').mockReturnValue(
    Object.assign(new EventTarget(), {
      matches,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }),
  )
}

describe('window-dependent setting defaults', () => {
  it.for([true, false])(
    'disables animations by default when reduced motion is %s at read time',
    (prefersReducedMotion) => {
      stubReducedMotion(prefersReducedMotion)

      expect(readDefault('Comfy.Appearance.DisableAnimations')).toBe(
        prefersReducedMotion,
      )
    },
  )

  it.for([
    [breakpointsTailwind.lg, true],
    [breakpointsTailwind.lg - 1, false],
  ] as const)(
    'shows the minimap by default at a %ipx window: %s',
    ([width, visible]) => {
      vi.stubGlobal('innerWidth', width)

      expect(readDefault('Comfy.Minimap.Visible')).toBe(visible)
    },
  )
})

describe('extension path setting', () => {
  it('replaces malformed persisted values with a reported safe default', () => {
    const setting = CORE_SETTINGS.find(
      ({ id }) => id === 'Comfy.Extension.DisabledPacks',
    )

    expect(setting?.migrateDeprecatedValue?.({ invalid: true })).toEqual([])
    expect(reportError).toHaveBeenCalledWith(expect.any(TypeError), {
      errorType: 'invalid_extension_path_setting',
      surface: 'platform',
      level: 'warning',
    })
  })

  it('preserves scoped aliases while deduplicating persisted paths', () => {
    const setting = CORE_SETTINGS.find(
      ({ id }) => id === 'Comfy.Extension.DisabledPacks',
    )

    expect(
      setting?.migrateDeprecatedValue?.([
        '/extensions/a@v1-0123456789ABCDEF0123456789ABCDEF/',
        '/extensions/b@w-123e4567-e89b-12d3-a456-426614174000@123e4567-e89b-12d3-a456-426614174001/',
        '/extensions/c@v1-not-a-digest/',
        '/extensions/a/',
        '/extensions/a/',
      ]),
    ).toEqual([
      '/extensions/a@v1-0123456789ABCDEF0123456789ABCDEF/',
      '/extensions/b@w-123e4567-e89b-12d3-a456-426614174000@123e4567-e89b-12d3-a456-426614174001/',
      '/extensions/c@v1-not-a-digest/',
      '/extensions/a/',
    ])
  })
})

describe('color palette setting', () => {
  it.for([
    { saved: 'fennec', expected: 'fennec' },
    { saved: 'light', expected: 'light' },
    { saved: 'my-palette', expected: 'my-palette' },
    { saved: 'custom_my-palette', expected: 'my-palette' },
  ])('migrates saved palette $saved to $expected', ({ saved, expected }) => {
    const setting = CORE_SETTINGS.find(({ id }) => id === 'Comfy.ColorPalette')

    expect(setting?.migrateDeprecatedValue?.(saved)).toBe(expected)
  })
})

describe('templates sort setting', () => {
  it.for([
    { saved: 'default', expected: 'newest' },
    { saved: 'popular', expected: 'popular' },
    { saved: 'alphabetical', expected: 'alphabetical' },
  ])('migrates saved sort $saved to $expected', ({ saved, expected }) => {
    const setting = CORE_SETTINGS.find(
      ({ id }) => id === 'Comfy.Templates.SortBy',
    )

    expect(setting?.migrateDeprecatedValue?.(saved)).toBe(expected)
  })
})
