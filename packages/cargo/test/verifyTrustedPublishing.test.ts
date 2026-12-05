// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import {
  CARGO_REGISTRY_API,
  USER_AGENT,
  createTrustedPublishingSession,
  hasPreIssuedIdentityToken,
  hasTrustedPublishingAuth,
  verifyTrustedPublishing,
} from '@reelout/cargo'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { context, logger } from '../../../test/mock/context'

const fetchMock = vi.hoisted(() => vi.fn())

const exchangeEndpoint = `${CARGO_REGISTRY_API}/trusted_publishing/tokens`

const mockExchange = (
  status = 200,
  body: unknown = { token: 'mock-publish-token' }
) =>
  fetchMock.mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  })

const mockIdentityToken = (token: string) =>
  fetchMock.mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({ value: token }),
  })

const infoMessages = (): string[] =>
  logger.mock.calls.flatMap(([message]) =>
    typeof message === 'string' ? [message] : []
  )

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', (...args: unknown[]) => fetchMock(...args))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

test('exchanges the pre-issued identity token for a publish token', async () => {
  context.env = { CARGO_ID_TOKEN: 'mock-id-token' }

  mockExchange()

  await expect(verifyTrustedPublishing(context)).resolves.toBe(
    'mock-publish-token'
  )

  expect(fetchMock.mock.calls).toEqual([
    [
      exchangeEndpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': USER_AGENT,
        },
        body: JSON.stringify({ jwt: 'mock-id-token' }),
        signal: expect.any(AbortSignal),
      },
    ],
  ])

  expect(infoMessages()).toEqual([
    'Trusted publishing verified for this repository.',
  ])
})

test('trims the pre-issued identity token before the exchange', async () => {
  context.env = { CARGO_ID_TOKEN: '  mock-id-token \n' }

  mockExchange()

  await expect(verifyTrustedPublishing(context)).resolves.toBe(
    'mock-publish-token'
  )

  expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
    body: JSON.stringify({ jwt: 'mock-id-token' }),
  })
})

test('trims the identity token returned by GitHub Actions', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
  }

  mockIdentityToken('  mock-id-token \n')

  mockExchange()

  await expect(verifyTrustedPublishing(context)).resolves.toBe(
    'mock-publish-token'
  )

  expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
    body: JSON.stringify({ jwt: 'mock-id-token' }),
  })
})

test('trims the publish token returned by the exchange', async () => {
  context.env = { CARGO_ID_TOKEN: 'mock-id-token' }

  mockExchange(200, { token: '  mock-publish-token \n' })

  await expect(verifyTrustedPublishing(context)).resolves.toBe(
    'mock-publish-token'
  )
})

test('rejects an identity token that is whitespace only', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
  }

  mockIdentityToken('   ')

  const error: unknown = await verifyTrustedPublishing(context).catch(
    (err) => err
  )

  expect(error).toMatchInlineSnapshot(
    `[Error: OIDC identity token could not be retrieved from GitHub Actions: the response carries no identity token.]`
  )
})

test('rejects a publish token that is whitespace only', async () => {
  context.env = { CARGO_ID_TOKEN: 'mock-id-token' }

  mockExchange(200, { token: '   ' })

  const error: unknown = await verifyTrustedPublishing(context).catch(
    (err) => err
  )

  expect(error).toMatchInlineSnapshot(
    `[Error: Trusted publishing could not be verified: the response carries no publish token.]`
  )
})

test('requests the identity token from GitHub Actions with the crates.io audience', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
  }

  mockIdentityToken('mock-id-token')

  mockExchange()

  await expect(verifyTrustedPublishing(context)).resolves.toBe(
    'mock-publish-token'
  )

  expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
    'https://github-actions-token/?audience=crates.io'
  )

  expect(fetchMock.mock.calls[0]?.[1]).toEqual({
    headers: { authorization: 'Bearer mock-request-token' },
    signal: expect.any(AbortSignal),
  })

  expect(fetchMock.mock.calls[1]).toEqual([
    exchangeEndpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT,
      },
      body: JSON.stringify({ jwt: 'mock-id-token' }),
      signal: expect.any(AbortSignal),
    },
  ])
})

test('fails the release when no identity token source is configured', async () => {
  context.env = {}

  const error: unknown = await verifyTrustedPublishing(context).catch(
    (err) => err
  )

  expect(error).toMatchInlineSnapshot(
    `[Error: OIDC identity token is not available.]`
  )

  expect(fetchMock).not.toHaveBeenCalled()
})

