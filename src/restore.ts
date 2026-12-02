import * as cache from '@actions/cache'
import * as core from '@actions/core'
import * as os from 'os'
import {
  cacheModeAllowsRead,
  cacheModeAllowsWrite,
  setupCacheMode
} from './cacheMode.js'
import {
  getBooleanInput,
  parseFileList,
  readCsCacheFiles,
  resolveUserPath,
  rootPrefix
} from './inputs.js'
import {
  cacheKeys,
  globFiles,
  isExactKeyMatch,
  keyValidationError,
  withImplicitDescendants
} from './keys.js'
import {defaultCoursierCachePath, millCachePaths} from './paths.js'

// This should catch some ETIMEDOUT errors seen in the restore cache step.
// Same as https://github.com/actions/cache/blob/0638051e9af2c23d10bb70fa9beffcad6cff9ce3/src/save.ts#L10
process.on('uncaughtException', e => core.warning(e.message))

// Why caches can be neither restored nor saved, if they can't. We don't compute their keys
// then, which saves hashing the build files.
function cachesUnavailableReason(): string | undefined {
  if (!cacheModeAllowsRead() && !cacheModeAllowsWrite())
    return "cache-mode doesn't permit reads nor writes"
  if (!cache.isFeatureAvailable()) return 'the cache service is not available'
  return undefined
}

async function restoreCache(
  id: string,
  paths: string[],
  inputFiles: string[],
  job: string,
  extraSharedKey: string,
  extraKey: string,
  matrixHashedContent: string,
  extraHashedContent: string,
  disableFallback: boolean,
  platformSpecific: boolean
): Promise<void> {
  const upperId = id.toLocaleUpperCase('en-US')
  const cacheHitId = `cache-hit-${id}`

  const unavailableReason = cachesUnavailableReason()
  if (unavailableReason) {
    core.setOutput(cacheHitId, 'false')
    core.info(`${id} cache not restored nor saved: ${unavailableReason}.`)
    return
  }

  // Unlike the coursier cache, whose path depends on the OS, and whose content
  // can be shared across CPU architectures, the other caches have the same paths
  // on all platforms, but may contain platform-specific files (native launchers, …)
  const {key, restoreKeys} = await cacheKeys(
    platformSpecific ? `${id}-${process.platform}-${process.arch}` : id,
    {
      job,
      matrixHashedContent,
      extraSharedKey,
      extraKey,
      inputFiles,
      extraHashedContent
    }
  )

  core.info(`${id} cache keys${disableFallback ? ' (fallback disabled)' : ''}:`)
  core.info(`  ${key}`)
  for (const restoreKey of restoreKeys) {
    core.info(`  ${restoreKey}`)
  }

  // Neither restore nor save caches with invalid keys (with commas from extraKey, say),
  // which @actions/cache would reject
  const keyError = [key, ...restoreKeys]
    .map(keyValidationError)
    .find(err => err !== undefined)
  if (keyError) {
    core.setOutput(cacheHitId, 'false')
    core.warning(`Not restoring nor saving the ${id} cache: ${keyError}`)
    return
  }

  core.saveState(`${upperId}_CACHE_PATHS`, JSON.stringify(paths))
  core.saveState(`${upperId}_CACHE_KEY`, key)

  let restoreKey: string | undefined = undefined

  try {
    restoreKey = await cache.restoreCache(
      paths,
      key,
      disableFallback ? [] : restoreKeys
    )
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    core.warning(msg)
  }

  const saveMessage = cacheModeAllowsWrite()
    ? `${id} cache will be saved in post run job.`
    : `${id} cache will not be saved in post run job (cache-mode doesn't permit writes).`

  if (!restoreKey) {
    core.setOutput(cacheHitId, 'false')
    core.info(
      cacheModeAllowsRead()
        ? `${id} cache not found.`
        : `${id} cache restore skipped (cache-mode doesn't permit reads).`
    )
    core.info(saveMessage)
    return
  }

  if (isExactKeyMatch(key, restoreKey)) {
    core.setOutput(cacheHitId, 'true')
    core.info(`${id} cache hit.`)
    core.info(`${id} cache will not be saved in post run job.`)
  } else {
    core.setOutput(cacheHitId, 'false')
    core.info(`${id} cache miss, fell back on ${restoreKey}.`)
    core.info(saveMessage)
  }
  core.info('  ')
  core.saveState(`${upperId}_CACHE_RESULT`, restoreKey)
}

