import { ref } from 'vue'

/** Open/closed state and query for an inline chat search; closing clears the query. */
export function useChatSearch() {
  const searching = ref(false)
  const query = ref('')

  function toggle(): void {
    searching.value = !searching.value
    query.value = ''
  }

  function close(): void {
    searching.value = false
    query.value = ''
  }

  return { searching, query, toggle, close }
}
