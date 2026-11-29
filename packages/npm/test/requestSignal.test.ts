// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import { requestSignal } from '@reelout/npm'
import { expect, test } from 'vitest'
import { context } from '../../../test/mock/context'

test('aborts when the release is aborted', () => {
  const controller = new AbortController()

  context.signal = controller.signal

  const signal = requestSignal(context, 60_000)

  expect(signal.aborted).toBe(false)

  controller.abort()

  expect(signal.aborted).toBe(true)
})

test('aborts when the request timeout elapses', async () => {
  const signal = requestSignal(context, 10)

  await new Promise<void>((resolve) => {
    signal.addEventListener('abort', () => {
      resolve()
    })
  })

  expect(signal.aborted).toBe(true)
})

test('aborts on the release signal without a request timeout', () => {
  const controller = new AbortController()

  context.signal = controller.signal

  const signal = requestSignal(context, 60_000)

  controller.abort()

  expect(signal.aborted).toBe(true)
})
