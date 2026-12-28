export function fence(language: string, body: string): string {
  const longestRun = [...body.matchAll(/`+/g)].reduce(
    (max, match) => Math.max(max, match[0].length),
    0,
  )
  const delimiter = '`'.repeat(Math.max(3, longestRun + 1))
  return [delimiter + language, body, delimiter].join('\n')
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  const start = text.length - max
  const safeStart =
    text.charCodeAt(start) >= 0xdc00 && text.charCodeAt(start) <= 0xdfff
      ? start + 1
      : start
  return `…(${safeStart} earlier characters trimmed)…\n${text.slice(safeStart)}`
}
