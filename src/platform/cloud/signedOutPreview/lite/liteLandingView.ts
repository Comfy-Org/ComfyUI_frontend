import { prefetchApp } from '@/platform/cloud/signedOutPreview/lite/appPrefetch'
import type {
  LiteInput,
  LiteShare
} from '@/platform/cloud/signedOutPreview/lite/liteLanding'
import type {
  CatalogShare,
  ShareExample
} from '@/platform/cloud/signedOutPreview/shareExample'
import { fetchCatalogShare } from '@/platform/cloud/signedOutPreview/shareExample'
import {
  appPath,
  appSharePath,
  campaignFrom,
  handOffToSignUp,
  liteInputs,
  readListedShare,
  readsSignedIn,
  shareIdFrom
} from '@/platform/cloud/signedOutPreview/lite/liteLanding'

type Edits = Map<string, string>
type Picture = HTMLImageElement | HTMLVideoElement

const EXAMPLE_ASPECT = '--lite-example-aspect'
const SPLASH_ID = 'splash-loader'
const REVEAL_CAP_MS = 2_500
const REVEAL_FADE_MS = 200
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

function templateKind(input: LiteInput): string {
  if (input.kind === 'media') return input.video ? 'video' : 'image'
  return input.kind
}

function cloneTemplate(doc: Document, kind: string): Element | null {
  const template = doc.querySelector<HTMLTemplateElement>(
    `template[data-input="${kind}"]`
  )
  const node = template?.content.firstElementChild?.cloneNode(true)
  return node instanceof Element ? node : null
}

function fillValue(field: Element, input: LiteInput, edits: Edits) {
  const text = field.querySelector('textarea')
  if (text && input.kind === 'text') {
    text.value = input.value
    text.dataset.widgetId = input.id
    text.addEventListener('input', () => edits.set(input.id, text.value))
  }
  const media = field.querySelector<HTMLImageElement | HTMLVideoElement>(
    'img, video'
  )
  if (media && input.kind === 'media') media.src = input.src
  const value = field.querySelector('.lite-value')
  if (value && input.kind === 'value') value.textContent = String(input.value)
}

function inputField(
  doc: Document,
  input: LiteInput,
  edits: Edits
): Element | null {
  const field = cloneTemplate(doc, templateKind(input))
  if (!field) return null
  const label = field.querySelector('.lite-label')
  if (label) label.textContent = input.label
  fillValue(field, input, edits)
  return field
}

function loopingVideo(doc: Document, example: ShareExample): HTMLVideoElement {
  const video = doc.createElement('video')
  for (const flag of ['muted', 'autoplay', 'loop', 'playsinline'])
    video.setAttribute(flag, '')
  video.muted = true
  if (example.still) video.setAttribute('poster', example.still)
  video.src = example.src
  return video
}

function picture(doc: Document, src: string): HTMLImageElement {
  const image = doc.createElement('img')
  image.alt = ''
  image.decoding = 'async'
  image.src = src
  return image
}

function exampleMedia(doc: Document, example: ShareExample) {
  return example.kind === 'video'
    ? loopingVideo(doc, example)
    : picture(doc, example.src)
}

function stillPicture(
  doc: Document,
  box: HTMLElement,
  src: string,
  sized: boolean
): HTMLImageElement {
  const still = picture(doc, src)
  still.className = 'lite-fill'
  if (!sized)
    still.addEventListener(
      'load',
      () => {
        if (still.naturalWidth > 0 && still.naturalHeight > 0)
          box.style.setProperty(
            EXAMPLE_ASPECT,
            `${still.naturalWidth} / ${still.naturalHeight}`
          )
      },
      { once: true }
    )
  return still
}

function showExample(doc: Document, example: ShareExample) {
  const box = doc.querySelector<HTMLElement>('.lite-example')
  if (!box) return
  box.dataset.shape = 'example'
  if (example.size)
    box.style.setProperty(
      EXAMPLE_ASPECT,
      `${example.size.width} / ${example.size.height}`
    )
  const still = example.still
    ? stillPicture(doc, box, example.still, !!example.size)
    : undefined
  const media = exampleMedia(doc, example)
  media.className = still ? 'lite-fill lite-loading' : 'lite-fill'
  media.addEventListener(
    media instanceof HTMLVideoElement ? 'loadeddata' : 'load',
    () => {
      media.classList.remove('lite-loading')
      still?.remove()
    },
    { once: true }
  )
  media.addEventListener(
    'error',
    () => {
      media.remove()
      if (still?.isConnected) return
      delete box.dataset.shape
      box.style.removeProperty(EXAMPLE_ASPECT)
    },
    { once: true }
  )
  box.replaceChildren(...(still ? [still, media] : [media]))
}

