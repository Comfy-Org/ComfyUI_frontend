export function createCancelToken() {
  let canceled = false

  return {
    cancel: () => {
      canceled = true
    },
    isCancelled: () => canceled,
  }
}
