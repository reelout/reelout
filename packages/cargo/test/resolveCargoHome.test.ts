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

test('prefers an absolute CARGO_HOME', () => {
  expect(resolveCargoHome({ CARGO_HOME: '/custom-cargo' }, '/repo')).toBe(
    '/custom-cargo'
  )
})

test('joins a relative CARGO_HOME to the working directory', () => {
  expect(resolveCargoHome({ CARGO_HOME: 'cargo-home' }, '/repo')).toBe(
    path.join('/repo', 'cargo-home')
  )
})

test('uses a padded CARGO_HOME verbatim', () => {
  expect(resolveCargoHome({ CARGO_HOME: '  /custom-cargo  ' }, '/repo')).toBe(
    '/repo/  /custom-cargo  '
  )
})

test('treats an empty CARGO_HOME as unset', () => {
  expect(
    resolveCargoHome({ CARGO_HOME: '', HOME: '/home/user' }, '/repo')
  ).toBe(path.join('/home/user', '.cargo'))
})

test('resolves a whitespace-only CARGO_HOME against the working directory', () => {
  expect(
    resolveCargoHome({ CARGO_HOME: '   ', HOME: '/home/user' }, '/repo')
  ).toBe(path.join('/repo', '   '))
})

test('falls back to HOME without CARGO_HOME', () => {
  expect(resolveCargoHome({ HOME: '/home/user' }, '/repo')).toBe(
    path.join('/home/user', '.cargo')
  )
})

test('falls back to the system home directory', () => {
  osHome.dir = '/system-home'

  expect(resolveCargoHome({}, '/repo')).toBe(
    path.join('/system-home', '.cargo')
  )
})
