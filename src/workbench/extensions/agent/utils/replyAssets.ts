import type { Token } from 'marked'

import { isMediaRoute } from '@comfyorg/api-client/sessionMediaUrl'
import { isCloud } from '@/platform/distribution/types'
import { api } from '@/scripts/api'
import { isLoopbackHost } from '@/utils/hostWhitelist'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import type { MediaType } from '@/utils/formatUtil'
import { getMediaTypeFromFilename } from '@/utils/formatUtil'

type ReplyAssetKind = Extract<MediaType, 'image' | 'video' | 'audio' | '3D'>

export interface ReplyAsset {
  url: string
  filename: string
  kind: ReplyAssetKind
  label?: string
  /** Set only for `/view` URLs; `''` when the URL names no subfolder. */
  subfolder?: string
  /** Set only for `/view` URLs whose `type` is input, output or temp. */
  type?: ReplyResultItemType
}

export type ReplyVisualAsset = ReplyAsset & {
  kind: Exclude<ReplyAssetKind, 'audio'>
}

export type ReplyAudioAsset = ReplyAsset & { kind: 'audio' }

export function isReplyVisualAsset(
  asset: ReplyAsset
): asset is ReplyVisualAsset {
  return asset.kind !== 'audio'
}

export function isReplyAudioAsset(asset: ReplyAsset): asset is ReplyAudioAsset {
  return asset.kind === 'audio'
}

export function isReplyAssetKind(value: MediaType): value is ReplyAssetKind {
  return (
    value === 'image' ||
    value === 'video' ||
    value === 'audio' ||
    value === '3D'
  )
}

function parseUrl(href: string, base?: string): URL | null {
  try {
    return new URL(href, base)
  } catch {
    return null
  }
}

/**
 * Moves a loopback ComfyUI media URL onto the page's API route and returns any
 * other URL unchanged.
 */
export function resolveAgentAssetUrl(href: string): string {
  const url =
    parseUrl(href) ??
    (href.startsWith('//') ? parseUrl(href, window.location.origin) : null)
  if (!url) return href
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return href
  if (!isLoopbackHost(url.hostname)) return href
  if (!isMediaRoute(`${url.pathname}${url.search}`)) return href
  const rehomed = parseUrl(
    api.apiURL(`${url.pathname}${url.search}`),
    window.location.origin
  )
  if (!rehomed) return href
  rehomed.hash = url.hash
  return rehomed.href
}

const SRCSET_SPACE = /[\t\n\f\r ]/

interface SrcsetCandidate {
  url: string
  descriptor: string
}

function srcsetCandidates(value: string): SrcsetCandidate[] {
  const candidates: SrcsetCandidate[] = []
  let position = skipSrcsetSeparators(value, 0)
  while (position < value.length) {
    const [rawUrl, afterUrl] = readSrcsetUrl(value, position)
    const closesCandidate = rawUrl.endsWith(',')
    const [descriptor, next] = closesCandidate
      ? ['', afterUrl]
      : readSrcsetDescriptor(value, afterUrl)
    const url = closesCandidate ? rawUrl.replace(/,+$/, '') : rawUrl
    if (url) candidates.push({ url, descriptor })
    position = skipSrcsetSeparators(value, next)
  }
  return candidates
}

function isSrcsetSpace(c: string): boolean {
  return SRCSET_SPACE.test(c)
}

function skipSrcsetSeparators(value: string, position: number): number {
  while (
    position < value.length &&
    (isSrcsetSpace(value[position]) || value[position] === ',')
  )
    position++
  return position
}

function readSrcsetUrl(value: string, position: number): [string, number] {
  const start = position
  while (position < value.length && !isSrcsetSpace(value[position])) position++
  return [value.slice(start, position), position]
}

function readSrcsetDescriptor(
  value: string,
  position: number
): [string, number] {
  const start = position
  let inParens = false
  for (; position < value.length; position++) {
    const c = value[position]
    if (c === ',' && !inParens) break
    if (c === '(') inParens = true
    else if (c === ')') inParens = false
  }
  return [value.slice(start, position).trim(), position + 1]
}

function resolveSrcset(value: string): string {
  const candidates = srcsetCandidates(value).map((candidate) => ({
    ...candidate,
    target: resolveAgentAssetUrl(candidate.url)
  }))
  if (candidates.every(({ url, target }) => target === url)) return value
  return candidates
    .map(({ target, descriptor }) =>
      descriptor ? `${target} ${descriptor}` : target
    )
    .join(', ')
}

