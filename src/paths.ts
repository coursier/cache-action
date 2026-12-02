// Default locations of the caches

import * as path from 'path'

// XDG_CACHE_HOME, if it's set to an absolute path (it's ignored otherwise, as per the XDG
// base directory specification)
function xdgCacheHome(env: NodeJS.ProcessEnv): string | undefined {
  const dir = env['XDG_CACHE_HOME']
  return dir && path.isAbsolute(dir) ? dir : undefined
}

// The coursier cache itself (v1), not the directory containing it, that also holds the
// archive cache (arc, whose extracted archives can be extracted again from the archives in
// v1), and the privileged archive cache (priv, which has files only root can read, and
// which tar fails to save then)
export function defaultCoursierCachePath(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv
): string {
  if (platform === 'win32') return '~\\AppData\\Local\\Coursier\\Cache\\v1'
  if (platform === 'darwin') return '~/Library/Caches/Coursier/v1'
  const xdgCache = xdgCacheHome(env)
  if (xdgCache) return `${xdgCache}/coursier/v1`
  return '~/.cache/coursier/v1'
}

// Where mill, and its launchers, put the files we cache
export function millCachePaths(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv
): string[] {
  // The mill.bat launchers download mill in ~/.mill/download by default
  if (platform === 'win32') return ['~/.cache/mill', '~/.mill/download']
  // The mill launcher script respects XDG_CACHE_HOME
  const xdgCache = xdgCacheHome(env)
  if (xdgCache) return [`${xdgCache}/mill`]
  return ['~/.cache/mill']
}
