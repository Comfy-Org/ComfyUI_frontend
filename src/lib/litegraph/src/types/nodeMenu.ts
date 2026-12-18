const extensionSections = new WeakMap<object, string>()

/** Puts a pack's entry in a section of the menu's extension area. A section's entries sit together, with a divider between sections. */
export function markExtensionMenuSection<T extends object>(
  entry: T,
  section: string
): T {
  extensionSections.set(entry, section)
  return entry
}

export function getExtensionMenuSection(entry: object): string | undefined {
  return extensionSections.get(entry)
}