const REWRITABLE_ATTRS = ['src', 'href', 'poster', 'srcset'] as const

const MAYBE_MEDIA_ROUTE = /[/\\](?:view|vhs[/\\]|assets[/\\])/

export function rewriteAgentAssetHtml(html: string): string {
  if (!MAYBE_MEDIA_ROUTE.test(html)) return html
  const template = document.createElement('template')
  template.innerHTML = html
  let rewritten = false
  for (const element of template.content.querySelectorAll(
    REWRITABLE_ATTRS.map((name) => `[${name}]`).join(', ')
  )) {
    for (const name of REWRITABLE_ATTRS) {
      const value = element.getAttribute(name)
      if (value === null) continue
      const resolved =
        name === 'srcset' ? resolveSrcset(value) : resolveAgentAssetUrl(value)
      if (resolved === value) continue
      element.setAttribute(name, resolved)
      rewritten = true
    }
  }
  return rewritten ? template.innerHTML : html
}

export function classifyAssetUrl(
  href: string,
  baseUrl = window.location.origin
): ReplyAsset | null {
  let url: URL
  try {
    url = new URL(href, baseUrl)
  } catch {
    return null
  }
  let filename = url.searchParams.get('filename')
  try {
    filename ??= decodeURIComponent(url.pathname.split('/').at(-1) ?? '')
  } catch {
    return null
  }
  if (!filename) return null
  const kind = getMediaTypeFromFilename(filename)
  if (!isReplyAssetKind(kind)) return null
  const resolved = resolveAgentAssetUrl(href)
  return {
    url: resolved,
    filename,
    kind,
    ...viewLocation(parseUrl(resolved, baseUrl))
  }
}

function isOwnOrigin(url: URL): boolean {
  const { origin } = window.location
  return (
    url.origin === origin ||
    url.origin === parseUrl(api.apiURL('/view'), origin)?.origin
  )
}

/**
 * The subfolder and type this app's own `/view` route addresses, for
 * compare-pair binding. Another origin's `/view` gets neither, so it can never
 * be shown as a run's output.
 */
function viewLocation(
  url: URL | null
): Pick<ReplyAsset, 'subfolder' | 'type'> | Record<string, never> {
  if (!url?.pathname.endsWith('/view') || !isOwnOrigin(url)) return {}
  const subfolder = url.searchParams.get('subfolder') ?? ''
  const type = url.searchParams.get('type')
  return isResultItemType(type) ? { subfolder, type } : { subfolder }
}

type InlineToken = {
  type: string
  raw?: string
  href?: string
  text?: string
  tokens?: InlineToken[]
}

interface InlineScan {
  assets: ReplyAsset[]
  previewSingleImage: boolean
}

interface InlineLine {
  tokens: InlineToken[]
  raw: string
  breakAfter: string
}

type ReplyTokenPart =
  | { type: 'prose'; raw: string }
  | { type: 'assets'; assets: ReplyAsset[] }

const MAX_LABEL_WORDS = 4
const MAX_LABEL_LENGTH = 40
const DISALLOWED_LABEL_PUNCTUATION = /[!?;:]|\.(?:\s|$)/

function isWhitespaceToken(token: InlineToken): boolean {
  return (
    token.type === 'space' ||
    (token.type === 'text' && (token.text ?? '').trim() === '')
  )
}

function isAssetToken(token: InlineToken): boolean {
  return token.type === 'image' || token.type === 'link'
}

function splitTextLines(
  text: string,
  append: (token: InlineToken, raw: string) => void,
  flush: (breakAfter: string) => void
): void {
  const parts = text.split(/(\r?\n)/)
  for (let i = 0; i < parts.length; i += 2) {
    const part = parts[i]
    if (part) append({ type: 'text', raw: part, text: part }, part)
    const sep = parts[i + 1]
    if (sep) flush(sep)
  }
}

function rawOf(token: InlineToken): string {
  return token.raw ?? token.text ?? ''
}

function flushInlineLine(
  lines: InlineLine[],
  tokens: InlineToken[],
  raw: string,
  breakAfter: string
): void {
  if (tokens.some((token) => !isWhitespaceToken(token))) {
    lines.push({ tokens, raw, breakAfter })
  }
}