test('fails the release when the identity token request fails', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
  }

  const failure = new Error('network down')

  fetchMock.mockRejectedValueOnce(failure)

  const error: unknown = await verifyTrustedPublishing(context).catch(
    (err) => err
  )

  expect(error).toMatchInlineSnapshot(
    `[Error: OIDC identity token could not be retrieved from GitHub Actions: network down]`
  )

  expect((error as Error).cause).toBe(failure)
})

test('fails the release when GitHub Actions rejects the identity token request', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
  }

  fetchMock.mockResolvedValueOnce({
    ok: false,
    status: 500,
    json: async () => ({}),
  })

  const error: unknown = await verifyTrustedPublishing(context).catch(
    (err) => err
  )

  expect(error).toMatchInlineSnapshot(
    `[Error: OIDC identity token could not be retrieved from GitHub Actions: HTTP 500.]`
  )
})

test('fails the release when the identity token response carries no token', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
  }

  fetchMock.mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({}),
  })

  const error: unknown = await verifyTrustedPublishing(context).catch(
    (err) => err
  )

  expect(error).toMatchInlineSnapshot(
    `[Error: OIDC identity token could not be retrieved from GitHub Actions: the response carries no identity token.]`
  )
})

test('fails the release when the identity token response is unparseable', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
  }

  fetchMock.mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => {
      throw new Error('unparseable body')
    },
  })

  const error: unknown = await verifyTrustedPublishing(context).catch(
    (err) => err
  )

  expect(error).toMatchInlineSnapshot(
    `[Error: OIDC identity token could not be retrieved from GitHub Actions: the response carries no identity token.]`
  )
})

test('fails the release when the token exchange is rejected', async () => {
  context.env = { CARGO_ID_TOKEN: 'mock-id-token' }

  mockExchange(404, {
    errors: [{ detail: 'crate is not configured for trusted publishing' }],
  })

  const error: unknown = await verifyTrustedPublishing(context).catch(
    (err) => err
  )

  expect(error).toMatchInlineSnapshot(
    `[Error: Trusted publishing could not be verified: HTTP 404: crate is not configured for trusted publishing.]`
  )

  expect((error as Error).cause).toBeUndefined()
})

test('fails the release when the exchange rejection detail carries trailing periods', async () => {
  context.env = { CARGO_ID_TOKEN: 'mock-id-token' }

  mockExchange(403, {
    errors: [{ detail: 'crate is not configured for trusted publishing...' }],
  })

  const error: unknown = await verifyTrustedPublishing(context).catch(
    (err) => err
  )

  expect(error).toMatchInlineSnapshot(
    `[Error: Trusted publishing could not be verified: HTTP 403: crate is not configured for trusted publishing.]`
  )

  expect((error as Error).cause).toBeUndefined()
})

test('fails the release when the exchange rejection detail ends with other terminal punctuation', async () => {
  context.env = { CARGO_ID_TOKEN: 'mock-id-token' }

  mockExchange(403, {
    errors: [{ detail: 'crate is not configured for trusted publishing!' }],
  })

  const error: unknown = await verifyTrustedPublishing(context).catch(
    (err) => err
  )

  expect(error).toMatchInlineSnapshot(
    `[Error: Trusted publishing could not be verified: HTTP 403: crate is not configured for trusted publishing.]`
  )

  expect((error as Error).cause).toBeUndefined()
})

test('fails the release when the exchange rejection carries no detail', async () => {
  context.env = { CARGO_ID_TOKEN: 'mock-id-token' }

  mockExchange(403, { errors: [{}] })

  const error: unknown = await verifyTrustedPublishing(context).catch(
    (err) => err
  )

  expect(error).toMatchInlineSnapshot(
    `[Error: Trusted publishing could not be verified: HTTP 403.]`
  )
})

test('fails the release when the exchange rejection is unparseable', async () => {
  context.env = { CARGO_ID_TOKEN: 'mock-id-token' }

  fetchMock.mockResolvedValueOnce({
    ok: false,
    status: 502,
    json: async () => {
      throw new Error('unparseable body')
    },
  })

  const error: unknown = await verifyTrustedPublishing(context).catch(
    (err) => err
  )

  expect(error).toMatchInlineSnapshot(
    `[Error: Trusted publishing could not be verified: HTTP 502.]`
  )
})

