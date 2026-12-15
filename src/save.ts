// adapted from https://github.com/c-hive/gha-npm-cache/blob/1d899ca6403e4536a2855679ab78f5b89a870863/src/save.js

import * as cache from '@actions/cache'
import * as core from '@actions/core'
import * as glob from '@actions/glob'
import {unlink} from 'fs/promises'
import {cacheModeAllowsWrite, setupCacheMode} from './cacheMode.js'
import {isExactKeyMatch} from './keys.js'

// beforeSave is only run if the cache is actually saved.
// Returns whether the cache was saved.
async function saveCache(
  id: string,
  beforeSave?: () => Promise<void>
): Promise<boolean> {
  const upperId = id.toLocaleUpperCase('en-US')
  const primaryKey = core.getState(`${upperId}_CACHE_KEY`)

  if (!primaryKey) {
    return false
  }

  const cacheKey = core.getState(`${upperId}_CACHE_RESULT`)
  const cachePaths = JSON.parse(
    core.getState(`${upperId}_CACHE_PATHS`)
  ) as string[]

  core.info(`${id} cache key:`)
  core.info(`  ${primaryKey}`)
  if (cacheKey.length > 0) {
    core.info(`${id} cache restored from:`)
    core.info(`  ${cacheKey}`)
  }

  if (isExactKeyMatch(primaryKey, cacheKey)) {
    core.info(`${id} cache hit, not saving cache.`)
    return false
  }

  if (!cacheModeAllowsWrite()) {
    core.info(`${id} cache-mode doesn't permit writes, not saving cache.`)
    return false
  }

  // @actions/cache logs and swallows most errors itself (like failures to reserve a cache,
  // when another job is saving it). Others (invalid paths or key, …) only concern this
  // cache, so we don't let them prevent the other caches from being saved.
  let saved = false
  try {
    core.info(`Saving ${id} cache`)
    if (beforeSave) await beforeSave()
    // -1 if the cache wasn't saved, @actions/cache having logged why
    saved = (await cache.saveCache(cachePaths, primaryKey)) !== -1
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    core.warning(`Failed to save the ${id} cache: ${msg}`)
  }
  core.info('  ')
  return saved
}

async function deleteGlobMatches(pattern: string): Promise<void> {
  const globber = await glob.create(pattern)
  for (const f of await globber.glob()) {
    try {
      await unlink(f)
    } catch {
      // ignore errors (e.g. file already deleted or permission issues)
    }
  }
}

async function cleanupSbtIvy2Cache(): Promise<void> {
  // Delete these files to avoid unnecessary cache updates — they are
  // regenerated on every build and should not be part of the cached archive.
  await deleteGlobMatches('~/.ivy2/cache/**/ivydata-*.properties')
  await deleteGlobMatches('~/.sbt/**/*.lock')
}

// This should catch some EBADF errors seen in the post cache step.
// Same as https://github.com/actions/cache/blob/0638051e9af2c23d10bb70fa9beffcad6cff9ce3/src/save.ts#L10
process.on('uncaughtException', e => core.warning(e.message))

// Returns the ids of the saved caches
async function run(): Promise<string[]> {
  setupCacheMode()
  const saved: string[] = []
  if (await saveCache('coursier')) saved.push('coursier')
  if (await saveCache('sbt-ivy2-cache', cleanupSbtIvy2Cache))
    saved.push('sbt-ivy2-cache')
  if (await saveCache('mill')) saved.push('mill')
  if (await saveCache('ammonite')) saved.push('ammonite')
  return saved
}

async function doRun(): Promise<void> {
  try {
    const saved = await run()
    core.info(
      saved.length > 0 ? `Saved caches: ${saved.join(', ')}` : 'No cache saved'
    )
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    core.warning(`Caught ${msg}, ignoring it`)
  }

  // Explicit termination to make sure we don't hang with some dangling promises.
  // Same as https://github.com/actions/cache/blob/0c45773b623bea8c8e75f6c82b208c3cf94ea4f9/src/saveImpl.ts#L116-L123
  // Waiting for stdout to be flushed first, so that no log is lost.
  process.stdout.write('', () => process.exit(0))
}

doRun()
