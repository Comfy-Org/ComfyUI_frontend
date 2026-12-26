import type { ISlotType, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { inputLink } from '@/lib/litegraph/src/node/slotLinks'
import type {
  ExpressionFoldRule,
  ExpressionTemplate,
  ExpressionTemplateSource,
  FoldableNodeType,
} from '@/platform/graphRepair/expressionFold'

type Result = (expression: string) => ExpressionTemplate

const float: Result = (expression) => ({ expression, output: 'FLOAT' })
const int: Result = (expression) => ({ expression, output: 'INT' })
const bool: Result = (expression) => ({ expression, output: 'BOOL' })

function chosenBy(
  widgetName: string,
  result: Result,
  expressions: Readonly<Record<string, string>>,
): ExpressionTemplateSource {
  return (node: LGraphNode) => {
    const slot = node.inputs.findIndex((input) => input.name === widgetName)
    if (slot !== -1 && node.graph && inputLink(node.graph, node.id, slot))
      return 'linkedOperation'
    const choice = node.widgets?.find(
      (widget) => widget.name === widgetName,
    )?.value
    return typeof choice === 'string' && Object.hasOwn(expressions, choice)
      ? result(expressions[choice])
      : 'unsupportedOperation'
  }
}

function fromPack(
  packs: readonly string[],
  templates: Readonly<Record<string, ExpressionTemplateSource>>,
): Record<string, FoldableNodeType> {
  return Object.fromEntries(
    Object.entries(templates).map(([type, template]) => [
      type,
      { packs, template },
    ]),
  )
}

const arithmetic = {
  Add: '{a} + {b}',
  Sub: '{a} - {b}',
  Mul: '{a} * {b}',
  Mod: '{a} % {b}',
  Max: 'max({a}, {b})',
  Min: 'min({a}, {b})',
}

const stepsAndPowers = {
  Abs: 'abs({a})',
  Neg: '-{a}',
  Inc: '{a} + 1',
  Dec: '{a} - 1',
  Sqr: '{a} * {a}',
  Cube: '{a} * {a} * {a}',
}

const comfyuiVarious = fromPack(['comfyui-various'], {
  JWIntegerToFloat: float('float({value})'),
  JWIntegerAdd: int('{a} + {b}'),
  JWIntegerSub: int('{a} - {b}'),
  JWIntegerMul: int('{a} * {b}'),
  JWIntegerDiv: float('{a} / {b}'),
  JWIntegerAbsolute: int('abs({value})'),
  JWIntegerMin: int('min({a}, {b})'),
  JWIntegerMax: int('max({a}, {b})'),
  JWFloatToInteger: chosenBy('mode', int, {
    round: 'round({value})',
    floor: 'floor({value})',
    ceiling: 'ceil({value})',
  }),
  JWFloatAdd: float('{a} + {b}'),
  JWFloatSub: float('{a} - {b}'),
  JWFloatMul: float('{a} * {b}'),
  JWFloatDiv: float('{a} / {b}'),
  JWFloatAbsolute: float('abs({value})'),
  JWFloatMin: float('min({a}, {b})'),
  JWFloatMax: float('max({a}, {b})'),
})

const comfyMath = fromPack(['comfymath', 'customnodecomfymath'], {
  CM_IntUnaryOperation: chosenBy('op', int, {
    ...stepsAndPowers,
    Not: '~{a}',
  }),
  CM_IntBinaryOperation: chosenBy('op', int, {
    ...arithmetic,
    Div: '{a} // {b}',
    And: '{a} & {b}',
    Nand: '~{a} & {b}',
    Or: '{a} | {b}',
    Nor: '~{a} & {b}',
    Xor: '{a} ^ {b}',
    Xnor: '~{a} ^ {b}',
  }),
  CM_FloatUnaryOperation: chosenBy('op', float, {
    ...stepsAndPowers,
    Sqrt: 'sqrt({a})',
    Ln: 'log({a})',
    Log10: 'log10({a})',
    Log2: 'log2({a})',
    Sin: 'sin({a})',
    Cos: 'cos({a})',
    Tan: 'tan({a})',
  }),
  CM_FloatBinaryOperation: chosenBy('op', float, {
    ...arithmetic,
    Div: '{a} / {b}',
    FloorDiv: '{a} // {b}',
    Log: 'log({a}, {b})',
  }),
  CM_FloatUnaryCondition: chosenBy('op', bool, {
    IsZero: '{a} == 0.0',
    IsPositive: '{a} > 0.0',
    IsNegative: '{a} < 0.0',
    IsNonZero: '{a} != 0.0',
    IsEven: '{a} % 2 == 0.0',
    IsOdd: '{a} % 2 != 0.0',
  }),
  CM_FloatBinaryCondition: chosenBy('op', bool, {
    Eq: '{a} == {b}',
    Neq: '{a} != {b}',
    Gt: '{a} > {b}',
    Gte: '{a} >= {b}',
    Lt: '{a} < {b}',
    Lte: '{a} <= {b}',
  }),
  CM_BoolUnaryOperation: chosenBy('op', bool, { Not: 'not {a}' }),
  CM_BoolBinaryOperation: chosenBy('op', bool, {
    Nor: 'not ({a} | {b})',
    Xor: '{a} ^ {b}',
    Nand: 'not ({a} & {b})',
    And: '{a} & {b}',
    Xnor: 'not ({a} ^ {b})',
    Or: '{a} | {b}',
    Eq: '{a} == {b}',
    Neq: '{a} != {b}',
  }),
  CM_BoolToInt: int('int({a})'),
  CM_IntToBool: bool('{a} != 0'),
  CM_FloatToInt: int('int({a})'),
  CM_IntToFloat: float('float({a})'),
})

function numberLiteral(value: unknown, type: ISlotType | undefined) {
  if (typeof value !== 'number') return undefined
  if (type === 'INT')
    return Number.isSafeInteger(value) ? String(value) : undefined
  if (type !== 'FLOAT' || !Number.isFinite(value)) return undefined
  const text = String(value)
  return /^-?\d+$/.test(text) ? `${text}.0` : text
}

function literal(value: unknown, type: ISlotType | undefined) {
  if (type !== 'BOOLEAN') return numberLiteral(value, type)
  if (typeof value !== 'boolean') return undefined
  return value ? 'True' : 'False'
}

function isEnclosed(text: string): boolean {
  if (/^[\w.]+$/.test(text)) return true
  if (!/^\w*\(.*\)$/.test(text)) return false
  let depth = 0
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '(') depth++
    else if (text[index] === ')' && --depth === 0)
      return index === text.length - 1
  }
  return false
}

function embed(text: string, before: string, after: string): string {
  const isArgument = /[(,]\s*$/.test(before) && /^\s*[,)]/.test(after)
  return isArgument || isEnclosed(text) ? text : `(${text})`
}

/** Fixed-operation math nodes from comfyui-various and ComfyMath fold into one Math Expression node. */
export const mathExpressionFold: ExpressionFoldRule = {
  target: {
    type: 'ComfyMathExpression',
    expressionWidget: 'expression',
    inputGroup: 'values',
    variables: 'abcdefghijklmnopqrstuvwxyz'.split(''),
    minInputs: 1,
    variable: (name) => name,
    literal,
    accepts: (type) => type === 'INT' || type === 'FLOAT' || type === 'BOOLEAN',
    embed,
  },
  templates: { ...comfyuiVarious, ...comfyMath },
}
