export interface PrReportSection {
  icon: string
  title: string
  status: string
  notice?: string
  body?: string
  summary?: string
}

export function renderPrReportSection({
  icon,
  title,
  status,
  notice,
  body,
  summary = 'Details',
}: PrReportSection): string {
  const blocks = [`## ${icon} ${title}: ${status}`]

  const trimmedNotice = notice?.trim()
  if (trimmedNotice) blocks.push(trimmedNotice)

  const trimmedBody = body?.trim()
  if (trimmedBody) {
    blocks.push(
      ['<details>', `<summary>${summary}</summary>`, '', trimmedBody].join(
        '\n',
      ),
      '</details>',
    )
  }

  return blocks.join('\n\n')
}
