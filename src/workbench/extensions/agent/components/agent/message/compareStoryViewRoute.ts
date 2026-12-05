/**
 * Storybook has no ComfyUI server, so in-chat compare stories answer the
 * `/view` route themselves: `<img>` sources naming a known `filename` load the
 * matching fixture, and the Local freshness HEAD gets a `Last-Modified` from
 * before the job. Install in a decorator's setup; call the returned function
 * on unmount.
 */
export function installStoryViewRoute(
  files: Record<string, string>,
  lastModified: string
): () => void {
  function fixtureFor(value: string): string | undefined {
    try {
      const url = new URL(value, window.location.origin)
      if (!url.pathname.endsWith('/view')) return undefined
      return files[url.searchParams.get('filename') ?? '']
    } catch {
      return undefined
    }
  }

  const srcDescriptor = Object.getOwnPropertyDescriptor(
    HTMLImageElement.prototype,
    'src'
  )
  const setSrc = srcDescriptor?.set
  if (srcDescriptor && setSrc) {
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      ...srcDescriptor,
      set(this: HTMLImageElement, value: string) {
        setSrc.call(this, fixtureFor(value) ?? value)
      }
    })
  }

  const fetch = window.fetch
  window.fetch = (input, init) => {
    const href =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    if (init?.method === 'HEAD' && fixtureFor(href)) {
      return Promise.resolve(
        new Response(null, {
          status: 200,
          headers: { 'Last-Modified': lastModified }
        })
      )
    }
    return fetch(input, init)
  }

  return () => {
    if (srcDescriptor) {
      Object.defineProperty(HTMLImageElement.prototype, 'src', srcDescriptor)
    }
    window.fetch = fetch
  }
}
