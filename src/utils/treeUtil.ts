import type { TreeNode } from '@/types/treeExplorerTypes'

export function buildTree<T>(
  items: T[],
  key: (item: T) => string[],
): TreeNode<T> {
  const root: TreeNode<T> = {
    key: 'root',
    label: 'root',
    children: [],
  }

  const map: Record<string, TreeNode<T>> = {
    root: root,
  }

  for (const item of items) {
    const keys = key(item)
    let parent = root
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]
      const isTrailingSlashOfEmptyFolder = k === '' && i === keys.length - 1
      if (isTrailingSlashOfEmptyFolder) break

      const id = parent.key + '/' + k
      if (!Object.hasOwn(map, id)) {
        const node: TreeNode<T> = {
          key: id,
          label: k,
          leaf: false,
          children: [],
        }
        map[id] = node
        parent.children?.push(node)
      }
      parent = map[id]
    }
    parent.leaf = keys[keys.length - 1] !== ''
    parent.data = item
  }
  return root
}

export function unwrapTreeRoot<T>(tree: TreeNode<T>): TreeNode<T> {
  if (
    tree.children?.length === 1 &&
    !tree.children[0].leaf &&
    (tree.children[0].children?.length ?? 0) > 0
  ) {
    return { ...tree, children: tree.children[0].children }
  }
  return tree
}

export function flattenTree<T>(tree: TreeNode<T>): T[] {
  const result: T[] = []
  const stack: TreeNode<T>[] = [tree]
  while (stack.length) {
    const node = stack.pop()!
    if (node.leaf && node.data) result.push(node.data)
    stack.push(...(node.children ?? []))
  }
  return result
}

export function sortedTree<T>(
  node: TreeNode<T>,
  {
    groupLeaf = false,
  }: {
    groupLeaf?: boolean
  } = {},
): TreeNode<T> {
  const newNode: TreeNode<T> = {
    ...node,
  }

  if (node.children) {
    if (groupLeaf) {
      const folders = node.children.filter((child) => !child.leaf)
      const files = node.children.filter((child) => child.leaf)

      const sortedFolders = folders.sort((a, b) =>
        a.label.localeCompare(b.label),
      )
      const sortedFiles = files.sort((a, b) => a.label.localeCompare(b.label))

      newNode.children = [
        ...sortedFolders.map((folder) =>
          sortedTree(folder, { groupLeaf: true }),
        ),
        ...sortedFiles,
      ]
    } else {
      const sortedChildren = [...node.children].sort((a, b) =>
        a.label.localeCompare(b.label),
      )
      newNode.children = sortedChildren.map((child) =>
        sortedTree(child, { groupLeaf: false }),
      )
    }
  }

  return newNode
}

export const findNodeByKey = <T extends TreeNode>(
  root: T,
  key: string,
): T | null => {
  if (root.key === key) {
    return root
  }
  if (!root.children) {
    return null
  }
  for (const child of root.children) {
    const result = findNodeByKey(child, key)
    if (result) {
      return result
    }
  }
  return null
}

function cloneTree<T extends TreeNode>(node: T): T {
  const clone = { ...node }

  if (node.children && node.children.length > 0) {
    clone.children = node.children.map((child) => cloneTree(child))
  }

  return clone
}

export const combineTrees = <T extends TreeNode>(root: T, subtree: T): T => {
  const newRoot = cloneTree(root)

  const parentKey = subtree.key.slice(0, subtree.key.lastIndexOf('/'))
  const parent = findNodeByKey(newRoot, parentKey)

  if (parent) {
    parent.children ??= []
    parent.children.push(cloneTree(subtree))
  }

  return newRoot
}
