import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir, mkdtemp, realpath, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import * as path from 'node:path'
import {after, before, describe, it} from 'node:test'
import {
  cacheKeys,
  globFiles,
  hashContent,
  isExactKeyMatch,
  keyValidationError,
  lfDigest,
  relativeToWorkspace,
  withImplicitDescendants,
  withLfLineEndings
} from '../src/keys.ts'

const noParts = {
  job: '',
  matrixHashedContent: '',
  extraSharedKey: '',
  extraKey: '',
  inputFiles: [],
  extraHashedContent: ''
}

describe('withLfLineEndings', () => {
  it('converts CRLF line endings to LF', () => {
    assert.equal(
      withLfLineEndings(Buffer.from('a\r\nb\r\n')).toString(),
      'a\nb\n'
    )
  })

  it('leaves lone CR and non-ASCII bytes alone', () => {
    const content = Buffer.from([0x61, 0x0d, 0x62, 0xe9, 0x0d, 0x0a, 0xff])
    assert.deepEqual(
      withLfLineEndings(content),
      Buffer.from([0x61, 0x0d, 0x62, 0xe9, 0x0a, 0xff])
    )
  })
})

describe('lfDigest', () => {
  function digest(content: Buffer): Buffer {
    return createHash('sha256').update(withLfLineEndings(content)).digest()
  }

  it('hashes chunks like withLfLineEndings does their concatenation', async () => {
    const chunks = ['a\r', '\nb\r', '', '\r\n', 'c\r', 'd\r\n\r', '\r'].map(c =>
      Buffer.from(c)
    )
    // all the ways to split the chunks above in two
    for (let i = 0; i <= chunks.length; i++) {
      const parts = [
        Buffer.concat(chunks.slice(0, i)),
        Buffer.concat(chunks.slice(i))
      ]
      assert.deepEqual(await lfDigest(parts), digest(Buffer.concat(chunks)))
    }
    assert.deepEqual(await lfDigest(chunks), digest(Buffer.concat(chunks)))
  })

  it('keeps a trailing CR', async () => {
    assert.deepEqual(
      await lfDigest([Buffer.from('a\r')]),
      digest(Buffer.from('a\r'))
    )
    assert.deepEqual(await lfDigest([]), digest(Buffer.alloc(0)))
  })
})

describe('hashContent', () => {
  let tmp = ''
  let workspace = ''
  let previousWorkspace: string | undefined

  before(async () => {
    tmp = await realpath(
      await mkdtemp(path.join(tmpdir(), 'cache-action-test-'))
    )
    workspace = path.join(tmp, 'workspace')
    await mkdir(workspace)
    previousWorkspace = process.env['GITHUB_WORKSPACE']
    process.env['GITHUB_WORKSPACE'] = workspace
    await writeFile(path.join(workspace, 'lf.sbt'), 'a\nb\n')
    await writeFile(path.join(workspace, 'crlf.sbt'), 'a\r\nb\r\n')
    await writeFile(path.join(workspace, 'other.sbt'), 'c\n')
    await writeFile(path.join(tmp, 'outside.sbt'), 'a\n')
    await mkdir(path.join(workspace, 'project', 'b'), {recursive: true})
    await writeFile(path.join(workspace, 'project', 'b', 'a.scala'), '1\n')
    await writeFile(path.join(workspace, 'project', 'a.scala'), '2\n')
    await writeFile(path.join(workspace, 'project', 'c.scala'), '3\n')
    await mkdir(path.join(workspace, 'mill', 'src'), {recursive: true})
    await writeFile(path.join(workspace, 'mill', 'src', 'Foo.scala'), '4\n')
  })

  after(async () => {
    if (previousWorkspace === undefined) delete process.env['GITHUB_WORKSPACE']
    else process.env['GITHUB_WORKSPACE'] = previousWorkspace
    await rm(tmp, {recursive: true, force: true})
  })

  it('hashes CRLF files like LF ones', async () => {
    assert.equal(
      await hashContent([path.join(workspace, 'crlf.sbt')], ''),
      await hashContent([path.join(workspace, 'lf.sbt')], '')
    )
  })

  it('depends on the file content', async () => {
    assert.notEqual(
      await hashContent([path.join(workspace, 'lf.sbt')], ''),
      await hashContent([path.join(workspace, 'other.sbt')], '')
    )
  })

  it('depends on the hashed content', async () => {
    const files = [path.join(workspace, 'lf.sbt')]
    assert.notEqual(
      await hashContent(files, 'foo'),
      await hashContent(files, 'bar')
    )
  })

  it('is empty when nothing matches', async () => {
    assert.equal(await hashContent([path.join(workspace, '*.mill')], ''), '')
    assert.equal(await hashContent([], ''), '')
  })

  it('ignores files outside of the workspace', async () => {
    assert.equal(await hashContent([path.join(tmp, 'outside.sbt')], ''), '')
  })

  it('accepts a workspace path with a trailing separator', async () => {
    const files = [path.join(workspace, 'lf.sbt')]
    const expected = await hashContent(files, '')
    process.env['GITHUB_WORKSPACE'] = `${workspace}${path.sep}`
    try {
      assert.equal(await hashContent(files, ''), expected)
    } finally {
      process.env['GITHUB_WORKSPACE'] = workspace
    }
  })

  it('sorts files by their path relative to the workspace', async () => {
    const project = path.join(workspace, 'project')
    assert.deepEqual(
      await globFiles([
        path.join(project, 'c.scala'),
        path.join(project, 'b', '*.scala'),
        path.join(project, 'a.scala')
      ]),
      [
        path.join(project, 'a.scala'),
        path.join(project, 'b', 'a.scala'),
        path.join(project, 'c.scala')
      ]
    )
  })

  it('does not match directories, nor the files under them', async () => {
    assert.deepEqual(await globFiles([path.join(workspace, 'mill')]), [])
    assert.deepEqual(await globFiles([path.join(workspace, 'mi*')]), [])
  })

  it('matches the files under directories with withImplicitDescendants', async () => {
    assert.deepEqual(
      await globFiles(withImplicitDescendants([path.join(workspace, 'mill')])),
      [path.join(workspace, 'mill', 'src', 'Foo.scala')]
    )
  })

  it('does not depend on the order of the patterns', async () => {
    const a = path.join(workspace, 'lf.sbt')
    const b = path.join(workspace, 'other.sbt')
    assert.equal(await hashContent([a, b], ''), await hashContent([b, a], ''))
  })

  it('keeps hashing content the same way', async () => {
    // Changing this hash changes the cache keys of all users
    assert.equal(
      await hashContent([], '{"os":"ubuntu-latest","scala":"3"}'),
      'a680f79d90885dce0b12ba3c9a6a126268fed164c5c7585a296e7fe6c5722aa4'
    )
  })
})

