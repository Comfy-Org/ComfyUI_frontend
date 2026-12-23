import type { RuleTester } from 'oxlint/plugins-dev'

export type Rule = Parameters<RuleTester['run']>[1]

type Visitor = ReturnType<Extract<Rule, { create: unknown }>['create']>

export type NodeOf<K extends keyof Visitor> = Parameters<
  NonNullable<Visitor[K]>
>[0]

export type AnyNode = NodeOf<'ThrowStatement'>['parent']