async function restoreCoursierCache(
  inputFiles: string[],
  job: string,
  extraSharedKey: string,
  extraKey: string,
  matrixHashedContent: string,
  extraHashedContent: string,
  disableFallback: boolean
): Promise<void> {
  let paths: string[] = []

  const userSpecifiedCachePath = core.getInput('path')
  if (userSpecifiedCachePath) {
    // Passed as is to @actions/cache, as the paths are part of the cache version
    paths = [userSpecifiedCachePath]
    // Coursier doesn't expand '~', and subsequent steps may run in other directories
    core.exportVariable(
      'COURSIER_CACHE',
      resolveUserPath(userSpecifiedCachePath, os.homedir(), process.cwd())
    )
  } else if (process.env['COURSIER_CACHE']) {
    paths = [process.env['COURSIER_CACHE']]
  } else {
    paths = [defaultCoursierCachePath(process.platform, process.env)]
  }

  await restoreCache(
    'coursier',
    paths,
    inputFiles,
    job,
    extraSharedKey,
    extraKey,
    matrixHashedContent,
    extraHashedContent,
    disableFallback,
    false
  )
}

async function restoreSbtCache(
  inputFiles: string[],
  job: string,
  extraSharedKey: string,
  extraKey: string,
  matrixHashedContent: string,
  extraHashedContent: string,
  disableFallback: boolean
): Promise<void> {
  await restoreCache(
    'sbt-ivy2-cache',
    ['~/.sbt', '~/.ivy2/cache'],
    inputFiles,
    job,
    extraSharedKey,
    extraKey,
    matrixHashedContent,
    extraHashedContent,
    disableFallback,
    true
  )
}

async function restoreMillCache(
  inputFiles: string[],
  job: string,
  extraSharedKey: string,
  extraKey: string,
  matrixHashedContent: string,
  extraHashedContent: string,
  disableFallback: boolean
): Promise<void> {
  await restoreCache(
    'mill',
    millCachePaths(process.platform, process.env),
    inputFiles,
    job,
    extraSharedKey,
    extraKey,
    matrixHashedContent,
    extraHashedContent,
    disableFallback,
    true
  )
}

async function restoreAmmoniteCache(
  inputFiles: string[],
  job: string,
  extraSharedKey: string,
  extraKey: string,
  matrixHashedContent: string,
  extraHashedContent: string,
  disableFallback: boolean
): Promise<void> {
  await restoreCache(
    'ammonite',
    ['~/.ammonite'],
    inputFiles,
    job,
    extraSharedKey,
    extraKey,
    matrixHashedContent,
    extraHashedContent,
    disableFallback,
    true
  )
}

function readExtraFiles(variableName: string): string[] {
  const extraFiles = parseFileList(core.getInput(variableName), variableName)
  // Users may pass directories, whose files we take into account then
  return withImplicitDescendants(extraFiles)
}

function readExtraKeys(variableName: string): string {
  return core.getInput(variableName)
}

