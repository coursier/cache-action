// Parsing of the inputs of the action

import * as core from '@actions/core'
import {readFile} from 'fs/promises'

// Prefix of the paths of the build files, from the root input: the root directory,
// ending with a separator. An empty root (like an unset workflow variable passed as is)
// is the repository root, not the file system one.
export function rootPrefix(root: string): string {
  if (root.length === 0) return './'
  return /[\\/]$/.test(root) ? root : `${root}/`
}

function invalidFileList(inputName: string, details: string): Error {
  return new Error(
    `Invalid ${inputName} input, expected a path or glob, or a JSON array of paths or globs: ${details}`
  )
}

// A file list input: either a single path or glob, or a JSON array of paths or globs.
// Globs can start with '[' too (like '[ab].sbt'), so values are only parsed as JSON when
// they also end with ']', and look like JSON (have quotes, or are an empty array).
export function parseFileList(value: string, inputName: string): string[] {
  if (value.length === 0) return []
  if (!value.startsWith('[') || !value.endsWith(']')) return [value]
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch (err: unknown) {
    if (!value.includes('"')) return [value]
    const msg = err instanceof Error ? err.message : String(err)
    throw invalidFileList(inputName, msg)
  }
  if (!Array.isArray(parsed) || !parsed.every(x => typeof x === 'string'))
    throw invalidFileList(inputName, `${value} is not an array of strings`)
  return parsed
}

// Same as core.getBooleanInput, except that an empty value (like an unset workflow
// variable passed as is) gives the default value of the input, instead of an error
export function getBooleanInput(name: string, defaultValue: boolean): boolean {
  if (core.getInput(name).length === 0) return defaultValue
  return core.getBooleanInput(name)
}

// Paths or globs of a .github/cs-cache-files file, one per line
export function parseCsCacheFiles(content: string): string[] {
  // Drop the byte order mark some editors add at the beginning of UTF-8 files
  return content.replace(/^\uFEFF/, '').split(/\r?\n/)
}

// Paths or globs listed in a .github/cs-cache-files file, if there is one
export async function readCsCacheFiles(file: string): Promise<string[]> {
  let content: string
  try {
    content = await readFile(file, 'utf8')
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'EISDIR' || code === 'ENOTDIR') return []
    throw err
  }
  return parseCsCacheFiles(content)
}
