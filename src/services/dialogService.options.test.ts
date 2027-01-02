import { describe, expect, it, vi } from 'vitest'

vi.mock(import('@/i18n'))

vi.mock(import('@comfyorg/telemetry'))

import { useDialogService } from '@/services/dialogService'
import { useDialogStore } from '@/stores/dialogStore'

describe('dialogService dialog options', () => {
  it("prompt() opens at size 'md'", async () => {
    const result = useDialogService().prompt({ title: 'T', message: 'M' })
    await vi.waitFor(() =>
      expect(useDialogStore().showDialog).toHaveBeenCalled(),
    )
    const [args] = vi.mocked(useDialogStore().showDialog).mock.calls[0]
    expect(args.dialogComponentProps?.size).toBe('md')
    args.dialogComponentProps?.onRemoved?.()
    await expect(result).resolves.toBeNull()
  })

  it("confirm() opens at size 'md'", async () => {
    const result = useDialogService().confirm({ title: 'T', message: 'M' })
    await vi.waitFor(() =>
      expect(useDialogStore().showDialog).toHaveBeenCalled(),
    )
    const [args] = vi.mocked(useDialogStore().showDialog).mock.calls[0]
    expect(args.dialogComponentProps?.size).toBe('md')
    args.dialogComponentProps?.onRemoved?.()
    await expect(result).resolves.toBeNull()
  })

  it('confirm() opens under its own stack key when the caller passes one', async () => {
    const service = useDialogService()
    const shared = service.confirm({ title: 'T', message: 'M' })
    const ownKey = service.confirm({
      key: 'global-desktop-login-confirm',
      title: 'T2',
      message: 'M2',
    })
    await vi.waitFor(() =>
      expect(useDialogStore().showDialog).toHaveBeenCalledTimes(2),
    )
    const calls = vi.mocked(useDialogStore().showDialog).mock.calls
    const keys = calls.slice(-2).map(([args]) => args.key)
    expect(
      new Set(keys),
      'a shared key would make showDialog reuse the open prompt and drop the second resolver, leaving its promise pending forever',
    ).toEqual(new Set(['global-prompt', 'global-desktop-login-confirm']))

    for (const [args] of calls.slice(-2)) {
      args.dialogComponentProps?.onRemoved?.()
    }
    await expect(Promise.all([shared, ownKey])).resolves.toEqual([null, null])
  })

  it('a caller-supplied key does not wait behind an open shared prompt', async () => {
    const service = useDialogService()
    const shared = service.prompt({ title: 'T', message: 'M' })
    await vi.waitFor(() =>
      expect(useDialogStore().showDialog).toHaveBeenCalledTimes(1),
    )

    const ownKey = service.confirm({
      key: 'global-desktop-login-confirm',
      title: 'T2',
      message: 'M2',
    })
    await vi.waitFor(() =>
      expect(useDialogStore().showDialog).toHaveBeenCalledTimes(2),
    )
    const [ownKeyArgs] = vi.mocked(useDialogStore().showDialog).mock.calls[1]
    ownKeyArgs.dialogComponentProps?.onRemoved?.()
    await expect(
      ownKey,
      'the own-key confirm must settle while the shared prompt is still open',
    ).resolves.toBeNull()

    const [sharedArgs] = vi.mocked(useDialogStore().showDialog).mock.calls[0]
    sharedArgs.dialogComponentProps?.onRemoved?.()
    await expect(shared).resolves.toBeNull()
  })

  it('serializes two concurrent confirms that share one caller-supplied key', async () => {
    const service = useDialogService()
    const options = { key: 'global-desktop-login-confirm', message: 'M' }

    const first = service.confirm({ ...options, title: 'First' })
    const second = service.confirm({ ...options, title: 'Second' })

    await vi.waitFor(() =>
      expect(useDialogStore().showDialog).toHaveBeenCalledTimes(1),
    )
    expect(
      vi.mocked(useDialogStore().showDialog).mock.calls[0][0].title,
      'showDialog reuses an open dialog by key, so the second confirm must wait rather than have its resolver dropped',
    ).toBe('First')

    vi.mocked(
      useDialogStore().showDialog,
    ).mock.calls[0][0].dialogComponentProps?.onRemoved?.()
    await expect(first).resolves.toBeNull()

    await vi.waitFor(() =>
      expect(useDialogStore().showDialog).toHaveBeenCalledTimes(2),
    )
    expect(vi.mocked(useDialogStore().showDialog).mock.calls[1][0].title).toBe(
      'Second',
    )
    vi.mocked(
      useDialogStore().showDialog,
    ).mock.calls[1][0].dialogComponentProps?.onRemoved?.()
    await expect(second).resolves.toBeNull()
  })

  it('releases the FIFO queue when showDialog throws for the head prompt', async () => {
    vi.mocked(useDialogStore().showDialog).mockImplementationOnce(() => {
      throw new Error('boom')
    })
    const service = useDialogService()

    await expect(service.prompt({ title: 'T', message: 'M' })).rejects.toThrow(
      'boom',
    )

    const result = service.confirm({ title: 'T2', message: 'M2' })
    await vi.waitFor(() =>
      expect(useDialogStore().showDialog).toHaveBeenCalledTimes(2),
    )
    const [args] = vi.mocked(useDialogStore().showDialog).mock.calls[1]
    args.dialogComponentProps?.onRemoved?.()
    await expect(result).resolves.toBeNull()
  })

  it("showExecutionErrorDialog() opens at size 'lg'", () => {
    useDialogService().showExecutionErrorDialog({
      exception_type: 'RuntimeError',
      exception_message: 'boom',
      node_id: 1,
      node_type: 'KSampler',
      traceback: ['line 1', 'line 2'],
    })
    const [args] = vi.mocked(useDialogStore().showDialog).mock.calls[0]
    expect(args.dialogComponentProps?.size).toBe('lg')
  })

  it("showErrorDialog() opens at size 'lg'", () => {
    useDialogService().showErrorDialog(new Error('boom'))
    const [args] = vi.mocked(useDialogStore().showDialog).mock.calls[0]
    expect(args.dialogComponentProps?.size).toBe('lg')
  })

  it('showLayoutDialog() defaults to headless', () => {
    const Component = { template: '<div />' }
    useDialogService().showLayoutDialog({
      key: 'layout-test',
      component: Component,
      props: {},
    })
    const [args] = vi.mocked(useDialogStore().showDialog).mock.calls[0]
    expect(args.dialogComponentProps?.headless).toBe(true)
  })

  it('showLayoutDialog() lets callers override the defaults', () => {
    const Component = { template: '<div />' }
    useDialogService().showLayoutDialog({
      key: 'layout-override-test',
      component: Component,
      props: {},
      dialogComponentProps: { closable: false, headless: false },
    })
    const [args] = vi.mocked(useDialogStore().showDialog).mock.calls[0]
    expect(args.dialogComponentProps?.closable).toBe(false)
    expect(args.dialogComponentProps?.headless).toBe(false)
  })

  it('showSmallLayoutDialog() hugs flush sections', () => {
    const Component = { template: '<div />' }
    useDialogService().showSmallLayoutDialog({
      key: 'small-layout-test',
      component: Component,
    })
    const [args] = vi.mocked(useDialogStore().showDialog).mock.calls[0]
    expect(args.dialogComponentProps?.flush).toBe(true)
    expect(args.dialogComponentProps?.size).toBe('fit')
  })
})