function fillFromCatalog(doc: Document, catalog: CatalogShare) {
  const title = doc.querySelector('.lite-title')
  if (title && catalog.title) {
    title.textContent = catalog.title
    doc.title = catalog.title
  }
  const description = doc.querySelector<HTMLElement>('.lite-description')
  if (description && catalog.description) {
    description.textContent = catalog.description
    description.hidden = false
  }
  if (catalog.example) showExample(doc, catalog.example)
}

function pictureReady(picture: Picture): Promise<void> {
  if (picture instanceof HTMLImageElement)
    return picture.decode().catch(() => undefined)
  if (picture.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)
    return Promise.resolve()
  return new Promise((resolve) => {
    picture.addEventListener('loadeddata', () => resolve(), { once: true })
    picture.addEventListener('error', () => resolve(), { once: true })
  })
}

function pagePictures(doc: Document): Picture[] {
  const inputs = Array.from(
    doc.querySelectorAll<Picture>('.lite-fields img, .lite-fields video')
  )
  const example = doc.querySelector('.lite-example')?.firstElementChild
  return example instanceof HTMLImageElement ||
    example instanceof HTMLVideoElement
    ? [...inputs, example]
    : inputs
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function reveal(doc: Document, page: HTMLElement) {
  page.hidden = false
  const splash = doc.getElementById(SPLASH_ID)
  if (!splash) return
  if (doc.defaultView?.matchMedia(REDUCED_MOTION).matches) {
    splash.remove()
    return
  }
  page.classList.add('lite-reveal')
  splash.classList.add('splash-leaving')
  setTimeout(() => splash.remove(), REVEAL_FADE_MS)
}

async function revealWhenSettled(
  doc: Document,
  page: HTMLElement,
  catalogFilled: Promise<unknown>
) {
  const settled = catalogFilled.then(() =>
    Promise.all(pagePictures(doc).map(pictureReady))
  )
  await Promise.race([
    settled,
    delay(Math.max(0, REVEAL_CAP_MS - performance.now()))
  ])
  reveal(doc, page)
}

function renderLite(
  doc: Document,
  share: LiteShare,
  inputs: readonly LiteInput[],
  onRun: (edits: ReadonlyMap<string, string>) => void
): HTMLElement | null {
  const page = doc.querySelector<HTMLElement>('.lite-page')
  const title = doc.querySelector('.lite-title')
  const fields = doc.querySelector('.lite-fields')
  const run = doc.querySelector<HTMLButtonElement>('.lite-run')
  if (!page || !title || !fields || !run) return null
  const edits: Edits = new Map()
  title.textContent = share.title
  if (share.title) doc.title = share.title
  fields.replaceChildren(
    ...inputs.flatMap((input) => inputField(doc, input, edits) ?? [])
  )
  run.addEventListener('click', () => {
    run.disabled = true
    onRun(edits)
  })
  doc.defaultView?.addEventListener('pageshow', (event) => {
    if (event.persisted) run.disabled = false
  })
  return page
}

export async function openLite(
  doc: Document,
  search: string,
  fetchImpl: typeof fetch
) {
  const campaign = campaignFrom(search)
  const shareId = shareIdFrom(search)
  if (!shareId) {
    window.location.replace(appPath(campaign))
    return
  }
  const [share, signedIn] = await Promise.all([
    readListedShare(shareId, fetchImpl),
    readsSignedIn(fetchImpl)
  ])
  if (signedIn || !share) {
    window.location.replace(appSharePath(shareId, campaign))
    return
  }
  const inputs = liteInputs(share)
  const page = renderLite(doc, share, inputs, (edits) => {
    window.location.assign(
      handOffToSignUp(shareId, share, inputs, edits, campaign)
    )
  })
  if (!page) return
  const catalogFilled = fetchCatalogShare(shareId, fetchImpl).then(
    (catalog) => catalog && fillFromCatalog(doc, catalog)
  )
  void revealWhenSettled(doc, page, catalogFilled)
  prefetchApp(doc)
}