test('fails the release when the exchange response carries no publish token', async () => {
  context.env = { CARGO_ID_TOKEN: 'mock-id-token' }

  fetchMock.mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => {
      throw new Error('unparseable body')
    },
  })

  const error: unknown = await verifyTrustedPublishing(context).catch(
    (err) => err
  )

  expect(error).toMatchInlineSnapshot(
    `[Error: Trusted publishing could not be verified: the response carries no publish token.]`
  )

  expect((error as Error).cause).toBeUndefined()
})

test('fails the release when the exchange request fails', async () => {
  context.env = { CARGO_ID_TOKEN: 'mock-id-token' }

  const failure = new Error('network down')

  fetchMock.mockRejectedValueOnce(failure)

  const error: unknown = await verifyTrustedPublishing(context).catch(
    (err) => err
  )

  expect(error).toMatchInlineSnapshot(
    `[Error: Trusted publishing could not be verified: network down]`
  )

  expect((error as Error).cause).toBe(failure)
})

test('forwards the release abort signal to the identity token request and the exchange', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
  }

  const controller = new AbortController()

  context.signal = controller.signal

  mockIdentityToken('mock-id-token')

  mockExchange()

  const pending = verifyTrustedPublishing(context)

  await vi.waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  const identitySignal = (fetchMock.mock.calls[0]?.[1] as RequestInit)
    .signal as AbortSignal

  const exchangeSignal = (fetchMock.mock.calls[1]?.[1] as RequestInit)
    .signal as AbortSignal

  expect(identitySignal.aborted).toBe(false)

  expect(exchangeSignal.aborted).toBe(false)

  controller.abort()

  expect(identitySignal.aborted).toBe(true)

  expect(exchangeSignal.aborted).toBe(true)

  await expect(pending).resolves.toBe('mock-publish-token')
})

test('detects trusted-publishing environment tokens', () => {
  expect(hasTrustedPublishingAuth({})).toBe(false)

  expect(hasTrustedPublishingAuth({ CARGO_ID_TOKEN: 'mock-id-token' })).toBe(
    true
  )

  expect(
    hasTrustedPublishingAuth({
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
    })
  ).toBe(true)

  expect(
    hasTrustedPublishingAuth({
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
    })
  ).toBe(false)
})

test('falls back to the CRATES_IO_ID_TOKEN environment variable', async () => {
  context.env = { CRATES_IO_ID_TOKEN: 'mock-crate-token' }

  mockExchange()

  await expect(verifyTrustedPublishing(context)).resolves.toBe(
    'mock-publish-token'
  )

  expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
    body: JSON.stringify({ jwt: 'mock-crate-token' }),
  })
})

test('prefers CARGO_ID_TOKEN over CRATES_IO_ID_TOKEN', async () => {
  context.env = {
    CARGO_ID_TOKEN: 'mock-id-token',
    CRATES_IO_ID_TOKEN: 'mock-crate-token',
  }

  mockExchange()

  await expect(verifyTrustedPublishing(context)).resolves.toBe(
    'mock-publish-token'
  )

  expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
    body: JSON.stringify({ jwt: 'mock-id-token' }),
  })
})

test('rejects an identity token request address that is not HTTPS', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'http://github-actions-token/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
  }

  const error: unknown = await verifyTrustedPublishing(context).catch(
    (err) => err
  )

  expect(error).toMatchInlineSnapshot(
    `[Error: The "ACTIONS_ID_TOKEN_REQUEST_URL" address must use HTTPS: the request token would otherwise be sent unencrypted.]`
  )

  expect(fetchMock).not.toHaveBeenCalled()
})

test('detects pre-issued identity tokens', () => {
  expect(hasPreIssuedIdentityToken({})).toBe(false)

  expect(hasPreIssuedIdentityToken({ CARGO_ID_TOKEN: 'mock-id-token' })).toBe(
    true
  )

  expect(
    hasPreIssuedIdentityToken({ CRATES_IO_ID_TOKEN: 'mock-crate-token' })
  ).toBe(true)

  expect(hasPreIssuedIdentityToken({ CARGO_ID_TOKEN: '   ' })).toBe(false)

  expect(
    hasPreIssuedIdentityToken({
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
    })
  ).toBe(false)
})

