function isElementHidden(style: CSSStyleDeclaration): boolean {
  return (
    style.display === 'none' ||
    style.display === 'contents' ||
    style.visibility === 'hidden' ||
    style.visibility === 'collapse' ||
    style.contentVisibility === 'hidden'
  )
}

function ancestorHidesDescendants(style: CSSStyleDeclaration): boolean {
  return style.display === 'none' || style.contentVisibility === 'hidden'
}

function closedDetailsHidesElement(
  ancestor: HTMLElement,
  element: Element,
): boolean {
  if (!(ancestor instanceof HTMLDetailsElement) || ancestor.open) return false

  const summary = Array.from(ancestor.children).find(
    (child): child is HTMLElement =>
      child instanceof HTMLElement && child.tagName === 'SUMMARY',
  )
  return summary?.contains(element) !== true
}

/** Whether an element is shown, accounting for hidden ancestors. */
export function isRendered(element: Element): boolean {
  if (element.closest('[hidden], [aria-hidden="true"]') !== null) return false

  if (typeof element.checkVisibility !== 'function') {
    if (isElementHidden(getComputedStyle(element))) return false

    for (
      let current = element.parentElement;
      current;
      current = current.parentElement
    ) {
      if (closedDetailsHidesElement(current, element)) return false
      if (ancestorHidesDescendants(getComputedStyle(current))) return false
    }

    return true
  }

  return element.checkVisibility({ visibilityProperty: true })
}

function isOther(except: Element | undefined) {
  return (dialog: Element) => !except?.contains(dialog)
}

function hasOpenRekaDialog(except?: Element): boolean {
  return Array.from(
    document.querySelectorAll('[role="dialog"][data-state="open"]'),
  )
    .filter(isOther(except))
    .some(
      (dialog) =>
        dialog.closest('[data-reka-popper-content-wrapper]') === null &&
        isRendered(dialog),
    )
}

function hasOpenNativeDialog(): boolean {
  return Array.from(document.querySelectorAll('dialog[open]')).some(isRendered)
}

function hasVisibleAriaModal(except?: Element): boolean {
  return Array.from(
    document.querySelectorAll('[role="dialog"][aria-modal="true"]'),
  )
    .filter(isOther(except))
    .some(isRendered)
}

function hasVisibleLegacyModal(): boolean {
  return Array.from(document.querySelectorAll('.comfy-modal')).some(isRendered)
}

export type ModalSource =
  | 'managed_dialog'
  | 'aria_modal'
  | 'reka_dialog'
  | 'native_dialog'
  | 'legacy_modal'

/** Which kind of modal is open, or `null` when none is. `except` leaves out one dialog, such as the one that is closing. */
export function openModalSource(
  managedDialogCount: number,
  except?: Element,
): ModalSource | null {
  if (managedDialogCount > 0) return 'managed_dialog'
  if (hasVisibleAriaModal(except)) return 'aria_modal'
  if (hasOpenRekaDialog(except)) return 'reka_dialog'
  if (hasOpenNativeDialog()) return 'native_dialog'
  if (hasVisibleLegacyModal()) return 'legacy_modal'
  return null
}

/** Whether any modal is open. `except` leaves out one dialog, such as the one that is closing. */
export function isModalOpen(
  managedDialogCount: number,
  except?: Element,
): boolean {
  return openModalSource(managedDialogCount, except) !== null
}
