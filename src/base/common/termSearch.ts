export function createTermSearch<T>(
  items: readonly T[],
  textOf: (item: T) => string
): (query: string) => T[] {
  const index = items.map((item) => ({
    item,
    text: textOf(item).toLocaleLowerCase()
  }))
  return (query) => {
    const terms = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
    return index
      .filter(({ text }) => terms.every((term) => text.includes(term)))
      .map(({ item }) => item)
  }
}
