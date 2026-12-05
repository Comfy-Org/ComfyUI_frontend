const MEDIA_ROUTE =
  /^(?:\/api)?\/(?:view|viewvideo|vhs\/viewvideo|vhs\/viewaudio|assets\/[^/?#]+\/content)(?:[?#]|$)/

export function isMediaRoute(route: string): boolean {
  return MEDIA_ROUTE.test(route)
}
