// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { resolveCargoHome } from '@reelout/cargo'
import path from 'node:path'
import { beforeEach, expect, test, vi } from 'vitest'

const osHome = vi.hoisted(() => ({ dir: '' }))

vi.mock('node:os', async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  homedir: () => osHome.dir,
}))

beforeEach(() => {
  vi.resetAllMocks()
})

test('prefers a non-blank CARGO_HOME', () => {
  expect(resolveCargoHome({ CARGO_HOME: '/custom-cargo' })).toBe(
    '/custom-cargo'
  )
})

test('trims a padded CARGO_HOME', () => {
  expect(resolveCargoHome({ CARGO_HOME: '  /custom-cargo  ' })).toBe(
    '/custom-cargo'
  )
})

test('treats an empty CARGO_HOME as unset', () => {
  expect(resolveCargoHome({ CARGO_HOME: '', HOME: '/home/user' })).toBe(
    path.join('/home/user', '.cargo')
  )
})

test('treats a whitespace-only CARGO_HOME as unset', () => {
  expect(resolveCargoHome({ CARGO_HOME: '   ', HOME: '/home/user' })).toBe(
    path.join('/home/user', '.cargo')
  )
})

test('falls back to HOME without CARGO_HOME', () => {
  expect(resolveCargoHome({ HOME: '/home/user' })).toBe(
    path.join('/home/user', '.cargo')
  )
})

test('falls back to the system home directory', () => {
  osHome.dir = '/system-home'

  expect(resolveCargoHome({})).toBe(path.join('/system-home', '.cargo'))
})
