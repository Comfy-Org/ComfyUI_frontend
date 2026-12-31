import type { DetachedWindowAPI } from 'happy-dom'
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { computed } from 'vue'

import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

const SYFT_SRC = 'https://cdn.sy-d.io/syftnext/syft.umd.js'

async function importProvider() {
  const [{ SyftTelemetryProvider }, { useCurrentUser }] = await Promise.all([
    import('@/platform/telemetry/providers/cloud/SyftTelemetryProvider'),
    import('@/platform/auth/composables/useCurrentUser'),
  ])
  return { SyftTelemetryProvider, useCurrentUser }
}

function installSyftSpy(): SyftDataClient {
  const syft = {
    identify: vi.fn(),
    signup: vi.fn(),
    track: vi.fn(),
    page: vi.fn(),
  } satisfies SyftDataClient

  window.syft = syft
  return syft
}

function mockScriptAppend() {
  return vi
    .spyOn(document.head, 'appendChild')
    .mockImplementation(<T extends Node>(node: T) => node)
}

function syftStub(): SyftDataClient {
  const syft = window.syft
  if (!syft || !('identify' in syft)) {
    throw new Error('Expected a full Syft client on window')
  }
  return syft
}

function failScript(
  appendChild: ReturnType<typeof mockScriptAppend>,
  index: number,
) {
  const script = appendChild.mock.calls[index]?.[0]
  if (!(script instanceof HTMLScriptElement)) {
    throw new Error('Expected Syft script to be appended')
  }
  script.dispatchEvent(new Event('error'))
}