function splitInlineLines(tokens: InlineToken[] | undefined): InlineLine[] {
  const lines: InlineLine[] = []
  let currentTokens: InlineToken[] = []
  let currentRaw = ''

  const append = (token: InlineToken, raw: string) => {
    currentTokens.push(token)
    currentRaw += raw
  }

  const flush = (breakAfter: string) => {
    flushInlineLine(lines, currentTokens, currentRaw, breakAfter)
    currentTokens = []
    currentRaw = ''
  }

  for (const token of tokens ?? []) {
    if (token.type === 'br') {
      flush(token.raw ?? '\n')
      continue
    }
    const raw = rawOf(token)
    if (token.type === 'text' && /[\r\n]/.test(raw)) {
      splitTextLines(raw, append, flush)
      continue
    }
    append(token, raw)
  }
  flush('')
  return lines
}

const LABEL_TEXT_TYPES = new Set(['text', 'escape', 'space'])
const LABEL_WRAPPER_TYPES = new Set(['strong', 'em'])

function tokenLabelText(token: InlineToken): string | null {
  if (LABEL_TEXT_TYPES.has(token.type)) return token.text ?? ' '
  if (LABEL_WRAPPER_TYPES.has(token.type) && token.tokens) {
    return extractLabelText(token.tokens)
  }
  return null
}

function extractLabelText(tokens: InlineToken[]): string | null {
  let out = ''
  for (const token of tokens) {
    const part = tokenLabelText(token)
    if (part === null) return null
    out += part
  }
  return out
}

function parseLeadingLabel(tokens: InlineToken[]): string | null {
  const raw = extractLabelText(tokens)
  if (!raw || /[\r\n]/.test(raw)) return null
  const trimmed = raw.trim()
  if (!trimmed.endsWith(':')) return null
  const label = trimmed.slice(0, -1).trim().replace(/\s+/g, ' ')
  if (!label || label.length > MAX_LABEL_LENGTH) return null
  if (label.split(' ').length > MAX_LABEL_WORDS) return null
  if (DISALLOWED_LABEL_PUNCTUATION.test(label)) return null
  return label
}

function classifyInlineAsset(
  token: InlineToken,
  fallbackLabel?: string
): ReplyAsset | null {
  const asset = token.href ? classifyAssetUrl(token.href) : null
  if (!asset) return null
  if (token.type === 'image' && token.text) {
    asset.label = token.text
  } else if (fallbackLabel) {
    asset.label = fallbackLabel
  }
  return asset
}

function scanBareLine(line: InlineToken[]): InlineScan | null {
  const scan: InlineScan = { assets: [], previewSingleImage: false }
  for (const token of line) {
    if (isWhitespaceToken(token)) continue
    if (!isAssetToken(token)) return null
    const asset = classifyInlineAsset(token)
    if (!asset) return null
    if (token.type === 'image') scan.previewSingleImage = true
    scan.assets.push(asset)
  }
  return scan.assets.length ? scan : null
}

function scanLabeledLine(line: InlineToken[]): InlineScan | null {
  let assetIndex = -1
  for (let i = 0; i < line.length; i++) {
    if (!isAssetToken(line[i])) continue
    if (assetIndex !== -1) return null
    assetIndex = i
  }
  if (assetIndex <= 0) return null
  if (!line.slice(assetIndex + 1).every(isWhitespaceToken)) return null
  const label = parseLeadingLabel(line.slice(0, assetIndex))
  if (!label) return null
  const asset = classifyInlineAsset(line[assetIndex], label)
  if (!asset) return null
  return { assets: [asset], previewSingleImage: true }
}

function scanLine(tokens: InlineToken[]): InlineScan | null {
  return scanBareLine(tokens) ?? scanLabeledLine(tokens)
}

function scanInline(tokens: InlineToken[] | undefined): InlineScan | null {
  const lines = splitInlineLines(tokens)
  if (!lines.length) return null
  const combined: InlineScan = { assets: [], previewSingleImage: false }
  for (const line of lines) {
    const scan = scanLine(line.tokens)
    if (!scan) return null
    combined.assets.push(...scan.assets)
    combined.previewSingleImage ||= scan.previewSingleImage
  }
  return combined.assets.length ? combined : null
}

function selectAssets(scan: InlineScan): ReplyAsset[] | null {
  const { assets, previewSingleImage } = scan
  if (assets.length > 1 || previewSingleImage) return assets
  return assets[0].kind === 'image' ? null : assets
}

function joinProseLines(lines: InlineLine[]): string {
  let out = ''
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) out += lines[i - 1].breakAfter
    out += lines[i].raw
  }
  return out
}

function trailingNewlines(raw: string): string {
  const match = /\n+$/.exec(raw)
  return match ? match[0] : ''
}

