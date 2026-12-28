import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { readPersistedDraftPayloads } from '@e2e/fixtures/utils/draftStorage'
import type { Page } from '@playwright/test'

async function save(page: Page, data: string, refuse = false) {
  await page.evaluate(
    async ({ data, refuse }) => {
      const store = document
        .getElementById('vue-app')
        ?.__vue_app__?.config.globalProperties.$pinia._s.get('workflowDraftV2')
      if (!store) throw new Error('Draft store unavailable')
      const put = IDBObjectStore.prototype.put
      const set = Storage.prototype.setItem
      try {
        await new Promise<void>((resolve, reject) => {
          if (refuse) {
            IDBObjectStore.prototype.put = function (...args) {
              if (this.name === 'payloads')
                throw new DOMException('Full', 'QuotaExceededError')
              return put.apply(this, args)
            }
            Storage.prototype.setItem = function (key, value) {
              if (key.startsWith('Comfy.Workflow.Draft.v3:')) {
                resolve()
                throw new DOMException('Full', 'QuotaExceededError')
              }
              set.call(this, key, value)
            }
          } else {
            const channel = new BroadcastChannel('comfy-workflow-drafts')
            let draftId: string | undefined
            channel.onmessage = ({ data: message }) => {
              if (message.type === 'put' && message.payload.data === data)
                draftId = message.id
              if (
                message.type === 'settled' &&
                draftId &&
                message.id === draftId
              ) {
                channel.close()
                resolve()
              }
            }
          }
          if (
            !store.saveDraft('workflows/Orchid.json', data, {
              name: 'Orchid',
              isTemporary: true,
            })
          )
            reject(new Error('Draft refused'))
        })
      } finally {
        IDBObjectStore.prototype.put = put
        Storage.prototype.setItem = set
      }
    },
    { data, refuse },
  )
}

const a = '{"revision":"A"}'
const b = '{"revision":"B"}'

async function failAfterPeerSave(page: Page, attempt: string) {
  const peer = await page.context().newPage()
  await peer.goto(page.url())
  await peer.waitForFunction(() =>
    document
      .getElementById('vue-app')
      ?.__vue_app__?.config.globalProperties.$pinia._s.has('workflowDraftV2'),
  )

  await save(page, a)
  await peer.waitForFunction(
    (expected) =>
      document
        .getElementById('vue-app')
        ?.__vue_app__?.config.globalProperties.$pinia._s.get('workflowDraftV2')
        ?.getDraft('workflows/Orchid.json')?.data === expected,
    a,
  )
  await save(peer, b)
  const disk = () => readPersistedDraftPayloads(page)
  await expect.poll(disk).toContainEqual(
    expect.objectContaining({
      payload: expect.objectContaining({ data: b }),
    }),
  )
  await save(page, attempt, true)
  await expect.poll(disk).toContainEqual(
    expect.objectContaining({
      payload: expect.objectContaining({ data: b }),
    }),
  )
}

// https://linear.app/comfyorg/issue/PM-2910
test('warns when restoring an overwritten draft fails', async ({
  comfyPage,
}) => {
  await failAfterPeerSave(comfyPage.page, a)
  const warning = comfyPage.toast.toastErrors.filter({
    hasText: 'Failed to save workflow draft',
  })
  await expect(warning).toHaveCount(1)
  await expect(warning).toContainText('Orchid')
})

test('stays quiet when the peer already saved the draft', async ({
  comfyPage,
}) => {
  await failAfterPeerSave(comfyPage.page, b)
  await expect(
    comfyPage.toast.toastErrors.filter({
      hasText: 'Failed to save workflow draft',
    }),
  ).toHaveCount(0)
})
