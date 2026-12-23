import { runInNewContext } from 'node:vm'

function format(template: string, ...values: unknown[]) {
  return template.replace(/\{(\d+)\}/g, (_, index) => String(values[index]))
}

function contains(haystack: unknown, needle: unknown) {
  if (Array.isArray(haystack)) return haystack.includes(needle)
  return String(haystack).includes(String(needle))
}

function toJavaScript(expression: string) {
  return expression
    .replace(/([!=])=/g, '$1==')
    .replace(/\.([a-zA-Z_][\w-]*)/g, '?.["$1"]')
    .replace(/\.\*\?\.\["([\w-]+)"\]/g, '?.map((item) => item?.["$1"])')
}

export function evaluateExpression(expression: string, context: object) {
  return runInNewContext(toJavaScript(expression.trim()), {
    ...context,
    format,
    contains,
    fromJSON: JSON.parse,
  })
}

export function renderTemplate(template: string, context: object) {
  return template.replace(/\$\{\{(.*?)\}\}/g, (_, expression: string) =>
    String(evaluateExpression(expression, context)),
  )
}
