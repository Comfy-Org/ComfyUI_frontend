const FILENAME = /\.[a-z][a-z0-9]{0,15}$/i

/**
 * Case-insensitively sorts a server-sorted file list, keeping entries that are
 * not filenames before or after it, such as `None` or `pixel_space`, in place.
 * Other lists keep their order.
 */
export function sortFilenamesCaseInsensitive<T>(
  values: readonly T[],
  name: (value: T) => string = String,
): T[] {
  const isFile = values.map((value) => FILENAME.test(name(value)))
  const start = isFile.indexOf(true)
  const end = isFile.lastIndexOf(true) + 1
  const files = values.slice(start, end).map(name)
  const isServerSortedFileList =
    start >= 0 &&
    isFile.slice(start, end).every(Boolean) &&
    files.every((entry, index) => index === 0 || files[index - 1] <= entry)
  return isServerSortedFileList
    ? [
        ...values.slice(0, start),
        ...values
          .slice(start, end)
          .sort((a, b) => compareLowercase(name(a), name(b))),
        ...values.slice(end),
      ]
    : [...values]
}

function compareLowercase(a: string, b: string) {
  const left = a.toLocaleLowerCase()
  const right = b.toLocaleLowerCase()
  return left < right ? -1 : left > right ? 1 : 0
}

/** Splits a file path into its folders and filename, or `undefined` when it is not a nested file. */
export function fileParts(value: string) {
  return /[/\\][^/\\]+\.[a-z][a-z0-9]{0,15}$/i.test(value)
    ? value.split(/[/\\]/).filter(Boolean)
    : undefined
}

/** Whether `value` is a file inside `path` or one of its subfolders. */
export function isInDirectory(value: string, path: readonly string[]) {
  const parts = fileParts(value)
  return (
    parts !== undefined &&
    path.length < parts.length &&
    path.every((part, index) => parts[index] === part)
  )
}