describe('dialogService error dialog extension hint', () => {
  function shownExtensionFile(stack: string) {
    const error = new Error('User not authenticated')
    error.stack = stack
    useDialogService().showErrorDialog(error)
    const calls = vi.mocked(useDialogStore().showDialog).mock.calls
    const [args] = calls[calls.length - 1]
    const props = args.props as { error: { extensionFile?: string } }
    return props.error.extensionFile
  }

  it('does not blame an extension that only wraps the core call that threw', () => {
    expect(
      shownExtensionFile(
        [
          'Error: User not authenticated',
          '    at ComfyApp.queuePrompt (http://127.0.0.1:8188/assets/index-abc.js:10:20)',
          '    at async app.queuePrompt (http://127.0.0.1:8188/extensions/cg-use-everywhere/use_everywhere.js:42:7)',
          '    at async app.queuePrompt (http://127.0.0.1:8188/extensions/rgthree-comfy/rgthree.js:99:3)',
        ].join('\n'),
      ),
    ).toBeUndefined()
  })

  it('names the extension script the error was thrown from', () => {
    expect(
      shownExtensionFile(
        [
          'TypeError: x is undefined',
          '    at onExecuted (http://127.0.0.1:8188/extensions/rgthree-comfy/rgthree.js:99:3)',
          '    at ComfyApp.run (http://127.0.0.1:8188/assets/index-abc.js:10:20)',
        ].join('\n'),
      ),
    ).toBe('/extensions/rgthree-comfy/rgthree.js')
  })

  it('reads the throwing frame from a Firefox stack', () => {
    expect(
      shownExtensionFile(
        [
          'onExecuted@http://127.0.0.1:8188/extensions/my.js-pack(1)/widgets.js:5:9',
          'run@http://127.0.0.1:8188/assets/index-abc.js:10:20',
        ].join('\n'),
      ),
    ).toBe('/extensions/my.js-pack(1)/widgets.js')
  })
})
