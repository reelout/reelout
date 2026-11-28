// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../../test/mock/env'

import { isQuietEnvironment } from '@reelout/core'
import { Writable } from 'node:stream'
import { expect, test } from 'vitest'

function createContext(stdout: NodeJS.WritableStream, env = {}, debug = false) {
  return { env, stdout, debug }
}

function createStream(isTTY?: unknown): NodeJS.WritableStream {
  return Object.assign(new Writable(), { isTTY })
}

test('stays loud when a TTY is attached outside of CI', () => {
  expect(isQuietEnvironment(createContext(createStream(true)))).toBe(false)
})

test('stays quiet when a plain pipe is used outside of CI', () => {
  expect(isQuietEnvironment(createContext(createStream()))).toBe(true)
  expect(isQuietEnvironment(createContext(createStream(false)))).toBe(true)
})

test('stays quiet in CI even when a pseudo-terminal is attached', () => {
  const env = { CI: 'true' }

  expect(isQuietEnvironment(createContext(createStream(), env))).toBe(true)
  expect(isQuietEnvironment(createContext(createStream(true), env))).toBe(true)
})

test('treats a falsy CI value as not running in CI', () => {
  const env = { CI: 'false' }

  expect(isQuietEnvironment(createContext(createStream(), env))).toBe(true)
  expect(isQuietEnvironment(createContext(createStream(true), env))).toBe(false)
})

test('stays quiet when isTTY is truthy but not strictly true', () => {
  expect(isQuietEnvironment(createContext(createStream(1)))).toBe(true)
})

test('stays loud when the debug flag is set', () => {
  expect(isQuietEnvironment(createContext(createStream(), {}, true))).toBe(
    false
  )
  expect(isQuietEnvironment(createContext(createStream(true), {}, true))).toBe(
    false
  )
})

test('stays loud when the debug flag is set inside CI', () => {
  const env = { CI: 'true' }

  expect(isQuietEnvironment(createContext(createStream(), env, true))).toBe(
    false
  )
  expect(isQuietEnvironment(createContext(createStream(true), env, true))).toBe(
    false
  )
})
