// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { isAlreadyPublishedRejection } from '@reelout/npm'
import { expect, test } from 'vitest'

test('matches already-published markers in non-error values', () => {
  expect(
    isAlreadyPublishedRejection(
      'npm error 409 cannot publish over the previously published versions'
    )
  ).toBe(true)
})

test('matches already-published markers in error objects', () => {
  expect(
    isAlreadyPublishedRejection(
      new Error(
        'npm error code EPUBLISHCONFLICT\nnpm error 403 cannot publish over the previously published version'
      )
    )
  ).toBe(true)
})

test('returns false for non-error values without already-published markers', () => {
  expect(isAlreadyPublishedRejection('network unreachable')).toBe(false)
})
