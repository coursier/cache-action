import * as core from '@actions/core'
import * as glob from '@actions/glob'
import {createHash} from 'crypto'
import {createReadStream} from 'fs'
import {realpath} from 'fs/promises'
import * as path from 'path'

export function withLfLineEndings(content: Buffer): Buffer {
  if (!content.includes('\r\n')) return content
  // latin1 maps each byte to a single char and back, so that only the CRLFs change
  return Buffer.from(
    content.toString('latin1').replaceAll('\r\n', '\n'),
    'latin1'
  )
}

// The workspace directory, and its real path if it's different (if it goes through
// symlinks, like the temporary directories of macOS do)
async function workspaceDirs(): Promise<string[]> {
  const workspace = path.resolve(
    process.env['GITHUB_WORKSPACE'] || process.cwd()
  )
  const real = await realpath(workspace).catch(() => workspace)
  return real === workspace ? [workspace] : [workspace, real]
}

// Path of file relative to the workspace, or undefined if file isn't in it.
// path.relative takes care of trailing separators, and, on Windows, of '/' separators
// and of differences in casing.
export function relativeToWorkspace(
  workspaceDirs: string[],
  file: string
): string | undefined {
  for (const dir of workspaceDirs) {
    const rel = path.relative(dir, file)
    if (
      rel.length > 0 &&
      rel !== '..' &&
      !rel.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(rel)
    )
      return rel
  }
  return undefined
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

// @actions/glob matches directories, and the files under them, by default (it adds a
// "<pattern>/**" pattern for each pattern). That's fine for the patterns of users, who may
// pass directories, but not for ours: our "mill" pattern, for mill launchers, would match
// a "mill" directory and all the files under it. So we turn that off, and add those
// patterns ourselves to the patterns of users.
const globOptions: glob.GlobOptions = {
  implicitDescendants: false,
  matchDirectories: false
}

// Adds to user patterns the patterns matching the files under the directories they match,
// like @actions/glob does by default
export function withImplicitDescendants(patterns: string[]): string[] {
  return patterns.flatMap(pattern => {
    const trimmed = pattern.trim()
    if (
      trimmed.length === 0 ||
      trimmed.startsWith('#') ||
      /(^|[\\/])\*\*$/.test(trimmed)
    )
      return [pattern]
    return [pattern, `${trimmed.replace(/[\\/]+$/, '')}/**`]
  })
}

// Files (not directories) in the workspace matching patterns, sorted by their path relative to the
// workspace with '/' separators, so that their order doesn't depend on the order the
// file system lists directories in, nor on the OS
export async function globFiles(patterns: string[]): Promise<string[]> {
  const nonEmptyPatterns = patterns.filter(Boolean)
  if (nonEmptyPatterns.length === 0) return []
  const workspace = await workspaceDirs()
  const globber = await glob.create(nonEmptyPatterns.join('\n'), globOptions)
  const files: {file: string; sortKey: string}[] = []
  for await (const file of globber.globGenerator()) {
    const rel = relativeToWorkspace(workspace, file)
    if (rel === undefined) {
      core.debug(`Ignoring ${file}, which is not in the workspace`)
      continue
    }
    files.push({file, sortKey: rel.split(path.sep).join('/')})
  }
  return files
    .sort((a, b) => compareStrings(a.sortKey, b.sortKey))
    .map(f => f.file)
}

// Same as glob.hashFiles, except that CRLF line endings are hashed as LF ones, so that
// checking files out with or without converting line endings (core.autocrlf on Windows)
// gives the same keys, and that files are hashed in the order of globFiles.
// hashedContent, if non-empty, is hashed as if it were the content of an extra file, coming
// after the matched ones.
// Digests of the files hashed so far. Most files are hashed several times, for the
// coursier cache key, and for the key of the sbt, mill or Ammonite cache. We assume they
// don't change during a run of the action.
const fileDigests = new Map<string, Promise<Buffer>>()

const cr = Buffer.from('\r')

// Digest of chunks, with their CRLF line endings converted to LF ones, like
// withLfLineEndings does, but without having all the content in memory at once
export async function lfDigest(
  chunks: AsyncIterable<Buffer> | Iterable<Buffer>
): Promise<Buffer> {
  const hash = createHash('sha256')
  // A CR ending a chunk, that may be followed by a LF at the beginning of the next one
  let pendingCr = false
  for await (const chunk of chunks) {
    if (chunk.length === 0) continue
    let content: Buffer = pendingCr ? Buffer.concat([cr, chunk]) : chunk
    pendingCr = content[content.length - 1] === cr[0]
    if (pendingCr) content = content.subarray(0, content.length - 1)
    hash.update(withLfLineEndings(content))
  }
  if (pendingCr) hash.update(cr)
  return hash.digest()
}

async function computeFileDigest(file: string): Promise<Buffer> {
  return lfDigest(createReadStream(file))
}

async function fileDigest(file: string): Promise<Buffer> {
  let digest = fileDigests.get(file)
  if (!digest) {
    digest = computeFileDigest(file)
    fileDigests.set(file, digest)
  }
  return digest
}

export async function hashContent(
  files: string[],
  hashedContent: string
): Promise<string> {
  const result = createHash('sha256')
  let hasMatch = false
  for (const file of await globFiles(files)) {
    result.update(await fileDigest(file))
    hasMatch = true
  }
  if (hashedContent.length > 0) {
    const content = withLfLineEndings(Buffer.from(hashedContent))
    result.update(createHash('sha256').update(content).digest())
    hasMatch = true
  }
  return hasMatch ? result.digest('hex') : ''
}

// Whether a key returned by the cache service is the primary key of a cache. The cache
// service matches keys case-insensitively, and may return them with another case (cache
// service v1 and GHES return lowercased keys), so this is what @actions/cache does too.
export function isExactKeyMatch(
  primaryKey: string,
  restoredKey: string
): boolean {
  return (
    restoredKey.localeCompare(primaryKey, undefined, {
      sensitivity: 'accent'
    }) === 0
  )
}

// Why the cache service would reject a key, if it would. @actions/cache throws errors
// for such keys, but only when it actually restores or saves caches (not when cache-mode
// doesn't permit it).
export function keyValidationError(key: string): string | undefined {
  if (key.length > 512) return `cache key ${key} is longer than 512 characters`
  if (key.includes(',')) return `cache key ${key} contains commas`
  return undefined
}

export interface KeyParts {
  job: string
  matrixHashedContent: string
  extraSharedKey: string
  extraKey: string
  inputFiles: string[]
  extraHashedContent: string
}

// Computes the key of a cache, and its restore keys, from the most specific to the least
// specific one. Each part of the key that is set adds a restore key, made of the parts
// before it.
export async function cacheKeys(
  prefix: string,
  parts: KeyParts
): Promise<{key: string; restoreKeys: string[]}> {
  let key = prefix
  const restoreKeys: string[] = []

  if (parts.job.length > 0) {
    restoreKeys.push(`${key}-`)
    key = `${key}-${parts.job}`
  }

  if (parts.matrixHashedContent.length > 0) {
    restoreKeys.push(`${key}-`)
    const matrixHash = await hashContent([], parts.matrixHashedContent)
    key = `${key}-matrix-${matrixHash}`
  }

  if (parts.extraSharedKey.length > 0) {
    restoreKeys.push(`${key}-`)
    key = `${key}-${parts.extraSharedKey}`
  }

  if (parts.extraKey.length > 0) {
    restoreKeys.push(`${key}-`)
    key = `${key}-${parts.extraKey}`
  }

  // Empty if no input file matched and there's no extra hashed content
  const hash = await hashContent(parts.inputFiles, parts.extraHashedContent)
  if (hash.length > 0) {
    restoreKeys.push(`${key}-`)
    key = `${key}-${hash}`
  }

  restoreKeys.reverse()

  return {key, restoreKeys}
}
