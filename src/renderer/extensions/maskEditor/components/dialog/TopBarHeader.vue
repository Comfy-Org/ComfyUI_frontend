<template>
  <EditorToolbar :saving @save="handleSave" @cancel="handleCancel" />
</template>

<script setup lang="ts">
import { ref } from 'vue'

import EditorToolbar from '@comfyorg/mask-editor/ui/EditorToolbar'
import { useMaskEditorStore } from '@comfyorg/mask-editor/maskEditorStore'
import { useMaskEditorSaver } from '@/renderer/extensions/maskEditor/composables/useMaskEditorSaver'

const store = useMaskEditorStore()
const { signal, closeSession } = defineProps<{
  signal: AbortSignal
  closeSession: () => void
}>()
const saver = useMaskEditorSaver()
const saving = ref(false)

const handleSave = async () => {
  const saveSignal = signal
  const closeSavedSession = closeSession
  if (saveSignal.aborted || saving.value) return
  saving.value = true

  try {
    store.brushVisible = false
    const result = await saver.save(saveSignal)
    if (result === 'saved' && !saveSignal.aborted) closeSavedSession()
  } catch (error) {
    if (saveSignal.aborted) return
    console.error('[TopBarHeader] Save failed:', error)
    store.brushVisible = true
    saving.value = false
  }
}

const handleCancel = () => {
  closeSession()
}
</script>
