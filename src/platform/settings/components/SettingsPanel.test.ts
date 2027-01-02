import { queryByAttribute, render } from '@testing-library/vue'
import { expect, it } from 'vitest'

import { i18n } from '@/i18n'

import SettingsPanel from './SettingsPanel.vue'

it('keeps the settings-panel style hook when no settings match', () => {
  render(SettingsPanel, {
    props: { settingGroups: [] },
    global: { plugins: [i18n] },
  })

  expect(
    queryByAttribute('data-part', document.body, 'settings-panel'),
  ).toHaveTextContent(i18n.global.t('g.noResultsFound'))
})
