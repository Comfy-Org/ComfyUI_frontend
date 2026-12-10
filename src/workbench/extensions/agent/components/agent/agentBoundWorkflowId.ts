import type { InjectionKey, Ref } from 'vue'

export const agentBoundWorkflowIdKey: InjectionKey<
  Readonly<Ref<string | undefined>>
> = Symbol('agentBoundWorkflowId')

export const agentBoundWorkflowActiveKey: InjectionKey<Readonly<Ref<boolean>>> =
  Symbol('agentBoundWorkflowActive')
