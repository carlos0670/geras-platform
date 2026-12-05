import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkBoundaries } from '../../scripts/check-boundaries.ts'

test('ADR-0001: o esqueleto passa as fronteiras', () => {
  // ADR-0001
  assert.deepEqual(checkBoundaries(), [])
})
