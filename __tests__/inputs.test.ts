import assert from 'node:assert/strict'
import {describe, it} from 'node:test'
import {rootPrefix} from '../src/inputs.ts'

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