describe('cacheKeys', () => {
  it('only has the prefix when no part is set', async () => {
    assert.deepEqual(await cacheKeys('mill', noParts), {
      key: 'mill',
      restoreKeys: []
    })
  })

  it('falls back on less and less specific keys', async () => {
    const matrix = '{"scala":"3"}'
    const matrixHash = await hashContent([], matrix)
    const hash = await hashContent([], 'content')
    const {key, restoreKeys} = await cacheKeys('coursier', {
      job: 'test',
      matrixHashedContent: matrix,
      extraSharedKey: 'shared',
      extraKey: 'extra',
      inputFiles: [],
      extraHashedContent: 'content'
    })
    const base = `coursier-test-matrix-${matrixHash}`
    assert.equal(key, `${base}-shared-extra-${hash}`)
    assert.deepEqual(restoreKeys, [
      `${base}-shared-extra-`,
      `${base}-shared-`,
      `${base}-`,
      'coursier-test-',
      'coursier-'
    ])
  })

  it('leaves out the hash when no input file matches', async () => {
    assert.deepEqual(
      await cacheKeys('mill', {
        ...noParts,
        extraKey: 'foo',
        inputFiles: [path.join(tmpdir(), 'cache-action-test-nope', '*.mill')]
      }),
      {key: 'mill-foo', restoreKeys: ['mill-']}
    )
  })

  it('leaves out the parts that are not set', async () => {
    assert.deepEqual(
      await cacheKeys('sbt-ivy2-cache-linux-x64', {
        ...noParts,
        extraKey: 'foo'
      }),
      {
        key: 'sbt-ivy2-cache-linux-x64-foo',
        restoreKeys: ['sbt-ivy2-cache-linux-x64-']
      }
    )
  })
})

describe('isExactKeyMatch', () => {
  it('matches keys that only differ by case', () => {
    assert.equal(
      isExactKeyMatch('coursier-BuildLinux-abc', 'coursier-buildlinux-abc'),
      true
    )
    assert.equal(
      isExactKeyMatch('coursier-test-abc', 'coursier-test-abc'),
      true
    )
  })

  it('does not match other keys', () => {
    assert.equal(isExactKeyMatch('coursier-test-abc', 'coursier-test-'), false)
    assert.equal(isExactKeyMatch('coursier-test-abc', ''), false)
  })
})

describe('relativeToWorkspace', () => {
  const ws = path.resolve('/work', 'repo')

  it('returns the path of files in the workspace relative to it', () => {
    assert.equal(
      relativeToWorkspace([ws], path.join(ws, 'project', 'a.sbt')),
      path.join('project', 'a.sbt')
    )
    assert.equal(
      relativeToWorkspace([`${ws}${path.sep}`], path.join(ws, 'a')),
      'a'
    )
    assert.equal(relativeToWorkspace([ws], path.join(ws, '..a')), '..a')
  })

  it('tries each workspace directory', () => {
    const other = path.resolve('/private', 'repo')
    assert.equal(relativeToWorkspace([ws, other], path.join(other, 'a')), 'a')
  })

  it('rejects files outside of the workspace', () => {
    assert.equal(relativeToWorkspace([ws], ws), undefined)
    assert.equal(
      relativeToWorkspace([ws], path.resolve('/work', 'a')),
      undefined
    )
    assert.equal(
      relativeToWorkspace([ws], path.resolve('/work', 'repo2', 'a')),
      undefined
    )
  })
})

describe('withImplicitDescendants', () => {
  it('adds a pattern for the files under the matched directories', () => {
    assert.deepEqual(withImplicitDescendants(['dir', 'other/', '!dir/a']), [
      'dir',
      'dir/**',
      'other/',
      'other/**',
      '!dir/a',
      '!dir/a/**'
    ])
  })

  it('leaves alone patterns already matching descendants, and comments', () => {
    assert.deepEqual(withImplicitDescendants(['dir/**', '**', '# foo', '']), [
      'dir/**',
      '**',
      '# foo',
      ''
    ])
  })
})

describe('keyValidationError', () => {
  it('accepts valid keys', () => {
    assert.equal(keyValidationError('coursier-test-abc'), undefined)
    assert.equal(keyValidationError('a'.repeat(512)), undefined)
  })

  it('rejects keys the cache service rejects', () => {
    assert.match(keyValidationError('coursier-a,b') ?? '', /commas/)
    assert.match(keyValidationError('a'.repeat(513)) ?? '', /512 characters/)
  })
})