interface ParagraphAccumulator {
  parts: ReplyTokenPart[]
  proseLines: InlineLine[]
  runLines: InlineLine[]
  runScan: InlineScan
  sawAssets: boolean
}

function flushProseLines(acc: ParagraphAccumulator, suffix = ''): void {
  if (!acc.proseLines.length) return
  acc.parts.push({
    type: 'prose',
    raw: `${joinProseLines(acc.proseLines).replace(/^[ \t]+/, '')}${suffix}`
  })
  acc.proseLines = []
}

function flushAssetRun(acc: ParagraphAccumulator): void {
  if (!acc.runLines.length) return
  const assets = selectAssets(acc.runScan)
  if (assets) {
    flushProseLines(acc)
    acc.parts.push({ type: 'assets', assets })
    acc.sawAssets = true
  } else {
    acc.proseLines.push(...acc.runLines)
  }
  acc.runLines = []
  acc.runScan = { assets: [], previewSingleImage: false }
}

/**
 * Extracts assets from a paragraph or list when every line/item is a bare or
 * short-labeled media link.
 */
export function tokenReplyAssets(token: Token): ReplyAsset[] | null {
  if (token.type === 'paragraph') {
    const scan = scanInline(token.tokens)
    return scan ? selectAssets(scan) : null
  }
  if (token.type !== 'list') return null

  const combined: InlineScan = { assets: [], previewSingleImage: false }
  for (const item of token.items) {
    for (const block of item.tokens as InlineToken[]) {
      if (block.type !== 'text' && block.type !== 'paragraph') return null
      const scan = scanInline(block.tokens)
      if (!scan) return null
      combined.assets.push(...scan.assets)
      combined.previewSingleImage ||= scan.previewSingleImage
    }
  }
  return combined.assets.length ? selectAssets(combined) : null
}

/**
 * Splits a paragraph into prose and previewable asset runs when any line run
 * qualifies as an inline preview.
 */
export function splitReplyParagraph(token: Token): ReplyTokenPart[] | null {
  if (token.type !== 'paragraph') return null
  const lines = splitInlineLines(token.tokens)
  if (!lines.length) return null

  const acc: ParagraphAccumulator = {
    parts: [],
    proseLines: [],
    runLines: [],
    runScan: { assets: [], previewSingleImage: false },
    sawAssets: false
  }
  for (const line of lines) {
    const scan = scanLine(line.tokens)
    if (scan) {
      acc.runLines.push(line)
      acc.runScan.assets.push(...scan.assets)
      acc.runScan.previewSingleImage ||= scan.previewSingleImage
    } else {
      flushAssetRun(acc)
      acc.proseLines.push(line)
    }
  }
  flushAssetRun(acc)
  if (!acc.sawAssets) return null
  flushProseLines(acc, trailingNewlines(token.raw))
  return acc.parts
}

export function htmlReplyAssets(html: string): ReplyAsset[] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const seen = new Set<string>()
  const out: ReplyAsset[] = []
  for (const element of doc.querySelectorAll('a[href], img[src]')) {
    const href =
      element.getAttribute('href') ?? element.getAttribute('src') ?? ''
    const asset = classifyAssetUrl(href)
    if (asset && !seen.has(asset.url)) {
      seen.add(asset.url)
      out.push(asset)
    }
  }
  return out
}

const RESULT_ITEM_TYPES = ['input', 'output', 'temp'] as const
type ReplyResultItemType = (typeof RESULT_ITEM_TYPES)[number]

function isResultItemType(value: string | null): value is ReplyResultItemType {
  return RESULT_ITEM_TYPES.some((type) => type === value)
}

function viewQueryFor(url: string, filename: string): URLSearchParams | null {
  const parsed = parseUrl(url, window.location.origin)
  if (!parsed || parsed.origin !== window.location.origin) return null
  if (!parsed.pathname.endsWith('/view')) return null
  if (parsed.searchParams.get('filename') !== filename) return null
  return parsed.searchParams
}

export function replyAssetResultItem(asset: ReplyAsset): AugmentedResultItem {
  const view = viewQueryFor(asset.url, asset.filename)
  const type = view?.get('type') ?? null
  return {
    filename: asset.filename,
    subfolder: view?.get('subfolder') ?? '',
    type: isResultItemType(type) ? type : 'output',
    nodeId: '',
    mediaType: asset.kind === 'image' ? 'images' : asset.kind,
    mediaTypeIsResolved: true,
    url: asset.url,
    filenameIsDisplayName: isCloud || view === null
  }
}
