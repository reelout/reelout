// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { isCredentialRejection } from '@reelout/cargo'
import { expect, test } from 'vitest'

test('matches the 401 rejection without a status reason', () => {
  expect(
    isCredentialRejection(
      new Error(
        'the remote server responded with an error (status 401): unauthorized'
      )
    )
  ).toBe(true)
})

test('matches the 401 rejection every cargo version spells with its status reason', () => {
  expect(
    isCredentialRejection(
      new Error(
        'the remote server responded with an error (status 401 Unauthorized): unauthorized'
      )
    )
  ).toBe(true)
})

test('matches the 403 rejection of the crates.io registry', () => {
  expect(
    isCredentialRejection(
      new Error(
        'failed to publish `a v1.2.3` to registry at `crates.io`\n\nCaused by:\n  the remote server responded with an error (status 403): forbidden'
      )
    )
  ).toBe(true)
})

test('matches the 401 of a non-JSON registry response', () => {
  expect(
    isCredentialRejection(
      new Error(
        'failed to get a 200 OK response, got 401\nheaders:\n\tcontent-type: text/plain\nbody:\nunauthorized'
      )
    )
  ).toBe(true)
})

test('matches the 403 of a non-JSON registry response', () => {
  expect(
    isCredentialRejection(
      new Error(
        'failed to get a 200 OK response, got 403\nheaders:\n\tcontent-type: text/plain\nbody:\nforbidden'
      )
    )
  ).toBe(true)
})

test('matches the 401 of the unsuccessful response report', () => {
  expect(
    isCredentialRejection(
      new Error(
        'failed to get successful HTTP response from `https://crates.io/api/v1/crates/new`, got 401\nbody:\nunauthorized'
      )
    )
  ).toBe(true)
})

test('matches the 403 of the unsuccessful response report with the remote address', () => {
  expect(
    isCredentialRejection(
      new Error(
        'failed to get successful HTTP response from `https://crates.io/api/v1/crates/new` (52.84.150.57), got 403\nbody:\nforbidden'
      )
    )
  ).toBe(true)
})

test('rejects other registry statuses', () => {
  expect(
    isCredentialRejection(
      new Error(
        'the remote server responded with an error (status 400): bad request'
      )
    )
  ).toBe(false)

  expect(
    isCredentialRejection(
      new Error(
        'the remote server responded with an error (status 404): not found'
      )
    )
  ).toBe(false)

  expect(
    isCredentialRejection(
      new Error(
        'the remote server responded with an error (status 500): internal server error'
      )
    )
  ).toBe(false)

  expect(
    isCredentialRejection(
      new Error(
        'failed to get a 200 OK response, got 404\nheaders:\n\tcontent-type: text/plain'
      )
    )
  ).toBe(false)

  expect(
    isCredentialRejection(
      new Error(
        'failed to get successful HTTP response from `https://crates.io/api/v1/crates/new`, got 404\nbody:\nnot found'
      )
    )
  ).toBe(false)
})

test('rejects statuses embedded in longer numbers', () => {
  expect(isCredentialRejection(new Error('(status 4013 more)'))).toBe(false)

  expect(isCredentialRejection(new Error('got 4013 tokens'))).toBe(false)

  expect(
    isCredentialRejection(
      new Error(
        'failed to get successful HTTP response from `https://crates.io`, got 4013\n'
      )
    )
  ).toBe(false)
})

test('rejects already-published rejections', () => {
  expect(
    isCredentialRejection(
      new Error('crate version `1.2.3` is already uploaded')
    )
  ).toBe(false)
})

test('rejects unrelated failures and non-error values', () => {
  expect(isCredentialRejection(new Error('network unreachable'))).toBe(false)

  expect(isCredentialRejection(undefined)).toBe(false)

  expect(isCredentialRejection(null)).toBe(false)

  expect(isCredentialRejection(123)).toBe(false)
})

test('classifies non-error values by their string form', () => {
  expect(isCredentialRejection('(status 401 Unauthorized): unauthorized')).toBe(
    true
  )
})
