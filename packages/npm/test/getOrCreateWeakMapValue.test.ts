// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { getOrCreateWeakMapValue } from '@reelout/npm/getOrCreateWeakMapValue'
import { expect, test, vi } from 'vitest'

test('returns the value an existing key holds without invoking the factory', () => {
  const map = new WeakMap<object, string>()
  const key: object = {}

  map.set(key, 'stored')

  const factory = vi.fn(() => 'created')

  expect(getOrCreateWeakMapValue(map, key, factory)).toBe('stored')

  expect(factory).not.toHaveBeenCalled()
})

test('creates and stores the value a missing key has none for', () => {
  const map = new WeakMap<object, string>()
  const key: object = {}

  expect(getOrCreateWeakMapValue(map, key, () => 'created')).toBe('created')

  expect(map.get(key)).toBe('created')
})

test('invokes the factory once per key', () => {
  const map = new WeakMap<object, string>()
  const key: object = {}

  const factory = vi.fn(() => 'created')

  expect(getOrCreateWeakMapValue(map, key, factory)).toBe('created')

  expect(getOrCreateWeakMapValue(map, key, factory)).toBe('created')

  expect(factory).toHaveBeenCalledTimes(1)
})

test('reuses the created value of each key', () => {
  const map = new WeakMap<object, string>()
  const first: object = {}
  const second: object = {}

  expect(getOrCreateWeakMapValue(map, first, () => 'first-value')).toBe(
    'first-value'
  )

  expect(getOrCreateWeakMapValue(map, second, () => 'second-value')).toBe(
    'second-value'
  )

  expect(getOrCreateWeakMapValue(map, first, () => 'other-value')).toBe(
    'first-value'
  )

  expect(getOrCreateWeakMapValue(map, second, () => 'other-value')).toBe(
    'second-value'
  )
})
