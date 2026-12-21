import { RuleTester } from 'oxlint/plugins-dev'
import { describe, it } from 'vitest'

import { noFloatingSettingWrite } from './noFloatingSettingWrite'

RuleTester.describe = describe
RuleTester.it = it

new RuleTester({
  languageOptions: { parserOptions: { lang: 'ts' } },
}).run('no-floating-setting-write', noFloatingSettingWrite, {
  valid: [
    {
      name: 'awaited, caught, background and unrelated set calls',
      code: `
async function save() {
  await settingStore.set('A', 1)
  await useSettingStore().set('A', 1)
}
void settingStore.set('A', 1).catch(() => {})
void settingStore.set('A', 1).then(() => {}, () => {})
void settingStore.set('A', 1).then(() => {}).catch(() => {})
const f = computed({
  get: () => 1,
  set(v) {
    return settingStore.setInBackground('A', v)
  }
})
settingStore.setInBackground('A', 1)
useSettingStore().setInBackground('A', 1)
void map.set('A', 1)
void settingStore.get('A')
const c = computed({
  get: () => settingStore.get('A'),
  set: (v) => settingStore.setInBackground('A', v)
})
const d = computed({ get: () => 1, set: (v) => map.set('A', v) })
const e = { save: () => settingStore.set('A', 1) }
const api = { set: (k, v) => useSettingStore().set(k, v) }
`,
    },
  ],
  invalid: [
    {
      name: 'voided set calls on the store',
      code: `
void settingStore.set('A', 1)
void useSettingStore().set('A', 1)
void this.settingStore.set('A', 1)
void deps.workspaceSettingStore.set('A', 1)
`,
      errors: [
        { messageId: 'floating' },
        { messageId: 'floating' },
        { messageId: 'floating' },
        { messageId: 'floating' },
      ],
    },
    {
      name: 'computed setter returning the set promise',
      code: `
const c = computed({
  get: () => settingStore.get('A'),
  set: (v) => settingStore.set('A', v)
})
`,
      errors: [{ messageId: 'floating' }],
    },
    {
      name: 'success-only chains and block-bodied computed setters',
      code: `
void settingStore.set('A', 1).then(() => {})
void settingStore.set('A', 1).finally(() => {})
const c = computed({
  get: () => 1,
  set: (v) => {
    return settingStore.set('A', v)
  }
})
const d = computed({
  get: () => 1,
  set(v) {
    return useSettingStore().set('A', v)
  }
})
`,
      errors: [
        { messageId: 'floating' },
        { messageId: 'floating' },
        { messageId: 'floating' },
        { messageId: 'floating' },
      ],
    },
  ],
})
