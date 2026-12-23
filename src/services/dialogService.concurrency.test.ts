import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock(import('@/i18n'))

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: false,
}))

vi.mock(import('@/platform/billing/composables/useBillingContext'))

function flushQueue() {
  return new Promise((resolve) => setTimeout(resolve))
}

async function importDialogModules() {
  const [{ useDialogService }, { useDialogStore }] = await Promise.all([
    import('@/services/dialogService'),
    import('@/stores/dialogStore'),
  ])
  return { service: useDialogService(), dialogStore: useDialogStore() }
}

describe('dialogService global prompt FIFO queue', { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.useRealTimers()
    vi.resetModules()
  })

  it('settles both promises when two confirm() calls race', async () => {
    const { service, dialogStore } = await importDialogModules()

    const first = service.confirm({ title: 'First', message: 'first?' })
    const second = service.confirm({ title: 'Second', message: 'second?' })

    await flushQueue()

    expect(
      dialogStore.dialogStack.filter((d) => d.key === 'global-prompt'),
    ).toHaveLength(1)
    expect(dialogStore.dialogStack[0].title).toBe('First')

    const onConfirm = dialogStore.dialogStack[0].contentProps.onConfirm as (
      value?: boolean,
    ) => void
    onConfirm(true)
    dialogStore.closeDialog()
    await expect(first).resolves.toBe(true)

    await flushQueue()

    expect(dialogStore.dialogStack).toHaveLength(1)
    expect(dialogStore.dialogStack[0].title).toBe('Second')
    expect(dialogStore.dialogStack[0].contentProps.message).toBe('second?')

    dialogStore.closeDialog()
    await expect(second).resolves.toBeNull()
  })

  it('keeps FIFO order when prompt() is queued behind confirm()', async () => {
    const { service, dialogStore } = await importDialogModules()
    const { default: ConfirmationDialogContent } =
      await import('@/components/dialog/content/ConfirmationDialogContent.vue')
    const { default: PromptDialogContent } =
      await import('@/components/dialog/content/PromptDialogContent.vue')

    const confirmResult = service.confirm({
      title: 'Confirm',
      message: 'sure?',
    })
    const promptResult = service.prompt({
      title: 'Prompt',
      message: 'name?',
      defaultValue: 'initial',
    })

    await flushQueue()

    expect(dialogStore.dialogStack[0].component).toBe(ConfirmationDialogContent)

    dialogStore.closeDialog()
    await expect(confirmResult).resolves.toBeNull()

    await flushQueue()

    expect(dialogStore.dialogStack).toHaveLength(1)
    const promptDialog = dialogStore.dialogStack[0]
    expect(promptDialog.component).toBe(PromptDialogContent)
    expect(promptDialog.title).toBe('Prompt')
    expect(promptDialog.contentProps.defaultValue).toBe('initial')

    const onConfirm = promptDialog.contentProps.onConfirm as (
      value: string,
    ) => void
    onConfirm('typed value')
    dialogStore.closeDialog()
    await expect(promptResult).resolves.toBe('typed value')
  })

  it('closeDialog without a key settles the active promise as null and releases the queue', async () => {
    const { service, dialogStore } = await importDialogModules()

    const first = service.confirm({ title: 'Escaped', message: 'close me' })
    const second = service.confirm({ title: 'Following', message: 'next up' })

    await flushQueue()

    dialogStore.closeDialog()
    await expect(first).resolves.toBeNull()

    await flushQueue()

    expect(dialogStore.dialogStack[0].title).toBe('Following')

    dialogStore.closeDialog()
    await expect(second).resolves.toBeNull()
  })

  it('settles a cap-evicted prompt as null and releases the queue', async () => {
    const { service, dialogStore } = await importDialogModules()
    const filler = { render: () => null }

    for (let i = 0; i < 9; i++) {
      dialogStore.showDialog({ key: `filler-${i}`, component: filler })
    }

    const first = service.confirm({ title: 'Evicted', message: 'gone?' })
    const second = service.confirm({ title: 'Following', message: 'next up' })

    await flushQueue()

    expect(dialogStore.dialogStack).toHaveLength(10)
    expect(dialogStore.dialogStack[0].key).toBe('global-prompt')

    dialogStore.showDialog({ key: 'overflow', component: filler })

    await expect(first).resolves.toBeNull()

    await flushQueue()

    const promptDialog = dialogStore.dialogStack.find(
      (d) => d.key === 'global-prompt',
    )
    expect(promptDialog?.title).toBe('Following')

    dialogStore.closeDialog({ key: 'global-prompt' })
    await expect(second).resolves.toBeNull()
  })
})
