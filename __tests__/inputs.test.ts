import assert from 'node:assert/strict'
import {after, afterEach, before, describe, it} from 'node:test'
import {mkdtemp, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import * as path from 'node:path'
import {
  getBooleanInput,
  matrixHashedContent,
  parseCsCacheFiles,
  parseFileList,
  readCsCacheFiles,
  resolveUserPath,
  rootPrefix
} from '../src/inputs.ts'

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

describe('getBooleanInput', () => {
  const name = 'read-cs-cache-files'
  const envVar = 'INPUT_READ-CS-CACHE-FILES'

  afterEach(() => {
    delete process.env[envVar]
  })

  it('accepts YAML 1.2 booleans', () => {
    for (const value of ['false', 'False', 'FALSE']) {
      process.env[envVar] = value
      assert.equal(getBooleanInput(name, true), false)
    }
    process.env[envVar] = 'True'
    assert.equal(getBooleanInput(name, false), true)
  })

  it('gives the default value for empty values', () => {
    process.env[envVar] = ''
    assert.equal(getBooleanInput(name, true), true)
    delete process.env[envVar]
    assert.equal(getBooleanInput(name, false), false)
  })

  it('rejects other values', () => {
    process.env[envVar] = 'flase'
    assert.throws(() => getBooleanInput(name, true), TypeError)
  })
})

describe('parseCsCacheFiles', () => {
  it('has one entry per line', () => {
    assert.deepEqual(parseCsCacheFiles('a.json\r\nb/*.sh\n'), [
      'a.json',
      'b/*.sh',
      ''
    ])
  })

  it('drops the byte order mark', () => {
    assert.deepEqual(parseCsCacheFiles('\uFEFFa.json'), ['a.json'])
  })
})

describe('readCsCacheFiles', () => {
  let tmp = ''

  before(async () => {
    tmp = await mkdtemp(path.join(tmpdir(), 'cache-action-test-'))
  })

  after(async () => {
    await rm(tmp, {recursive: true, force: true})
  })

  it('reads the file entries', async () => {
    const file = path.join(tmp, 'cs-cache-files')
    await writeFile(file, 'a.json\nb/*.sh')
    assert.deepEqual(await readCsCacheFiles(file), ['a.json', 'b/*.sh'])
  })

  it('is empty when there is no file', async () => {
    assert.deepEqual(await readCsCacheFiles(path.join(tmp, 'nope')), [])
    assert.deepEqual(await readCsCacheFiles(tmp), [])
  })
})

describe('resolveUserPath', () => {
  const home = path.resolve('/home', 'runner')
  const cwd = path.resolve('/work', 'repo')

  it('expands a leading ~', () => {
    assert.equal(resolveUserPath('~', home, cwd), home)
    assert.equal(
      resolveUserPath('~/my-cache', home, cwd),
      path.join(home, 'my-cache')
    )
    assert.equal(
      resolveUserPath(`~${path.sep}a${path.sep}b`, home, cwd),
      path.join(home, 'a', 'b')
    )
  })

  it('resolves relative paths against the working directory', () => {
    assert.equal(
      resolveUserPath('.coursier-cache', home, cwd),
      path.join(cwd, '.coursier-cache')
    )
    assert.equal(resolveUserPath('~foo', home, cwd), path.join(cwd, '~foo'))
  })

  it('keeps absolute paths', () => {
    const abs = path.resolve('/tmp', 'cache')
    assert.equal(resolveUserPath(abs, home, cwd), abs)
  })
})

describe('matrixHashedContent', () => {
  it('is the matrix as is', () => {
    assert.equal(
      matrixHashedContent('{"os":"ubuntu-latest"}'),
      '{"os":"ubuntu-latest"}'
    )
  })

  it('is empty without matrix', () => {
    for (const matrix of ['', 'null', 'undefined', '{}'])
      assert.equal(matrixHashedContent(matrix), '')
  })
})
