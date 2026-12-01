// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { isJsonObject } from '@reelout/core'
import { expect, test } from 'vitest'

test('accepts plain objects', () => {
  expect(isJsonObject({})).toBe(true)
  expect(isJsonObject({ key: 'value' })).toBe(true)
})

test('rejects values that are not plain objects', () => {
  expect(isJsonObject(undefined)).toBe(false)
  expect(isJsonObject(null)).toBe(false)
  expect(isJsonObject([])).toBe(false)
  expect(isJsonObject('object')).toBe(false)
  expect(isJsonObject(42)).toBe(false)
  expect(isJsonObject(false)).toBe(false)
})

test('narrows unknown values to JSON object records', () => {
  const value: unknown = { key: 'value' }

  if (isJsonObject(value)) {
    expect(value.key).toBe('value')
  } else {
    expect.unreachable()
  }
})
