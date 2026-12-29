import { describe, expect, it } from 'vitest'

import { useRemoteConfigStore } from './remoteConfigStore'

type RemoteConfigStore = ReturnType<typeof useRemoteConfigStore>

describe('useRemoteConfigStore', () => {
  it('preserves the disabled assets flag during invalidation', () => {
    const store = useRemoteConfigStore()
    store.acceptConfig({ assets: false }, false)

    store.invalidate()

    expect(store.config.assets).toBe(false)
  })

  it.for([401, 403])(
    'preserves disabled assets and clears the Agent grant on HTTP %i',
    (status) => {
      const store = useRemoteConfigStore()
      store.acceptConfig(
        { assets: false, 'agent-in-app-experience': true },
        true,
      )

      store.failLoad(true, { reason: 'http', status })

      expect(store.config).toEqual({ assets: false })
      expect(store.agentGrant).toBeUndefined()
      expect(store.errorStatus).toBe(status)
    },
  )

  it.for([
    {
      name: 'unloaded',
      act: (store: RemoteConfigStore) => store.invalidate(),
      loaded: false,
    },
    {
      name: 'anonymous',
      act: (store: RemoteConfigStore) => store.acceptConfig({}, false),
      loaded: false,
    },
    {
      name: 'authenticated',
      act: (store: RemoteConfigStore) => store.acceptConfig({}, true),
      loaded: true,
    },
    {
      name: 'authenticated then reloading',
      act: (store: RemoteConfigStore) => {
        store.acceptConfig({}, true)
        store.beginAuthenticatedLoad()
      },
      loaded: false,
    },
    {
      name: 'authenticated then an anonymous read failed',
      act: (store: RemoteConfigStore) => {
        store.acceptConfig({}, true)
        store.failLoad(false)
      },
      loaded: true,
    },
    {
      name: 'authenticated then an authenticated read failed',
      act: (store: RemoteConfigStore) => {
        store.acceptConfig({}, true)
        store.failLoad(true)
      },
      loaded: false,
    },
  ])('isAuthenticatedConfigLoaded is $loaded when $name', ({ act, loaded }) => {
    const store = useRemoteConfigStore()

    act(store)

    expect(store.isAuthenticatedConfigLoaded).toBe(loaded)
  })
})
