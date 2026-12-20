import { beforeEach, describe, expect, it } from 'vitest'

import mainMessages from './locales/en/main.json' with { type: 'json' }

import { i18n, t, te } from './i18n'

beforeEach(function activateEnglishBecauseTeReadsOnlyTheActiveLocale() {
  i18n.global.locale.value = 'en'
})

describe('locale keys referenced from source, against the real unmocked catalog', () => {
  it.for([
    ['g.selected'],
    ['toastMessages.extraResourcesUploadFailed'],
    ['assetBrowser.downloadFailed'],
    ['menuLabels.Paste with Connect'],
  ])('%s resolves instead of echoing the key path', ([key]) => {
    expect(te(key)).toBe(true)
    expect(t(key)).not.toBe(key)
  })

  it('interpolates the asset name into assetBrowser.downloadFailed', () => {
    expect(
      t('assetBrowser.downloadFailed', { name: 'sd_xl_base.safetensors' }),
    ).toContain('sd_xl_base.safetensors')
  })
})

describe('main.json', () => {
  it.for([['commands'], ['nodeDefs'], ['settings']])(
    'leaves %s to the generated catalog',
    ([namespace]) => {
      expect(mainMessages).not.toHaveProperty(namespace)
    },
  )
})
