import assert from 'node:assert/strict'
import {describe, it} from 'node:test'
import {parseFileList, rootPrefix} from '../src/inputs.ts'

describe('rootPrefix', () => {
  it('adds a trailing separator', () => {
    assert.equal(rootPrefix('.'), './')
    assert.equal(rootPrefix('backend'), 'backend/')
  })

  it('keeps existing trailing separators', () => {
    assert.equal(rootPrefix('backend/'), 'backend/')
    assert.equal(rootPrefix('backend\\'), 'backend\\')
  })

  it('is the repository root when empty', () => {
    assert.equal(rootPrefix(''), './')
  })
})

describe('parseFileList', () => {
  it('accepts a single path or glob', () => {
    assert.deepEqual(parseFileList('deps.json', 'extraFiles'), ['deps.json'])
    assert.deepEqual(parseFileList('scripts/*.sh', 'extraFiles'), [
      'scripts/*.sh'
    ])
  })

  it('accepts globs starting with a character class', () => {
    assert.deepEqual(parseFileList('[ab].sbt', 'extraFiles'), ['[ab].sbt'])
    assert.deepEqual(parseFileList('[0-9]', 'extraFiles'), ['[0-9]'])
  })

  it('accepts JSON arrays of strings', () => {
    assert.deepEqual(parseFileList('["a.json", "b/*.sh"]', 'extraFiles'), [
      'a.json',
      'b/*.sh'
    ])
    assert.deepEqual(parseFileList('[]', 'extraFiles'), [])
  })

  it('is empty for empty values', () => {
    assert.deepEqual(parseFileList('', 'extraFiles'), [])
  })

  it('rejects malformed JSON arrays', () => {
    assert.throws(
      () => parseFileList('["a.json",]', 'extraSbtFiles'),
      /Invalid extraSbtFiles input/
    )
  })

  it('rejects JSON arrays of non-strings', () => {
    assert.throws(
      () => parseFileList('[123]', 'extraFiles'),
      /Invalid extraFiles input.*not an array of strings/
    )
    assert.throws(
      () => parseFileList('["a", null]', 'extraFiles'),
      /Invalid extraFiles input/
    )
  })
})
