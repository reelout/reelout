// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import {
  CARGO_REGISTRY_API,
  USER_AGENT,
  verifyCratesIoToken,
} from '@reelout/cargo'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { context, logger } from '../../../test/mock/context'

const fetchMock = vi.hoisted(() => vi.fn())

const meEndpoint = `${CARGO_REGISTRY_API}/me`

const mockResponse = (status: number, body: unknown) =>
  fetchMock.mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  })

const messages = (): string[] =>
  logger.mock.calls.flatMap(([message]) =>
    typeof message === 'string' ? [message] : []
  )

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', (...args: unknown[]) => fetchMock(...args))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('sends the raw token to the registry me endpoint', async () => {
  mockResponse(403, {
    errors: [
      {
        detail: 'this action can only be performed on the crates.io website',
      },
    ],
  })

  await expect(
    verifyCratesIoToken(
      context,
      'mock-registry-token',
      'CARGO_REGISTRY_TOKEN environment variable'
    )
  ).resolves.toBeUndefined()

  expect(fetchMock.mock.calls).toEqual([
    [
      meEndpoint,
      {
        headers: {
          Authorization: 'mock-registry-token',
          'User-Agent': USER_AGENT,
        },
        signal: expect.any(AbortSignal),
      },
    ],
  ])
})

test('reports the verified token when the registry demands the website session', async () => {
  mockResponse(403, {
    errors: [
      {
        detail: 'this action can only be performed on the crates.io website',
      },
    ],
  })

  await verifyCratesIoToken(
    context,
    'mock-registry-token',
    'CARGO_REGISTRY_TOKEN environment variable'
  )

  expect(
    messages().some((message) =>
      message.includes(
        'The crates.io registry token was verified against the registry.'
      )
    )
  ).toBe(true)
})

test('reports the verified token when the registry answers a user', async () => {
  mockResponse(200, { user: { id: 1, login: 'mock-user' } })

  await expect(
    verifyCratesIoToken(
      context,
      'mock-registry-token',
      'CARGO_REGISTRY_TOKEN environment variable'
    )
  ).resolves.toBeUndefined()

  expect(
    messages().some((message) =>
      message.includes(
        'The crates.io registry token was verified against the registry.'
      )
    )
  ).toBe(true)
})

test('fails the release naming the source when the registry reports an unknown token', async () => {
  mockResponse(403, { errors: [{ detail: 'authentication failed' }] })

  await expect(
    verifyCratesIoToken(
      context,
      'mock-registry-token',
      '[registry] token of the credentials file "/home/.cargo/credentials.toml"'
    )
  ).rejects.toThrow(
    'The crates.io registry token resolved from the [registry] token of the credentials file "/home/.cargo/credentials.toml" is invalid or was revoked: crates.io rejected it with "authentication failed". Create a new API token at https://crates.io/settings/tokens, update the [registry] token of the credentials file "/home/.cargo/credentials.toml", then retry the release.'
  )
})

test('fails the release naming the source when the token does not match the registry format', async () => {
  mockResponse(401, {
    errors: [
      {
        detail:
          'The given API token does not match the format used by crates.io. Please ensure you are using the correct token.',
      },
    ],
  })

  await expect(
    verifyCratesIoToken(
      context,
      'mock-registry-token',
      'CARGO_REGISTRY_TOKEN environment variable'
    )
  ).rejects.toThrow(
    'The crates.io registry token resolved from the CARGO_REGISTRY_TOKEN environment variable does not match the format used by crates.io: "The given API token does not match the format used by crates.io. Please ensure you are using the correct token". Create an API token at https://crates.io/settings/tokens, update the CARGO_REGISTRY_TOKEN environment variable, then retry the release.'
  )
})

test('fails the release when the format rejection reports no detail', async () => {
  mockResponse(401, {})

  await expect(
    verifyCratesIoToken(
      context,
      'mock-registry-token',
      'CARGO_REGISTRY_TOKEN environment variable'
    )
  ).rejects.toThrow(
    'The crates.io registry token resolved from the CARGO_REGISTRY_TOKEN environment variable does not match the format used by crates.io. Create an API token at https://crates.io/settings/tokens, update the CARGO_REGISTRY_TOKEN environment variable, then retry the release.'
  )
})

test('warns and continues when the registry reports a missing authorization', async () => {
  mockResponse(403, {
    errors: [{ detail: 'this action requires authentication' }],
  })

  await expect(
    verifyCratesIoToken(
      context,
      'mock-registry-token',
      'CARGO_REGISTRY_TOKEN environment variable'
    )
  ).resolves.toBeUndefined()

  expect(
    messages().some(
      (message) =>
        message.includes(
          'The crates.io registry token resolved from the CARGO_REGISTRY_TOKEN environment variable could not be verified'
        ) &&
        message.includes('crates.io answered HTTP 403') &&
        message.includes('The release continues with the resolved token.')
    )
  ).toBe(true)
})

test('warns and continues when the registry answers an unclassifiable rejection', async () => {
  mockResponse(500, { errors: [{ detail: 'internal error' }] })

  await expect(
    verifyCratesIoToken(
      context,
      'mock-registry-token',
      'CARGO_REGISTRY_TOKEN environment variable'
    )
  ).resolves.toBeUndefined()

  expect(
    messages().some((message) =>
      message.includes('crates.io answered HTTP 500')
    )
  ).toBe(true)
})

test('warns and continues when the registry answers an unparseable body', async () => {
  fetchMock.mockResolvedValueOnce({
    ok: false,
    status: 502,
    json: async () => {
      throw new Error('not JSON')
    },
  })

  await expect(
    verifyCratesIoToken(
      context,
      'mock-registry-token',
      'CARGO_REGISTRY_TOKEN environment variable'
    )
  ).resolves.toBeUndefined()

  expect(
    messages().some(
      (message) =>
        message.includes('could not be verified') &&
        message.includes('crates.io answered HTTP 502.') &&
        message.includes('The release continues with the resolved token.')
    )
  ).toBe(true)
})

test('warns and continues when the rejection reports no usable detail', async () => {
  mockResponse(403, { errors: [] })

  await expect(
    verifyCratesIoToken(
      context,
      'mock-registry-token',
      'CARGO_REGISTRY_TOKEN environment variable'
    )
  ).resolves.toBeUndefined()

  expect(
    messages().some(
      (message) =>
        message.includes('could not be verified') &&
        message.includes('crates.io answered HTTP 403.') &&
        message.includes('The release continues with the resolved token.')
    )
  ).toBe(true)

  expect(
    messages().some((message) =>
      message.includes('was verified against the registry')
    )
  ).toBe(false)
})

test('fails the release when the registry cannot be reached', async () => {
  const failure = new Error('fetch failed')

  fetchMock.mockRejectedValue(failure)

  const error: unknown = await verifyCratesIoToken(
    context,
    'mock-registry-token',
    'CARGO_REGISTRY_TOKEN environment variable'
  ).catch((reason) => reason)

  expect(error).toMatchInlineSnapshot(
    `[Error: crates.io could not be reached to verify the registry token resolved from the CARGO_REGISTRY_TOKEN environment variable.]`
  )

  expect((error as Error).cause).toBe(failure)
})

test('rethrows the original error when the release was aborted', async () => {
  const failure = new Error('fetch failed')

  fetchMock.mockRejectedValue(failure)

  const aborted = new AbortController()

  aborted.abort()

  const error: unknown = await verifyCratesIoToken(
    { logger: context.logger, signal: aborted.signal },
    'mock-registry-token',
    'CARGO_REGISTRY_TOKEN environment variable'
  ).catch((reason) => reason)

  expect(error).toBe(failure)
})
