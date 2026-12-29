<script setup lang="ts">
import { ref, watch } from 'vue'

import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
import type { SkillPack } from '@/platform/skills/types'

import AgentSkillForm from './AgentSkillForm.vue'
import AgentSkillList from './AgentSkillList.vue'

type ListFocus = { pack: string }

const emit = defineEmits<{
  back: []
  createWithAgent: []
  editWithAgent: [pack: SkillPack]
}>()

const skills = useSkillPacksStore()

const editing = ref<SkillPack>()
const listFocus = ref<ListFocus>()

function closeFormByUser(savedName?: string): void {
  if (!editing.value) return
  listFocus.value = { pack: savedName ?? editing.value.name }
  editing.value = undefined
}

watch([() => skills.scope, () => skills.enabled], () => {
  listFocus.value = undefined
  editing.value = undefined
})
</script>

<template>
  <AgentSkillForm v-if="editing" :skill="editing" @close="closeFormByUser" />
  <AgentSkillList
    v-else
    :initial-focus="listFocus"
    @back="emit('back')"
    @create-with-agent="emit('createWithAgent')"
    @edit-with-agent="emit('editWithAgent', $event)"
    @edit="(skill) => (editing = skill)"
  />
</template>
