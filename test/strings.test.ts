/**
 * Tests for the shared string helpers.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { capitalizeFirst, presentString } from '../src/shared/strings.js'

test('presentString trims non-empty strings and rejects blank or non-string values', () => {
  assert.equal(presentString('  Boston  '), 'Boston')
  assert.equal(presentString(''), undefined)
  assert.equal(presentString('   '), undefined)
  assert.equal(presentString(null), undefined)
  assert.equal(presentString(42), undefined)
})

test('capitalizeFirst uppercases the first character and leaves empty strings unchanged', () => {
  assert.equal(capitalizeFirst('flashing'), 'Flashing')
  assert.equal(capitalizeFirst(''), '')
})