test('reuses a young publish token across session calls', async () => {
  context.env = { CARGO_ID_TOKEN: 'mock-id-token' }

  mockExchange()

  const session = createTrustedPublishingSession(context)

  await expect(session.token()).resolves.toBe('mock-publish-token')

  await expect(session.token()).resolves.toBe('mock-publish-token')

  expect(fetchMock).toHaveBeenCalledTimes(1)

  expect(infoMessages()).toEqual([
    'Trusted publishing verified for this repository.',
  ])
})

test('shares one in-flight exchange across concurrent session calls', async () => {
  context.env = { CARGO_ID_TOKEN: 'mock-id-token' }

  mockExchange()

  const session = createTrustedPublishingSession(context)

  await expect(
    Promise.all([session.token(), session.token(), session.token()])
  ).resolves.toEqual([
    'mock-publish-token',
    'mock-publish-token',
    'mock-publish-token',
  ])

  expect(fetchMock).toHaveBeenCalledTimes(1)

  expect(infoMessages()).toEqual([
    'Trusted publishing verified for this repository.',
  ])
})

test('shares one failed in-flight exchange across concurrent session calls', async () => {
  context.env = { CARGO_ID_TOKEN: 'mock-id-token' }

  mockExchange(404, {
    errors: [{ detail: 'crate is not configured for trusted publishing' }],
  })

  const session = createTrustedPublishingSession(context)

  const failures = await Promise.allSettled([
    session.token(),
    session.token(),
    session.token(),
  ])

  for (const failure of failures) {
    expect(failure).toMatchObject({
      status: 'rejected',
      reason: expect.objectContaining({
        message:
          'Trusted publishing could not be verified: HTTP 404: crate is not configured for trusted publishing.',
      }),
    })
  }

  expect(fetchMock).toHaveBeenCalledTimes(1)

  mockExchange()

  await expect(session.token()).resolves.toBe('mock-publish-token')

  expect(fetchMock).toHaveBeenCalledTimes(2)

  expect(infoMessages()).toEqual([
    'Trusted publishing verified for this repository.',
  ])
})

test('renews the publish token after it ages out', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
  }

  mockIdentityToken('mock-id-token')

  mockExchange()

  const session = createTrustedPublishingSession(context)

  await expect(session.token()).resolves.toBe('mock-publish-token')

  const now = vi.spyOn(Date, 'now')

  try {
    now.mockReturnValue(Date.now() + 26 * 60 * 1000)

    mockIdentityToken('mock-id-token')

    mockExchange(200, { token: 'mock-renewed-token' })

    await expect(session.token()).resolves.toBe('mock-renewed-token')

    expect(fetchMock).toHaveBeenCalledTimes(4)

    expect(infoMessages()).toEqual([
      'Trusted publishing verified for this repository.',
      'A fresh trusted-publishing publish token was exchanged after the previous one aged out.',
    ])
  } finally {
    now.mockRestore()
  }
})

test('fails the aged-out renewal without the GitHub Actions token pair', async () => {
  context.env = { CARGO_ID_TOKEN: 'mock-id-token' }

  mockExchange()

  const session = createTrustedPublishingSession(context)

  await expect(session.token()).resolves.toBe('mock-publish-token')

  const now = vi.spyOn(Date, 'now')

  try {
    now.mockReturnValue(Date.now() + 26 * 60 * 1000)

    const error: unknown = await session.token().catch((err) => err)

    expect(error).toMatchInlineSnapshot(
      `[Error: The trusted-publishing publish token has expired and the pre-issued identity token cannot be exchanged again, because crates.io accepts each identity token only once. Restart the release with a fresh identity token, or publish with CARGO_REGISTRY_TOKEN.]`
    )

    expect(fetchMock).toHaveBeenCalledTimes(1)
  } finally {
    now.mockRestore()
  }
})

test('fails the aged-out renewal when the exchange is rejected', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
  }

  mockIdentityToken('mock-id-token')

  mockExchange()

  const session = createTrustedPublishingSession(context)

  await expect(session.token()).resolves.toBe('mock-publish-token')

  const now = vi.spyOn(Date, 'now')

  try {
    now.mockReturnValue(Date.now() + 26 * 60 * 1000)

    mockIdentityToken('mock-id-token')

    mockExchange(404, {
      errors: [{ detail: 'crate is not configured for trusted publishing' }],
    })

    const error: unknown = await session.token().catch((err) => err)

    expect(error).toMatchInlineSnapshot(
      `[Error: Trusted publishing could not be verified: HTTP 404: crate is not configured for trusted publishing.]`
    )

    expect((error as Error).cause).toBeUndefined()
  } finally {
    now.mockRestore()
  }
})

