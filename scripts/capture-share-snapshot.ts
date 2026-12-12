import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs, promisify } from 'node:util'
import { gzipSync } from 'node:zlib'

import { isMainModule } from '@comfyorg/ci/isMainModule'
import { chromium } from '@playwright/test'
import type { Browser, BrowserContext, Page } from '@playwright/test'

const USAGE = `Usage:
  pnpm capture:share-snapshot --share <share id> --base-url <Cloud URL> --out <folder> [--upload gs://<private asset bucket>] [--profile <Chrome profile folder>]
  pnpm capture:share-snapshot --share <share id> --remove gs://<private asset bucket>

Opens <Cloud URL>/?share=<share id>&preview=1 as a signed-out visitor, once at
1600x900 and once on a 390x664 phone, waits until the graph and its pictures are
drawn, and writes <folder>/desktop.html and <folder>/phone.html. It writes
nothing when either page did not load the share's own graph. Event handler
attributes and javascript: links are left out of the copy. Media queries are
settled for the saved window size, so the copy keeps its layout wherever it is
shown. Pictures taken of the page leave out anything fixed on top of them, such
as the signed-out "Sign in to run" banner. The page loader shows the phone copy
in a portrait window and the desktop copy otherwise, scaled to fit the window.

Cloud's API serves the copies at /api/signed_out/shares/<share id>/snapshot/desktop
and /phone from snapshots/<share id>/ in the private asset bucket, only while the
share is on the signed-out list.

--upload writes both files to snapshots/<share id>/desktop.html and phone.html
in that bucket, as text/html. It only writes: it never reads or lists the bucket.

--profile starts each browser from a copy of that Chrome profile folder, with
its cookies and site data for <Cloud URL> cleared.

--remove deletes both files from snapshots/<share id>/ in that bucket, again
without reading or listing it. Run it when the share is unlisted, deleted or
taken off the signed-out list.
`

const SHARE_ID = /^[0-9a-f]{12}$/
const BUCKET = /^gs:\/\/[a-z0-9][a-z0-9._-]*$/
const SETTLE_TIMEOUT_MS = 30_000
const QUIET_MS = 1_000
const LOAD_TIMEOUT_MS = 180_000

type SizeName = 'desktop' | 'phone'

interface Size {
  name: SizeName
  width: number
  height: number
  deviceScaleFactor: number
  mobile: boolean
  userAgent?: string
}

const SIZES: readonly Size[] = [
  {
    name: 'desktop',
    width: 1600,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false
  },
  {
    name: 'phone',
    width: 390,
    height: 664,
    deviceScaleFactor: 2,
    mobile: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
  }
]

interface Options {
  shareId: string
  baseUrl: URL
  outDir: string
  upload?: string
  profile?: string
}

interface Removal {
  shareId: string
  bucket: string
}

interface Shot {
  clip: { x: number; y: number; width: number; height: number }
  scale: 'css' | 'device'
}

interface CapturedDocument {
  html: string
  css: string
  documentCss: string
  htmlClass: string
  htmlStyle: string
  bodyClass: string
  bodyStyle: string
  view: { offset: [number, number]; scale: number }
  viewport: [number, number]
  background: string
  shots: Shot[]
}

function refuse(message: string): never {
  process.stderr.write(`${message}\n\n${USAGE}`)
  process.exit(2)
}

const FLAGS = {
  share: { type: 'string' },
  'base-url': { type: 'string' },
  out: { type: 'string' },
  upload: { type: 'string' },
  profile: { type: 'string' },
  remove: { type: 'string' }
} as const

type Flags = ReturnType<typeof readFlags>

function readFlags(argv: string[]) {
  try {
    return parseArgs({ args: argv, options: FLAGS }).values
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error))
  }
}

function checked(
  value: string | undefined,
  valid: (value: string) => boolean,
  message: string
): string {
  if (value === undefined || !valid(value)) refuse(message)
  return value
}

function checkedShareId(flags: Flags): string {
  return checked(
    flags.share,
    (value) => SHARE_ID.test(value),
    '--share must be a share id: 12 lowercase hex characters'
  )
}

