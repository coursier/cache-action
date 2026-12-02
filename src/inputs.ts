// Parsing of the inputs of the action

// Prefix of the paths of the build files, from the root input: the root directory,
// ending with a separator. An empty root (like an unset workflow variable passed as is)
// is the repository root, not the file system one.
export function rootPrefix(root: string): string {
  if (root.length === 0) return './'
  return /[\\/]$/.test(root) ? root : `${root}/`
}
