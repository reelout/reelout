// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { requestSignal } from '@reelout/core'
import { expect, test } from 'vitest'

test('aborts when the release is aborted', () => {
  const controller = new AbortController()

  const signal = requestSignal(controller.signal, 60_000)

  expect(signal.aborted).toBe(false)

  controller.abort()

  expect(signal.aborted).toBe(true)
})

test('aborts when the request timeout elapses', async () => {
  const signal = requestSignal(undefined, 10)

  await new Promise<void>((resolve) => {
    signal.addEventListener('abort', () => {
      resolve()
    })
  })

  expect(signal.aborted).toBe(true)
})

test('aborts when the release signal is already aborted', () => {
  const controller = new AbortController()

  controller.abort()

  const signal = requestSignal(controller.signal, 60_000)

  expect(signal.aborted).toBe(true)
})

test('aborts when the timeout elapses even though the release signal is live', async () => {
  const controller = new AbortController()

  const signal = requestSignal(controller.signal, 10)

  await new Promise<void>((resolve) => {
    signal.addEventListener('abort', () => {
      resolve()
    })
  })

  expect(signal.aborted).toBe(true)
})

test('stays active while the release runs and the timeout has not elapsed', () => {
  const signal = requestSignal(undefined, 60_000)

  expect(signal.aborted).toBe(false)
})