function checkedBucket(value: string, flag: string): string {
  return checked(
    value,
    (bucket) => BUCKET.test(bucket),
    `${flag} must be a bucket, as gs://<bucket name>`
  )
}

function parseRemoval(flags: Flags & { remove: string }): Removal {
  return {
    shareId: checkedShareId(flags),
    bucket: checkedBucket(flags.remove, '--remove')
  }
}

export function captureOptions(argv: string[]): Options {
  return parseOptions(readFlags(argv))
}

function parseOptions(flags: Flags): Options {
  return {
    shareId: checkedShareId(flags),
    baseUrl: new URL(
      checked(
        flags['base-url'],
        (value) =>
          URL.canParse(value) && /^https?:$/.test(new URL(value).protocol),
        '--base-url must be an http or https URL'
      )
    ),
    outDir: resolve(checked(flags.out, Boolean, '--out is required')),
    upload:
      flags.upload === undefined
        ? undefined
        : checkedBucket(flags.upload, '--upload'),
    profile:
      flags.profile === undefined
        ? undefined
        : resolve(checked(flags.profile, Boolean, '--profile must be a folder'))
  }
}

function captureDocument(): CapturedDocument {
  const dynamicPart =
    /::?-(webkit|moz)-[a-zA-Z-]+(\([^)]*\))?|::[a-zA-Z-]+(\([^)]*\))?|:(hover|focus|focus-visible|focus-within|active|visited|target|placeholder-shown|autofill|open|popover-open|modal|user-invalid|user-valid)\b/g

  const splitSelectorList = (text: string) => {
    const parts: string[] = []
    let depth = 0
    let start = 0
    for (let index = 0; index < text.length; index++) {
      const char = text[index]
      if (char === '(' || char === '[') depth++
      else if (char === ')' || char === ']') depth--
      else if (char === ',' && depth === 0) {
        parts.push(text.slice(start, index))
        start = index + 1
      }
    }
    parts.push(text.slice(start))
    return parts.map((part) => part.trim()).filter(Boolean)
  }

  const matches = (selector: string): boolean | undefined => {
    try {
      return document.querySelector(selector) !== null
    } catch {
      return undefined
    }
  }

  const isUsed = (selectorText: string) =>
    splitSelectorList(selectorText).some((selector) => {
      if (matches(selector)) return true
      const stripped = selector.replace(dynamicPart, '').trim()
      if (!stripped || /[>+~]\s*$/.test(stripped))
        return matches(stripped.replace(/[>+~]\s*$/, '') || '*') ?? true
      return matches(stripped) ?? false
    })

  const absoluteUrls = (cssText: string, base: string | null) =>
    base
      ? cssText.replace(
          /url\((["']?)([^"')]+)\1\)/g,
          (whole, quote: string, url: string) =>
            /^([a-z]+:|\/|#)/i.test(url)
              ? whole
              : `url(${quote}${new URL(url, base).href}${quote})`
        )
      : cssText

  const grouped = (
    rule: CSSGroupingRule,
    inner: string[],
    base: string | null
  ): string[] => {
    if (rule instanceof CSSMediaRule)
      return window.matchMedia(rule.media.mediaText).matches ? inner : []
    const own = rule instanceof CSSStyleRule ? rule.style.cssText : ''
    if (!own && !inner.length) return []
    const head = rule.cssText.slice(0, rule.cssText.indexOf('{'))
    return [absoluteUrls(`${head}{${own}${inner.join('\n')}}`, base)]
  }

  const documentRules: string[] = []
  const keepRules = (rules: CSSRuleList, base: string | null): string[] => {
    const kept: string[] = []
    for (const rule of rules) {
      if (rule instanceof CSSFontFaceRule || rule instanceof CSSPropertyRule)
        documentRules.push(absoluteUrls(rule.cssText, base))
      else if (rule instanceof CSSStyleRule && !isUsed(rule.selectorText))
        continue
      else if (rule instanceof CSSGroupingRule && rule.cssRules.length)
        kept.push(...grouped(rule, keepRules(rule.cssRules, base), base))
      else kept.push(absoluteUrls(rule.cssText, base))
    }
    return kept
  }

  const css: string[] = []
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList
    try {
      rules = sheet.cssRules
    } catch {
      continue
    }
    css.push(...keepRules(rules, sheet.href))
  }

  const scrolled = [...document.body.querySelectorAll('*')].filter(
    (element) => element.scrollLeft || element.scrollTop
  )
  for (const element of scrolled)
    element.setAttribute(
      'data-share-snapshot-scroll',
      `${element.scrollLeft},${element.scrollTop}`
    )
  const clone = document.body.cloneNode(true)
  if (!(clone instanceof HTMLElement))
    throw new Error('Could not copy the page')
  for (const element of scrolled)
    element.removeAttribute('data-share-snapshot-scroll')

  const media = 'canvas, textarea, input, select, img, video'
  const live = document.body.querySelectorAll(media)
  const copies = clone.querySelectorAll(media)
  const shots: Shot[] = []

  const drawnAsImage = (
    element: HTMLImageElement | HTMLVideoElement,
    width: number,
    height: number
  ) => {
    const rect = element.getBoundingClientRect()
    if (!rect.width || !rect.height || !width || !height) return undefined
    const scale = Math.min(window.devicePixelRatio, 2)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(rect.width * scale))
    canvas.height = Math.max(1, Math.round(rect.height * scale))
    const context = canvas.getContext('2d')
    if (!context) return undefined
    const fit = getComputedStyle(element).objectFit
    if (fit === 'contain' || fit === 'cover') {
      const pick = fit === 'contain' ? Math.min : Math.max
      const factor = pick(canvas.width / width, canvas.height / height)
      context.drawImage(
        element,
        (canvas.width - width * factor) / 2,
        (canvas.height - height * factor) / 2,
        width * factor,
        height * factor
      )
    } else {
      context.drawImage(element, 0, 0, canvas.width, canvas.height)
    }
    return canvas.toDataURL('image/webp', 0.85)
  }

  const imageLike = (source: Element, src: string) => {
    const image = document.createElement('img')
    image.src = src
    image.className = source.className
    image.setAttribute('style', source.getAttribute('style') ?? '')
    return image
  }

  const copyCanvas = (element: HTMLCanvasElement, copy: Element) => {
    const rect = element.getBoundingClientRect()
    if (!rect.width || !rect.height) return copy.remove()
    const image = imageLike(element, element.toDataURL('image/webp', 0.9))
    image.style.width = `${element.clientWidth}px`
    image.style.height = `${element.clientHeight}px`
    copy.replaceWith(image)
  }

  const tryDraw = (draw: () => string | undefined) => {
    try {
      return draw()
    } catch {
      return undefined
    }
  }

  const markForShot = (element: Element, copy: Element) => {
    const image =
      copy instanceof HTMLImageElement ? copy : imageLike(element, '')
    image.removeAttribute('src')
    image.removeAttribute('srcset')
    if (image !== copy) copy.replaceWith(image)
    if (getComputedStyle(element).visibility === 'hidden') return
    const rect = element.getBoundingClientRect()
    const left = Math.max(rect.left, 0)
    const top = Math.max(rect.top, 0)
    const right = Math.min(rect.right, window.innerWidth)
    const bottom = Math.min(rect.bottom, window.innerHeight)
    if (right <= left || bottom <= top) return
    const whole = right - left === rect.width && bottom - top === rect.height
    if (!whole) {
      image.style.objectFit = 'none'
      image.style.objectPosition = `${left - rect.left}px ${top - rect.top}px`
    }
    image.setAttribute('data-share-snapshot-shot', String(shots.length))
    element.setAttribute(
      'data-share-snapshot-shot-source',
      String(shots.length)
    )
    shots.push({
      clip: {
        x: left + window.scrollX,
        y: top + window.scrollY,
        width: right - left,
        height: bottom - top
      },
      scale: whole ? 'device' : 'css'
    })
  }

  const copyImage = (element: HTMLImageElement, copy: Element) => {
    if (!element.complete || !element.naturalWidth) return
    if (element.src.startsWith('data:') && element.src.length < 4000) return
    const src = tryDraw(() =>
      drawnAsImage(element, element.naturalWidth, element.naturalHeight)
    )
    if (!src) return markForShot(element, copy)
    copy.setAttribute('src', src)
    copy.removeAttribute('srcset')
  }

  const copyVideo = (element: HTMLVideoElement, copy: Element) => {
    const src =
      element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
        ? tryDraw(() =>
            drawnAsImage(element, element.videoWidth, element.videoHeight)
          )
        : undefined
    if (src) copy.replaceWith(imageLike(element, src))
    else markForShot(element, copy)
  }

  const copyFieldValue = (element: Element, copy: Element) => {
    if (element instanceof HTMLTextAreaElement) {
      copy.textContent = element.value
    } else if (element instanceof HTMLInputElement) {
      copy.setAttribute('value', element.value)
      if (element.checked) copy.setAttribute('checked', '')
    } else if (element instanceof HTMLSelectElement) {
      copy.querySelectorAll('option').forEach((option, optionIndex) => {
        option.toggleAttribute(
          'selected',
          optionIndex === element.selectedIndex
        )
      })
    }
  }

  const copyMedia = (element: Element, copy: Element) => {
    if (element instanceof HTMLCanvasElement) copyCanvas(element, copy)
    else if (element instanceof HTMLImageElement) copyImage(element, copy)
    else if (element instanceof HTMLVideoElement) copyVideo(element, copy)
    else copyFieldValue(element, copy)
  }

  live.forEach((element, index) => {
    try {
      copyMedia(element, copies[index])
    } catch {
      return
    }
  })
  clone
    .querySelectorAll(
      '#share-snapshot, #splash-loader, script, noscript, iframe, link[rel=modulepreload]'
    )
    .forEach((element) => element.remove())

  const canvas = window.app?.canvas
  if (!canvas) throw new Error('The graph canvas is not ready')
  const ds = canvas.ds
  const background = (color: string) =>
    color && color !== 'transparent'
      ? color
      : getComputedStyle(document.body).backgroundColor
  return {
    html: clone.innerHTML,
    css: css.join('\n'),
    documentCss: documentRules.join('\n'),
    htmlClass: document.documentElement.className,
    htmlStyle: document.documentElement.getAttribute('style') ?? '',
    bodyClass: document.body.className,
    bodyStyle: document.body.getAttribute('style') ?? '',
    view: { offset: [ds.offset[0], ds.offset[1]], scale: ds.scale },
    viewport: [window.innerWidth, window.innerHeight],
    background: background(canvas.clear_background_color),
    shots
  }
}

const ROOT_SELECTORS: readonly [RegExp, string][] = [
  [/:root\b/g, ':host'],
  [/(^|[\s,}>+~(])html(?=[\s,{.:#[>)])/g, '$1.snap-html'],
  [/(^|[\s,}>+~(])body(?=[\s,{.:#[>)])/g, '$1.snap-body']
]

function escapeAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function inStyleTag(css: string): string {
  return css.replaceAll('</style', '<\\/style')
}

export function shadowCss(css: string): string {
  return ROOT_SELECTORS.reduce(
    (text, [pattern, replacement]) => text.replace(pattern, replacement),
    css
  )
}

const VIEWPORT_LENGTH =
  /url\([^)]*\)|(?<=[\s:(,])(-?\d*\.?\d+)[dsl]?(vw|vh|vmin|vmax)(?![\w\\-])/g

export function pinViewportUnits(
  css: string,
  [width, height]: [number, number]
): string {
  const sizes: Record<string, number> = {
    vw: width,
    vh: height,
    vmin: Math.min(width, height),
    vmax: Math.max(width, height)
  }
  return css.replace(
    VIEWPORT_LENGTH,
    (whole, amount: string | undefined, unit: string | undefined) =>
      amount === undefined || unit === undefined
        ? whole
        : `${+((Number(amount) * sizes[unit]) / 100).toFixed(3)}px`
  )
}

function pinInlineViewportUnits(
  html: string,
  viewport: [number, number]
): string {
  return html.replace(
    / style="([^"]*)"/g,
    (_whole, style: string) => ` style="${pinViewportUnits(style, viewport)}"`
  )
}

export const SHOT_STYLE =
  '[data-share-snapshot-overlay]{visibility:hidden!important}'

export function markOverlays(root: ParentNode = document): void {
  for (const element of Array.from(root.querySelectorAll('*'))) {
    const { position } = getComputedStyle(element)
    if (position !== 'fixed' && position !== 'sticky') continue
    if (element.matches('[data-share-snapshot-shot-source]')) continue
    if (element.querySelector('[data-share-snapshot-shot-source]')) continue
    element.setAttribute('data-share-snapshot-overlay', '')
  }
}

export function stripActiveContent(root: ParentNode = document): void {
  for (const element of Array.from(root.querySelectorAll('*'))) {
    for (const { name, value } of Array.from(element.attributes)) {
      const url = Array.from(value)
        .filter((character) => character > ' ')
        .join('')
      if (/^on/i.test(name) || /^javascript:/i.test(url))
        element.removeAttribute(name)
    }
  }
}

export function buildSnapshotHtml(captured: CapturedDocument): string {
  const meta = escapeAttribute(
    JSON.stringify({
      view: captured.view,
      viewport: captured.viewport,
      background: captured.background
    })
  )
  const pin = (css: string) => pinViewportUnits(css, captured.viewport)
  const base =
    '.snap-body{position:absolute;inset:0;display:grid;overflow:hidden;margin:0;background-color:var(--bg-color,#171718)}'
  return [
    `<style data-share-snapshot-document>${inStyleTag(captured.documentCss)}</style>`,
    `<style>${inStyleTag(pin(shadowCss(captured.css)))}\n${base}</style>`,
    `<div class="snap-html ${escapeAttribute(captured.htmlClass)}" style="${escapeAttribute(pin(captured.htmlStyle))}" data-share-snapshot="${meta}">`,
    `<div class="snap-body ${escapeAttribute(captured.bodyClass)}" style="${escapeAttribute(pin(captured.bodyStyle))}">`,
    pinInlineViewportUnits(captured.html, captured.viewport),
    '</div></div>'
  ].join('')
}

function workflowNodes(shared: unknown): unknown {
  if (typeof shared !== 'object' || shared === null) return undefined
  if (!('workflow_json' in shared)) return undefined
  const workflow = shared.workflow_json
  if (typeof workflow !== 'object' || workflow === null) return undefined
  return 'nodes' in workflow ? workflow.nodes : undefined
}

function nodeKeys(nodes: unknown): string[] {
  if (!Array.isArray(nodes)) return []
  return nodes
    .flatMap((node: unknown) => {
      if (typeof node !== 'object' || node === null) return []
      if (!('id' in node) || !('type' in node)) return []
      const { id, type } = node
      if (typeof type !== 'string') return []
      if (typeof id !== 'number' && typeof id !== 'string') return []
      return [`${id}:${type}`]
    })
    .sort()
}

export interface LoadedPage {
  graphLoaded: boolean
  nodes: unknown
}

export function isSharedGraph(shared: unknown, page: LoadedPage): boolean {
  const expected = nodeKeys(workflowNodes(shared))
  const loaded = nodeKeys(page.nodes)
  return (
    page.graphLoaded &&
    expected.length > 0 &&
    expected.length === loaded.length &&
    expected.every((key, index) => key === loaded[index])
  )
}

function recordShareReads(page: Page, shareId: string): Promise<unknown>[] {
  const path = `/api/signed_out/shares/${shareId}`
  const reads: Promise<unknown>[] = []
  page.on('response', (response) => {
    if (!response.ok() || new URL(response.url()).pathname !== path) return
    reads.push(response.json().catch(() => undefined))
  })
  return reads
}

async function confirmSharedGraph(
  page: Page,
  reads: Promise<unknown>[],
  label: string
) {
  const shared = (await Promise.all(reads)).find((read) => read !== undefined)
  if (shared === undefined)
    throw new Error(`${label}: the server never admitted the share`)
  const loaded: LoadedPage = await page.evaluate(
    '({ graphLoaded: window.__SHARE_SNAPSHOT__?.graphLoaded === true, nodes: (window.app?.graph?.nodes ?? []).map((node) => ({ id: node.id, type: node.type })) })'
  )
  if (!isSharedGraph(shared, loaded))
    throw new Error(
      `${label}: the page did not load the share's own graph, so nothing was saved`
    )
}

async function waitUntilSettled(page: Page): Promise<boolean> {
  const start = Date.now()
  let quietSince = start
  while (Date.now() - start < SETTLE_TIMEOUT_MS) {
    const busy = await page.evaluate(
      () =>
        document.querySelector('[aria-busy="true"]') !== null ||
        [...document.images].some((image) => !image.complete) ||
        [...document.querySelectorAll('video')].some(
          (video) =>
            !video.error &&
            video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
        )
    )
    const now = Date.now()
    if (busy) quietSince = now
    else if (now - quietSince >= QUIET_MS) return true
    await page.waitForTimeout(200)
  }
  return false
}

async function openContext(
  options: Options,
  size: Size,
  browser: Browser | undefined
): Promise<{ context: BrowserContext; done: () => Promise<void> }> {
  const contextOptions = {
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: size.deviceScaleFactor,
    isMobile: size.mobile,
    hasTouch: size.mobile,
    userAgent: size.userAgent,
    serviceWorkers: 'block' as const
  }
  if (browser) {
    const context = await browser.newContext(contextOptions)
    return { context, done: () => context.close() }
  }
  if (!options.profile) throw new Error('A browser or a profile is required')
  const copy = await mkdtemp(join(tmpdir(), 'share-snapshot-profile-'))
  const removeCopy = () => rm(copy, { recursive: true, force: true })
  try {
    await cp(options.profile, copy, {
      recursive: true,
      filter: (source) => !/Singleton/.test(source)
    })
    const context = await chromium.launchPersistentContext(copy, {
      headless: true,
      ...contextOptions
    })
    const done = async () => {
      try {
        await context.close()
      } finally {
        await removeCopy()
      }
    }
    await signOut(context, options.baseUrl.origin).catch(async (error) => {
      await done()
      throw error
    })
    return { context, done }
  } catch (error) {
    await removeCopy()
    throw error
  }
}

async function signOut(context: BrowserContext, origin: string) {
  await context.clearCookies()
  const page = context.pages()[0] ?? (await context.newPage())
  const session = await context.newCDPSession(page)
  await session.send('Storage.clearDataForOrigin', {
    origin,
    storageTypes: 'all'
  })
}

async function withShots(
  page: Page,
  captured: CapturedDocument
): Promise<CapturedDocument> {
  let html = captured.html
  for (const [index, { clip, scale }] of captured.shots.entries()) {
    const shot = await page.screenshot({
      clip,
      scale,
      style: SHOT_STYLE,
      type: 'jpeg',
      quality: 85
    })
    html = html.replace(
      ` data-share-snapshot-shot="${index}"`,
      ` src="data:image/jpeg;base64,${shot.toString('base64')}"`
    )
  }
  return { ...captured, html }
}

async function captureSize(
  options: Options,
  size: Size,
  browser: Browser | undefined
): Promise<string> {
  const { context, done } = await openContext(options, size, browser)
  try {
    await context.route(
      /\/api\/signed_out\/shares\/[^/]+\/snapshot\//,
      (route) => route.fulfill({ status: 404, body: '' })
    )
    const page = context.pages()[0] ?? (await context.newPage())
    const shareReads = recordShareReads(page, options.shareId)
    const url = new URL(options.baseUrl)
    url.searchParams.set('share', options.shareId)
    url.searchParams.set('preview', '1')
    await page.goto(url.href)
    await page.waitForFunction(
      "window.__SHARE_SNAPSHOT__?.status === 'done' && (window.app?.graph?.nodes.length ?? 0) > 0",
      undefined,
      { timeout: LOAD_TIMEOUT_MS }
    )
    await confirmSharedGraph(page, shareReads, size.name)
    if (!size.mobile) await page.mouse.move(size.width - 2, size.height - 2)
    if (!(await waitUntilSettled(page)))
      throw new Error(
        `${size.name}: pictures or videos were still loading after ${SETTLE_TIMEOUT_MS / 1000} s, so nothing was saved`
      )
    await page.evaluate('globalThis.__name ??= (target) => target')
    const documentHandle = await page.evaluateHandle(() => document)
    await page.evaluate(stripActiveContent, documentHandle)
    const captured = await page.evaluate(captureDocument)
    await page.evaluate(markOverlays, documentHandle)
    return buildSnapshotHtml(await withShots(page, captured))
  } finally {
    await done()
  }
}

const execFileAsync = promisify(execFile)

export interface BucketAccess {
  token: () => Promise<string>
  fetch: typeof fetch
}

const gcloudAccess: BucketAccess = {
  token: async () =>
    (
      await execFileAsync('gcloud', ['auth', 'print-access-token'])
    ).stdout.trim(),
  fetch: (input, init) => fetch(input, init)
}

const STORAGE_API = 'https://storage.googleapis.com'

function snapshotObject(bucket: string, shareId: string, variant: SizeName) {
  return {
    bucket: encodeURIComponent(bucket.slice('gs://'.length)),
    name: encodeURIComponent(`snapshots/${shareId}/${variant}.html`)
  }
}

async function bucketRequest(
  access: BucketAccess,
  url: string,
  init: {
    method: 'POST' | 'DELETE'
    headers?: Record<string, string>
    body?: string
  },
  action: string
) {
  const response = await access.fetch(url, {
    ...init,
    headers: {
      ...init.headers,
      Authorization: `Bearer ${await access.token()}`
    }
  })
  if (!response.ok && !(init.method === 'DELETE' && response.status === 404))
    throw new Error(`${action} failed: HTTP ${response.status}`)
}

export async function uploadSnapshots(
  bucket: string,
  shareId: string,
  pages: readonly { variant: SizeName; html: string }[],
  access: BucketAccess = gcloudAccess
) {
  for (const { variant, html } of pages) {
    const object = snapshotObject(bucket, shareId, variant)
    await bucketRequest(
      access,
      `${STORAGE_API}/upload/storage/v1/b/${object.bucket}/o?uploadType=media&name=${object.name}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
        body: html
      },
      `uploading ${variant}.html`
    )
    process.stdout.write(`uploaded snapshots/${shareId}/${variant}.html\n`)
  }
}

export async function removeSnapshots(
  { shareId, bucket }: Removal,
  access: BucketAccess = gcloudAccess
) {
  for (const { name: variant } of SIZES) {
    const object = snapshotObject(bucket, shareId, variant)
    await bucketRequest(
      access,
      `${STORAGE_API}/storage/v1/b/${object.bucket}/o/${object.name}`,
      { method: 'DELETE' },
      `deleting ${variant}.html`
    )
  }
  process.stdout.write(
    `removed snapshots/${shareId}/desktop.html and phone.html\n`
  )
}

const CAPTURE_FLAGS = ['base-url', 'out', 'upload', 'profile'] as const

export function removalCommand(argv: string[]): Removal | undefined {
  const flags = readFlags(argv)
  if (flags.remove === undefined) return undefined
  const mixed = CAPTURE_FLAGS.find((flag) => flags[flag] !== undefined)
  if (mixed) refuse(`--remove cannot be used with --${mixed}`)
  return parseRemoval({ ...flags, remove: flags.remove })
}

async function main() {
  const argv = process.argv.slice(2)
  const removal = removalCommand(argv)
  if (removal) return removeSnapshots(removal)
  const options = captureOptions(argv)
  await mkdir(options.outDir, { recursive: true })
  const browser = options.profile
    ? undefined
    : await chromium.launch({ headless: true })
  const pages: { variant: SizeName; html: string }[] = []
  try {
    for (const size of SIZES)
      pages.push({
        variant: size.name,
        html: await captureSize(options, size, browser)
      })
  } finally {
    await browser?.close()
  }
  for (const { variant, html } of pages) {
    const path = join(options.outDir, `${variant}.html`)
    await writeFile(path, html)
    process.stdout.write(
      `${path}: ${Buffer.byteLength(html)} bytes, ${gzipSync(html).length} gzipped\n`
    )
  }
  if (options.upload)
    await uploadSnapshots(options.upload, options.shareId, pages)
}

if (isMainModule(import.meta.url)) {
  main().catch((cause: unknown) => {
    const message = cause instanceof Error ? cause.message : String(cause)
    process.stderr.write(`share snapshot capture failed: ${message}\n`)
    process.exitCode = 1
  })
}
