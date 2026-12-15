import assert from 'node:assert/strict'
import {describe, it} from 'node:test'
import {defaultCoursierCachePath, millCachePaths} from '../src/paths.ts'

describe('defaultCoursierCachePath', () => {
  it('depends on the OS', () => {
    assert.equal(defaultCoursierCachePath('linux', {}), '~/.cache/coursier/v1')
    assert.equal(
      defaultCoursierCachePath('darwin', {}),
      '~/Library/Caches/Coursier/v1'
    )
    assert.equal(
      defaultCoursierCachePath('win32', {}),
      '~\\AppData\\Local\\Coursier\\Cache\\v1'
    )
  })

  it('respects XDG_CACHE_HOME on Linux', () => {
    const env = {XDG_CACHE_HOME: '/cache'}
    assert.equal(defaultCoursierCachePath('linux', env), '/cache/coursier/v1')
    assert.equal(
      defaultCoursierCachePath('darwin', env),
      '~/Library/Caches/Coursier/v1'
    )
  })

  it('ignores relative XDG_CACHE_HOME values', () => {
    assert.equal(
      defaultCoursierCachePath('linux', {XDG_CACHE_HOME: 'cache'}),
      '~/.cache/coursier/v1'
    )
  })
})

describe('millCachePaths', () => {
  it('has the download directory of mill.bat on Windows', () => {
    assert.deepEqual(millCachePaths('win32', {}), [
      '~/.cache/mill',
      '~/.mill/download'
    ])
  })

  it('respects XDG_CACHE_HOME elsewhere', () => {
    assert.deepEqual(millCachePaths('linux', {}), ['~/.cache/mill'])
    assert.deepEqual(millCachePaths('darwin', {XDG_CACHE_HOME: '/cache'}), [
      '/cache/mill'
    ])
  })
})