async function run(): Promise<void> {
  const cacheMode = setupCacheMode()
  if (cacheMode.length > 0) {
    core.info(`Effective cache-mode: ${cacheMode}`)
  }
  if (!cache.isFeatureAvailable()) {
    core.warning(
      'The cache service is not available, caches will not be restored nor saved.'
    )
  }

  const root = rootPrefix(core.getInput('root'))

  let extraFiles = readExtraFiles('extraFiles')

  if (getBooleanInput('read-cs-cache-files', true)) {
    const csCacheFiles = await readCsCacheFiles('.github/cs-cache-files')
    extraFiles = extraFiles.concat(withImplicitDescendants(csCacheFiles))
  }

  const extraSbtFiles = readExtraFiles('extraSbtFiles')
  const extraMillFiles = readExtraFiles('extraMillFiles')
  const extraAmmoniteFiles = readExtraFiles('ammoniteScripts')

  const extraHashedContent = readExtraKeys('extraHashedContent')
  const extraCoursierHashedContent = readExtraKeys('extraCoursierHashedContent')
  const extraSbtHashedContent = readExtraKeys('extraSbtHashedContent')
  const extraMillHashedContent = readExtraKeys('extraMillHashedContent')
  const extraAmmoniteHashedContent = readExtraKeys('extraAmmoniteHashedContent')

  const cacheVersion = process.env['COURSIER_CACHE_ACTION_CACHE_VERSION'] ?? ''
  if (cacheVersion.length > 0) {
    core.info(
      `Cache invalidation: COURSIER_CACHE_ACTION_CACHE_VERSION is set to '${cacheVersion}', taking it into account in all cache keys.`
    )
  }

  const effectiveExtraHashedContent =
    cacheVersion.length > 0
      ? `${extraHashedContent}\n${cacheVersion}`
      : extraHashedContent

  const extraKey = readExtraKeys('extraKey')
  const extraCoursierKey = readExtraKeys('extraCoursierKey')
  const extraSbtKey = readExtraKeys('extraSbtKey')
  const extraMillKey = readExtraKeys('extraMillKey')
  const extraAmmoniteKey = readExtraKeys('extraAmmoniteKey')

  const ignoreJobAsPartCacheKey = getBooleanInput('ignoreJob', false)
  const ignoreMatrixAsPartCacheKey = getBooleanInput('ignoreMatrix', false)
  const ignoreAmmonite = getBooleanInput('ignoreAmmonite', false)
  const disableFallback = getBooleanInput('disableFallback', false)

  const job = ignoreJobAsPartCacheKey ? '' : readExtraKeys('job')
  let matrix = readExtraKeys('matrix')
  if (
    matrix === 'null' ||
    matrix === 'undefined' ||
    matrix === '{}' ||
    ignoreMatrixAsPartCacheKey
  ) {
    matrix = ''
  }

  // '**' only matches nested directories as a path segment of its own: 'project/**.sbt'
  // would be the same as 'project/*.sbt'
  const sbtGlobs = [
    `${root}*.sbt`,
    `${root}project/**/*.sbt`,
    `${root}project/build.properties`,
    `${root}project/**/*.scala`,
    // sources generated by the build (by sbt-buildinfo, …)
    `!${root}project/**/target/**`
  ].concat(extraSbtFiles)

  // Files whose presence uniquely identifies a Mill project
  // (unlike *.sc files, which can be plain Ammonite scripts)
  const millSpecificGlobs = [
    `${root}build.mill`,
    `${root}build.mill.yaml`,
    `${root}build.mill.scala`,
    `${root}mill-build/build.mill`,
    `${root}mill-build/build.mill.yaml`,
    `${root}mill-build/build.mill.scala`,
    `${root}.mill-*`,
    `${root}.config/mill-*`,
    `${root}mill`,
    `${root}mill.bat`,
    `${root}millw`
  ].concat(extraMillFiles)
  const millLegacyGlobs = [`${root}*.sc`, `${root}*.mill.scala`]
  const millGlobs = [
    `${root}*.mill`,
    `${root}*.mill.yaml`,
    `${root}**/package.mill`,
    `${root}**/package.mill.yaml`,
    `${root}**/package.mill.scala`,
    // sources of the meta-build
    `${root}mill-build/src/**/*.scala`
  ]
    .concat(millLegacyGlobs)
    .concat(millSpecificGlobs)

  const ammoniteGlobs = [`${root}*.sc`, `${root}*/*.sc`].concat(
    extraAmmoniteFiles
  )

  const [hasSbtFiles, hasMillFiles, hasAmmoniteFiles] = await Promise.all([
    globFiles(sbtGlobs).then(files => files.length > 0),
    globFiles(millSpecificGlobs).then(files => files.length > 0),
    globFiles(ammoniteGlobs).then(files => files.length > 0)
  ])

  // Without mill-specific files, the mill globs can only match *.sc files, that are
  // Ammonite scripts then (ignored if ignoreAmmonite is set), and looking for
  // **/package.mill* would walk the whole repository for nothing
  const coursierInputFiles = sbtGlobs
    .concat(hasMillFiles ? millGlobs : [])
    .concat(ignoreAmmonite ? [] : ammoniteGlobs)
    .concat(extraFiles)

  const coursierHashedContent: Record<string, string> = {
    sbt: extraSbtHashedContent,
    mill: extraMillHashedContent,
    other: effectiveExtraHashedContent,
    coursier: extraCoursierHashedContent
  }
  if (!ignoreAmmonite) {
    coursierHashedContent.amm = extraAmmoniteHashedContent
  }

  await restoreCoursierCache(
    coursierInputFiles,
    job,
    extraKey,
    extraCoursierKey,
    matrix,
    JSON.stringify(coursierHashedContent),
    disableFallback
  )

  if (hasSbtFiles) {
    await restoreSbtCache(
      sbtGlobs.concat(extraFiles),
      job,
      extraKey,
      extraSbtKey,
      matrix,
      JSON.stringify({
        sbt: extraSbtHashedContent,
        other: effectiveExtraHashedContent
      }),
      disableFallback
    )
  }

  if (hasMillFiles) {
    await restoreMillCache(
      millGlobs.concat(extraFiles),
      job,
      extraKey,
      extraMillKey,
      matrix,
      JSON.stringify({
        mill: extraMillHashedContent,
        other: effectiveExtraHashedContent
      }),
      disableFallback
    )
  }

  if (ignoreAmmonite && hasAmmoniteFiles) {
    core.info(
      'Ammonite scripts found but ignoreAmmonite is set — skipping Ammonite cache.'
    )
  } else if (ignoreAmmonite && !hasAmmoniteFiles) {
    core.info(
      'ignoreAmmonite is set but no Ammonite scripts were found — nothing to skip.'
    )
  } else if (hasAmmoniteFiles) {
    await restoreAmmoniteCache(
      ammoniteGlobs.concat(extraFiles),
      job,
      extraKey,
      extraAmmoniteKey,
      matrix,
      JSON.stringify({
        amm: extraAmmoniteHashedContent,
        other: effectiveExtraHashedContent
      }),
      disableFallback
    )
  }
}

async function doRun(): Promise<void> {
  try {
    await run()
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    core.setFailed(msg)
  }
}

doRun()
