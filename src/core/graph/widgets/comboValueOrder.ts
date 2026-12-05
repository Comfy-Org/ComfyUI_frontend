const FILENAME = /\.[a-z][a-z0-9]{0,15}$/i

/**
 * Case-insensitively sorts a server-sorted file list, keeping leading entries
 * that are not filenames, such as `None`, in front. Other lists keep their order.
 */
export function sortFilenamesCaseInsensitive<T>(
  values: readonly T[],
  name: (value: T) => string = String
): T[] {
  const names = values.map(name)
  const firstFile = names.findIndex((entry) => FILENAME.test(entry))
  const files = names.slice(firstFile)
  const isServerSortedFileList =
    firstFile >= 0 &&
    files.every((entry) => FILENAME.test(entry)) &&
    files.every((entry, index) => index === 0 || files[index - 1] <= entry)
  return isServerSortedFileList
    ? [
        ...values.slice(0, firstFile),
        ...values
          .slice(firstFile)
          .sort((a, b) => compareLowercase(name(a), name(b)))
      ]
    : [...values]
}

function compareLowercase(a: string, b: string) {
  const left = a.toLocaleLowerCase()
  const right = b.toLocaleLowerCase()
  return left < right ? -1 : left > right ? 1 : 0
}