test('fails the aged-out renewal when the identity token request fails', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
  }

  mockIdentityToken('mock-id-token')

  mockExchange()

  const session = createTrustedPublishingSession(context)

  await expect(session.token()).resolves.toBe('mock-publish-token')

  const now = vi.spyOn(Date, 'now')

  try {
    now.mockReturnValue(Date.now() + 26 * 60 * 1000)

    const failure = new Error('network down')

    fetchMock.mockRejectedValueOnce(failure)

    const error: unknown = await session.token().catch((err) => err)

    expect(error).toMatchInlineSnapshot(
      `[Error: OIDC identity token could not be retrieved from GitHub Actions: network down]`
    )

    expect((error as Error).cause).toBe(failure)
  } finally {
    now.mockRestore()
  }
})

test('renews the publish token at the 25-minute boundary', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
  }

  mockIdentityToken('mock-id-token')

  mockExchange()

  const session = createTrustedPublishingSession(context)

  await expect(session.token()).resolves.toBe('mock-publish-token')

  const now = vi.spyOn(Date, 'now')

  try {
    now.mockReturnValue(Date.now() + 25 * 60 * 1000)

    mockIdentityToken('mock-id-token')

    mockExchange(200, { token: 'mock-renewed-token' })

    await expect(session.token()).resolves.toBe('mock-renewed-token')

    expect(fetchMock).toHaveBeenCalledTimes(4)

    expect(infoMessages()).toEqual([
      'Trusted publishing verified for this repository.',
      'A fresh trusted-publishing publish token was exchanged after the previous one aged out.',
    ])
  } finally {
    now.mockRestore()
  }
})

test('renews the publish token on demand', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
  }

  mockIdentityToken('mock-id-token')

  mockExchange()

  const session = createTrustedPublishingSession(context)

  await expect(session.token()).resolves.toBe('mock-publish-token')

  mockIdentityToken('mock-id-token')

  mockExchange(200, { token: 'mock-renewed-token' })

  await expect(session.renew()).resolves.toBe('mock-renewed-token')

  expect(fetchMock).toHaveBeenCalledTimes(4)

  await expect(session.token()).resolves.toBe('mock-renewed-token')

  expect(fetchMock).toHaveBeenCalledTimes(4)

  expect(infoMessages()).toEqual([
    'Trusted publishing verified for this repository.',
  ])
})

test('shares one in-flight forced renewal across concurrent renew calls', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
  }

  mockIdentityToken('mock-id-token')

  mockExchange()

  const session = createTrustedPublishingSession(context)

  await expect(session.token()).resolves.toBe('mock-publish-token')

  mockIdentityToken('mock-id-token')

  mockExchange(200, { token: 'mock-renewed-token' })

  await expect(
    Promise.all([session.renew(), session.renew(), session.renew()])
  ).resolves.toEqual([
    'mock-renewed-token',
    'mock-renewed-token',
    'mock-renewed-token',
  ])

  expect(fetchMock).toHaveBeenCalledTimes(4)
})

test('fails the forced renewal without the GitHub Actions token pair', async () => {
  context.env = { CARGO_ID_TOKEN: 'mock-id-token' }

  mockExchange()

  const session = createTrustedPublishingSession(context)

  await expect(session.token()).resolves.toBe('mock-publish-token')

  const error: unknown = await session.renew().catch((err) => err)

  expect(error).toMatchInlineSnapshot(
    `[Error: The trusted-publishing publish token has expired and the pre-issued identity token cannot be exchanged again, because crates.io accepts each identity token only once. Restart the release with a fresh identity token, or publish with CARGO_REGISTRY_TOKEN.]`
  )

  expect(fetchMock).toHaveBeenCalledTimes(1)
})

test('fails the forced renewal when the exchange is rejected', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github-actions-token/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
  }

  mockIdentityToken('mock-id-token')

  mockExchange()

  const session = createTrustedPublishingSession(context)

  await expect(session.token()).resolves.toBe('mock-publish-token')

  mockIdentityToken('mock-id-token')

  mockExchange(404, {
    errors: [{ detail: 'crate is not configured for trusted publishing' }],
  })

  const error: unknown = await session.renew().catch((err) => err)

  expect(error).toMatchInlineSnapshot(
    `[Error: Trusted publishing could not be verified: HTTP 404: crate is not configured for trusted publishing.]`
  )
})
