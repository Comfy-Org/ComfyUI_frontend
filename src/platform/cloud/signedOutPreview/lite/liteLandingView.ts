import { prefetchApp } from '@/platform/cloud/signedOutPreview/lite/appPrefetch'
import type {
  LiteInput,
  LiteShare
} from '@/platform/cloud/signedOutPreview/lite/liteLanding'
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

function showExample(doc: Document, share: LiteShare) {
  const box = doc.querySelector<HTMLElement>('.lite-example')
  const image = doc.querySelector<HTMLImageElement>('.lite-fill')
  const badge = doc.querySelector('.lite-badge')
  if (!box || !image || !badge) return
  if (!share.example) {
    image.remove()
    badge.remove()
    return
  }
  box.dataset.shape = 'square'
  image.src = share.example.src
  badge.textContent = `Made with ${share.example.model}`
}

function renderLite(
  doc: Document,
  share: LiteShare,
  inputs: readonly LiteInput[],
  onRun: (edits: ReadonlyMap<string, string>) => void
): boolean {
  const page = doc.querySelector<HTMLElement>('.lite-page')
  const title = doc.querySelector('.lite-title')
  const fields = doc.querySelector('.lite-fields')
  const run = doc.querySelector<HTMLButtonElement>('.lite-run')
  if (!page || !title || !fields || !run) return false
  const edits: Edits = new Map()
  title.textContent = share.title
  if (share.title) doc.title = share.title
  showExample(doc, share)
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
  page.hidden = false
  return true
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
  const drawn = renderLite(doc, share, inputs, (edits) => {
    window.location.assign(
      handOffToSignUp(shareId, share, inputs, edits, campaign)
    )
  })
  if (drawn) prefetchApp(doc)
}