describe('SyftTelemetryProvider', () => {
  const documentListeners: Parameters<typeof document.addEventListener>[] = []

  beforeEach(() => {
    vi.resetModules()
    const addEventListener = document.addEventListener.bind(document)
    vi.spyOn(document, 'addEventListener').mockImplementation(
      (...args: Parameters<typeof document.addEventListener>) => {
        documentListeners.push(args)
        addEventListener(...args)
      },
    )
    document.head.innerHTML = ''
    window.__CONFIG__ = {}
    window.syft = undefined
    window.syftc = undefined
  })

  afterEach(() => {
    documentListeners
      .splice(0)
      .forEach(([type, listener, options]) =>
        document.removeEventListener(type, listener, options),
      )
  })

  it('loads the Syft SDK once when a source id is configured', async () => {
    const { SyftTelemetryProvider } = await importProvider()
    useRemoteConfigStore().acceptConfig(
      { syftdata_source_id: 'src-123' },
      false,
    )
    const appendChild = mockScriptAppend()

    new SyftTelemetryProvider()

    expect(appendChild).toHaveBeenCalledTimes(1)
    const appended = appendChild.mock.calls[0]?.[0]
    assert.instanceOf(
      appended,
      HTMLScriptElement,
      'Expected Syft script to be appended',
    )

    expect(window.syftc).toEqual({
      sourceId: 'src-123',
      trackOutboundLinks: false,
    })
    expect(appended.src).toBe(SYFT_SRC)
  })

  it('clears the stub after SDK load failure so later calls can retry', async () => {
    const { SyftTelemetryProvider } = await importProvider()
    useRemoteConfigStore().acceptConfig(
      { syftdata_source_id: 'src-123' },
      false,
    )
    const appendChild = mockScriptAppend()
    const provider = new SyftTelemetryProvider()

    failScript(appendChild, 0)
    await Promise.resolve()

    expect(window.syft).toBeUndefined()

    provider.trackAuth({
      email: 'retry@example.com',
      is_new_user: false,
      method: 'email',
    })

    expect(appendChild).toHaveBeenCalledTimes(2)
    expect(syftStub().q).toContainEqual([
      'identify',
      'retry@example.com',
      { source: 'login', method: 'email' },
    ])
  })

  it('replays a pending identify with its original traits after SDK load failure', async () => {
    const { SyftTelemetryProvider } = await importProvider()
    useRemoteConfigStore().acceptConfig(
      { syftdata_source_id: 'src-123' },
      false,
    )
    const appendChild = mockScriptAppend()

    new SyftTelemetryProvider().trackAuth({
      email: 'new@example.com',
      is_new_user: true,
      method: 'google',
    })

    failScript(appendChild, 0)
    await Promise.resolve()

    expect(appendChild).toHaveBeenCalledTimes(2)
    expect(syftStub().q).toContainEqual([
      'identify',
      'new@example.com',
      { source: 'signup', method: 'google' },
    ])
  })

  it('replays at most once but still allows a later manual retry', async () => {
    const { SyftTelemetryProvider, useCurrentUser } = await importProvider()
    useRemoteConfigStore().acceptConfig(
      { syftdata_source_id: 'src-123' },
      false,
    )
    const appendChild = mockScriptAppend()
    useCurrentUser().userEmail = computed(() => 'restored@example.com')
    const provider = new SyftTelemetryProvider()

    provider.trackUserLoggedIn()

    failScript(appendChild, 0)
    await Promise.resolve()
    failScript(appendChild, 1)
    await Promise.resolve()

    expect(appendChild).toHaveBeenCalledTimes(2)
    expect(window.syft).toBeUndefined()

    provider.trackUserLoggedIn()

    expect(appendChild).toHaveBeenCalledTimes(3)
    expect(syftStub().q).toContainEqual([
      'identify',
      'restored@example.com',
      { source: 'login' },
    ])
  })

  it('leaves an externally installed client untouched on script error', async () => {
    const { SyftTelemetryProvider } = await importProvider()
    useRemoteConfigStore().acceptConfig(
      { syftdata_source_id: 'src-123' },
      false,
    )
    const appendChild = mockScriptAppend()

    new SyftTelemetryProvider().trackAuth({
      email: 'new@example.com',
      is_new_user: true,
      method: 'google',
    })

    const syft = installSyftSpy()

    failScript(appendChild, 0)
    await Promise.resolve()

    expect(window.syft).toBe(syft)
    expect(appendChild).toHaveBeenCalledTimes(1)
  })

  it('rejects pending fetchID promises when the SDK fails to load', async () => {
    const { SyftTelemetryProvider } = await importProvider()
    useRemoteConfigStore().acceptConfig(
      { syftdata_source_id: 'src-123' },
      false,
    )
    const appendChild = mockScriptAppend()

    new SyftTelemetryProvider()
    const pending = syftStub().fetchID?.('anonymousId')

    failScript(appendChild, 0)

    await expect(pending).rejects.toThrow('Script failed to load')
  })

  it('bootstraps on the first call after the source id arrives', async () => {
    const { SyftTelemetryProvider } = await importProvider()
    const appendChild = mockScriptAppend()
    const provider = new SyftTelemetryProvider()

    expect(appendChild).not.toHaveBeenCalled()
    expect(window.syftc).toBeUndefined()

    useRemoteConfigStore().acceptConfig(
      { syftdata_source_id: 'src-123' },
      false,
    )
    provider.trackAuth({
      email: 'late@example.com',
      is_new_user: false,
      method: 'email',
    })

    expect(appendChild).toHaveBeenCalledTimes(1)
    expect(window.syftc).toEqual({
      sourceId: 'src-123',
      trackOutboundLinks: false,
    })
    expect(syftStub().q).toContainEqual([
      'identify',
      'late@example.com',
      { source: 'login', method: 'email' },
    ])
  })

  it('keeps Syft from cancelling and replaying link clicks, even when GTM asked it to track them', async () => {
    const { SyftTelemetryProvider } = await importProvider()
    useRemoteConfigStore().acceptConfig(
      { syftdata_source_id: 'src-123' },
      false,
    )
    window.syftc = { trackOutboundLinks: true }
    mockScriptAppend()

    new SyftTelemetryProvider()

    expect(window.syftc).toEqual({
      sourceId: 'src-123',
      trackOutboundLinks: false,
    })
  })

  it('preserves an existing opt-out flag when writing the source id', async () => {
    const { SyftTelemetryProvider } = await importProvider()
    useRemoteConfigStore().acceptConfig(
      { syftdata_source_id: 'src-123' },
      false,
    )
    window.syftc = { enabled: false }
    mockScriptAppend()

    new SyftTelemetryProvider()

    expect(window.syftc).toEqual({
      enabled: false,
      sourceId: 'src-123',
      trackOutboundLinks: false,
    })
  })

  it('skips identify when Syft installed its disabled-mode client', async () => {
    const { SyftTelemetryProvider } = await importProvider()
    useRemoteConfigStore().acceptConfig(
      { syftdata_source_id: 'src-123' },
      false,
    )
    const appendChild = mockScriptAppend()
    const disabledClient = { enable: vi.fn() }
    window.syft = disabledClient
    const provider = new SyftTelemetryProvider()

    expect(() =>
      provider.trackAuth({
        email: 'optedout@example.com',
        is_new_user: false,
        method: 'email',
      }),
    ).not.toThrow()
    expect(window.syft).toBe(disabledClient)
    expect(appendChild).not.toHaveBeenCalled()
  })

  it('does not touch the current user store during construction', async () => {
    const { SyftTelemetryProvider, useCurrentUser } = await importProvider()
    useRemoteConfigStore().acceptConfig(
      { syftdata_source_id: 'src-123' },
      false,
    )
    mockScriptAppend()

    new SyftTelemetryProvider()

    expect(useCurrentUser).not.toHaveBeenCalled()
  })

  it('preserves an existing GTM-loaded Syft client and script', async () => {
    const { SyftTelemetryProvider } = await importProvider()
    useRemoteConfigStore().acceptConfig(
      { syftdata_source_id: 'src-123' },
      false,
    )
    const syft = installSyftSpy()
    const appendChild = mockScriptAppend()

    new SyftTelemetryProvider()

    expect(window.syft).toBe(syft)
    expect(appendChild).not.toHaveBeenCalled()
  })

  it('identifies new auth users with signup source and normalized email', async () => {
    const { SyftTelemetryProvider } = await importProvider()
    useRemoteConfigStore().acceptConfig(
      { syftdata_source_id: 'src-123' },
      false,
    )
    mockScriptAppend()

    new SyftTelemetryProvider().trackAuth({
      email: ' New@Example.COM ',
      is_new_user: true,
      method: 'google',
    })

    expect(syftStub().q).toContainEqual([
      'identify',
      'new@example.com',
      { source: 'signup', method: 'google' },
    ])
  })

  it('identifies returning auth users with login source', async () => {
    const { SyftTelemetryProvider } = await importProvider()
    const syft = installSyftSpy()

    new SyftTelemetryProvider().trackAuth({
      email: 'back@example.com',
      is_new_user: false,
      method: 'github',
    })

    expect(syft.identify).toHaveBeenCalledWith('back@example.com', {
      source: 'login',
      method: 'github',
    })
    expect(syft.signup).not.toHaveBeenCalled()
  })

  it('defaults unknown auth state to login source', async () => {
    const { SyftTelemetryProvider } = await importProvider()
    const syft = installSyftSpy()

    new SyftTelemetryProvider().trackAuth({
      email: 'unknown@example.com',
      method: 'email',
    })

    expect(syft.identify).toHaveBeenCalledWith('unknown@example.com', {
      source: 'login',
      method: 'email',
    })
  })

  it('skips auth tracking when email is unavailable', async () => {
    const { SyftTelemetryProvider } = await importProvider()
    const syft = installSyftSpy()

    new SyftTelemetryProvider().trackAuth({
      is_new_user: true,
      method: 'email',
    })

    expect(syft.identify).not.toHaveBeenCalled()
    expect(syft.signup).not.toHaveBeenCalled()
  })

  it('identifies restored sessions from the current user store', async () => {
    const { SyftTelemetryProvider, useCurrentUser } = await importProvider()
    useRemoteConfigStore().acceptConfig(
      { syftdata_source_id: 'src-123' },
      false,
    )
    mockScriptAppend()
    useCurrentUser().userEmail = computed(() => 'Restored@Example.com')
    vi.mocked(useCurrentUser).mockClear()

    new SyftTelemetryProvider().trackUserLoggedIn()

    expect(useCurrentUser).toHaveBeenCalled()
    expect(syftStub().q).toContainEqual([
      'identify',
      'restored@example.com',
      { source: 'login' },
    ])
  })

  it('does not immediately re-identify the same email after auth tracking', async () => {
    const { SyftTelemetryProvider, useCurrentUser } = await importProvider()
    const syft = installSyftSpy()
    useCurrentUser().userEmail = computed(() => 'new@example.com')
    const provider = new SyftTelemetryProvider()

    provider.trackAuth({
      email: 'new@example.com',
      is_new_user: true,
      method: 'google',
    })
    provider.trackUserLoggedIn()

    expect(syft.identify).toHaveBeenCalledTimes(1)
    expect(syft.identify).toHaveBeenCalledWith('new@example.com', {
      source: 'signup',
      method: 'google',
    })
    expect(syft.signup).not.toHaveBeenCalled()
  })

  describe('outbound link clicks', () => {
    const { happyDOM } = window as unknown as { happyDOM: DetachedWindowAPI }

    beforeEach(() => {
      document.body.innerHTML = ''
      happyDOM.settings.navigation.disableChildPageNavigation = true
      happyDOM.settings.navigation.disableMainFrameNavigation = true
      const page = window.location.href
      onTestFinished(() => {
        happyDOM.settings.navigation.disableChildPageNavigation = false
        happyDOM.settings.navigation.disableMainFrameNavigation = false
        happyDOM.setURL(page)
      })
    })

    async function arrangeLink(href: string, target = '_blank') {
      const { SyftTelemetryProvider } = await importProvider()
      useRemoteConfigStore().acceptConfig(
        { syftdata_source_id: 'src-123' },
        false,
      )
      const syft = installSyftSpy()
      new SyftTelemetryProvider()
      const link = document.createElement('a')
      link.href = href
      link.target = target
      const label = document.createElement('span')
      link.append(label)
      document.body.append(link)
      return { syft, link, label }
    }

    function userClick(target: Element, modifiers: MouseEventInit = {}) {
      const event = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        ...modifiers,
      })
      Object.defineProperty(event, 'isTrusted', { value: true })
      target.dispatchEvent(event)
      return event
    }

    it('reports one click on a link to another site once, and lets the click through', async () => {
      const { syft, link, label } = await arrangeLink(
        'https://platform.comfy.org/profile/billing?auto_top_up=manage',
      )
      const appHandler = vi.fn()
      link.addEventListener('click', appHandler)

      const click = userClick(label)

      expect(appHandler).toHaveBeenCalledTimes(1)
      expect(click.defaultPrevented).toBe(false)
      expect(syft.track).toHaveBeenCalledExactlyOnceWith(
        'OutboundLink Clicked',
        {
          href: 'https://platform.comfy.org/profile/billing?auto_top_up=manage',
        },
      )
    })

    it.for(
      ['_blank', '_self'].flatMap((target) =>
        [{}, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }].map(
          (modifiers) => ({ target, modifiers }),
        ),
      ),
    )(
      'reports a target=$target click with $modifiers once, and lets it through',
      async ({ target, modifiers }) => {
        const { syft, label } = await arrangeLink(
          'https://platform.comfy.org/',
          target,
        )

        const click = userClick(label, modifiers)

        expect(click.defaultPrevented).toBe(false)
        expect(syft.track).toHaveBeenCalledExactlyOnceWith(
          'OutboundLink Clicked',
          { href: 'https://platform.comfy.org/' },
        )
      },
    )

    it.for([
      { href: 'mailto:someone@example.com?subject=hi', reported: 'mailto:' },
      { href: 'tel:+15555550100', reported: 'tel:' },
    ])('reports $href as its scheme only', async ({ href, reported }) => {
      const { syft, label } = await arrangeLink(href)

      userClick(label)

      expect(syft.track).toHaveBeenCalledExactlyOnceWith(
        'OutboundLink Clicked',
        { href: reported },
      )
    })

    it.for([
      { name: 'a link on this site', href: '/settings' },
      { name: 'an in-page anchor', href: '#' },
    ])('reports nothing for $name', async ({ href }) => {
      const { syft, label } = await arrangeLink(href)

      userClick(label)

      expect(syft.track).not.toHaveBeenCalled()
    })

    it('reports nothing for a click a script dispatched', async () => {
      const { syft, label } = await arrangeLink('https://platform.comfy.org/')

      label.click()

      expect(syft.track).not.toHaveBeenCalled()
    })

    it('hides an invite token in the link it reports', async () => {
      const { syft, label } = await arrangeLink(
        'https://platform.comfy.org/join?invite=secret-token&x=1',
      )

      userClick(label)

      expect(syft.track).toHaveBeenCalledExactlyOnceWith(
        'OutboundLink Clicked',
        { href: 'https://platform.comfy.org/join?invite=[redacted]&x=1' },
      )
    })

    it('reports a click that an app handler stopped from bubbling', async () => {
      const { syft, label } = await arrangeLink('https://platform.comfy.org/')
      label.addEventListener('click', (event) => event.stopPropagation())

      userClick(label)

      expect(syft.track).toHaveBeenCalledExactlyOnceWith(
        'OutboundLink Clicked',
        { href: 'https://platform.comfy.org/' },
      )
    })

    it.for([
      {
        name: 'started with outbound tracking off',
        options: { trackOutboundLinks: false },
        sends: 1,
      },
      {
        name: 'started by GTM with outbound tracking on',
        options: {},
        sends: 0,
      },
      {
        name: 'started with automatic tracking off',
        options: { autoTrackEnabled: false },
        sends: 1,
      },
      {
        name: 'has no options yet (our queue stub)',
        options: undefined,
        sends: 1,
      },
    ])(
      'reports $sends click(s) when Syft $name',
      async ({ options, sends }) => {
        const { syft, label } = await arrangeLink('https://platform.comfy.org/')
        syft.options = options

        userClick(label)

        expect(syft.track).toHaveBeenCalledTimes(sends)
      },
    )

    it('reports nothing while Syft is opted out, and keeps it opted out', async () => {
      const { syft, label } = await arrangeLink('https://platform.comfy.org/')
      const optedOut = { enable: vi.fn() }
      window.syft = optedOut
      const uncaught = vi.fn()
      window.addEventListener('error', uncaught)
      onTestFinished(() => window.removeEventListener('error', uncaught))

      userClick(label)

      expect(uncaught).not.toHaveBeenCalled()
      expect(syft.track).not.toHaveBeenCalled()
      expect(optedOut.enable).not.toHaveBeenCalled()
      expect(window.syft).toBe(optedOut)
    })
  })
})
