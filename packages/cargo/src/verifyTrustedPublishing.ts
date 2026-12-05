// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { formatError, isJsonObject, requestSignal } from '@reelout/core'
import { CARGO_REGISTRY_API, USER_AGENT } from './cratesIoApi'

/** The OIDC audience of the crates.io trusted-publishing identity tokens. */
const TRUSTED_PUBLISHING_AUDIENCE = 'crates.io'

/** Timeout for trusted-publishing network requests, in milliseconds. */
const REQUEST_TIMEOUT_MS = 30_000

/**
 * The age at which the crates.io publish token is renewed, in
 * milliseconds. crates.io expires its trusted-publishing tokens after
 * 30 minutes — the `ACCESS_TOKEN_LIFETIME` constant of the
 * trusted-publishing token exchange in the crates.io source — so the
 * session re-exchanges at 25 minutes.
 */
const PUBLISH_TOKEN_MAX_AGE_MS = 25 * 60 * 1000

/** A renewing session for the crates.io trusted-publishing publish token. */
export interface TrustedPublishingSession {
  /**
   * Resolve the current crates.io publish token, renewing it first when
   * the previous one aged out.
   */
  token(): Promise<string>

  /**
   * Force a fresh exchange of the crates.io publish token, ignoring the
   * age of the current one.
   */
  renew(): Promise<string>
}

/**
 * Create a renewing session for the crates.io trusted-publishing
 * publish token.
 *
 * Exchanges the OIDC identity token for a short-lived crates.io publish
 * token on the first call and re-exchanges a fresh token whenever the
 * current one is older than 25 minutes, because crates.io expires
 * publish tokens after 30 minutes. Renewal mints a fresh identity
 * token from the GitHub Actions endpoint: pre-issued identity tokens
 * (`CARGO_ID_TOKEN` and `CRATES_IO_ID_TOKEN`) are single-use and were
 * consumed by the first exchange, so a renewal without the GitHub
 * Actions token pair fails the release. Concurrent calls share one
 * in-flight exchange, so a pre-issued identity token is never spent
 * twice, and `renew` forces a fresh exchange — mid-release token
 * expirations renew instead of waiting out the token age — while
 * sharing that in-flight exchange, so a forced and an aged renewal
 * never spend two identity tokens.
 *
 * @param context Release context containing environment, logger, and abort
 * signal
 * @returns The trusted-publishing session
 */
export function createTrustedPublishingSession(
  context: ReleaseContext
): TrustedPublishingSession {
  let current: { token: string; exchangedAt: number } | undefined

  let inFlight: Promise<string> | undefined

  const settle = (exchange: Promise<string>): Promise<string> => {
    inFlight = exchange.then(
      (token) => {
        current = { token, exchangedAt: Date.now() }

        inFlight = undefined

        return token
      },
      (error: unknown) => {
        inFlight = undefined

        throw error
      }
    )

    return inFlight
  }

  return {
    async token(): Promise<string> {
      if (
        current !== undefined &&
        Date.now() - current.exchangedAt < PUBLISH_TOKEN_MAX_AGE_MS
      ) {
        return current.token
      }

      if (inFlight === undefined) {
        return settle(
          current === undefined
            ? verifyTrustedPublishing(context)
            : renewTrustedPublishingToken(context).then((token) => {
                context.logger.info(
                  'A fresh trusted-publishing publish token was exchanged after the previous one aged out.'
                )

                return token
              })
        )
      }

      return inFlight
    },

    async renew(): Promise<string> {
      if (inFlight === undefined) {
        return settle(renewTrustedPublishingToken(context))
      }

      return inFlight
    },
  }
}

/**
 * Verify OIDC trusted publishing for the release and resolve its publish
 * token.
 *
 * Exchanges the OIDC identity token — a pre-issued `CARGO_ID_TOKEN`
 * or `CRATES_IO_ID_TOKEN`, or a fresh one from the GitHub Actions
 * endpoint — for a short-lived crates.io publish token at the
 * registry's trusted-publishing endpoint. Unlike the npm registry, the
 * exchanged token is returned to the caller and injected into `cargo
 * publish` as `CARGO_REGISTRY_TOKEN`, because cargo cannot exchange
 * the single-use identity token itself. Identity and publish tokens
 * are trimmed of surrounding whitespace at every boundary they cross,
 * and both network requests abort after the trusted-publishing request
 * timeout. Fails the release when the identity token cannot be
 * retrieved or the registry rejects the exchange.
 *
 * @param context Release context containing environment, logger, and abort
 * signal
 * @returns The short-lived crates.io publish token
 */
export async function verifyTrustedPublishing(
  context: ReleaseContext
): Promise<string> {
  const identityToken = await resolveIdentityToken(context)

  const token = await exchangeTrustedPublishingToken(context, identityToken)

  context.logger.info('Trusted publishing verified for this repository.')

  return token
}

/**
 * Determine whether trusted-publishing environment tokens are configured.
 *
 * Detects a pre-issued `CARGO_ID_TOKEN` or `CRATES_IO_ID_TOKEN`, or a
 * GitHub Actions OIDC token pair without reading configuration files.
 * Whitespace-only values count as absent.
 *
 * @param env Environment variables to inspect
 * @returns True if trusted-publishing environment tokens exist, otherwise
 * false
 */
export function hasTrustedPublishingAuth(
  env: Readonly<NodeJS.ProcessEnv>
): boolean {
  if (hasPreIssuedIdentityToken(env)) {
    return true
  }

  const requestUrl = env.ACTIONS_ID_TOKEN_REQUEST_URL?.trim()

  const requestToken = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN?.trim()

  return Boolean(requestUrl && requestToken)
}

/**
 * Determine whether a pre-issued trusted-publishing identity token is
 * configured.
 *
 * Detects a non-blank `CARGO_ID_TOKEN` or `CRATES_IO_ID_TOKEN`.
 *
 * @param env Environment variables to inspect
 * @returns True if a pre-issued identity token exists, otherwise false
 */
export function hasPreIssuedIdentityToken(
  env: Readonly<NodeJS.ProcessEnv>
): boolean {
  return Boolean(readPreIssuedIdentityToken(env))
}

/**
 * Resolve the OIDC identity token for the trusted-publishing audience.
 *
 * Returns a pre-issued `CARGO_ID_TOKEN` or `CRATES_IO_ID_TOKEN` when
 * either is configured and otherwise requests a fresh identity token
 * from the GitHub Actions endpoint, scoped to the crates.io
 * trusted-publishing audience.
 *
 * @param context Release context containing environment and abort signal
 * @returns The OIDC identity token
 * @throws If no identity token source is configured, the GitHub Actions
 * request address is not HTTPS, or GitHub Actions returned no usable
 * identity token
 */
async function resolveIdentityToken(context: ReleaseContext): Promise<string> {
  const preIssuedToken = readPreIssuedIdentityToken(context.env)

  if (preIssuedToken) {
    return preIssuedToken
  }

  return requestIdentityTokenFromGitHubActions(context)
}

/**
 * Read the pre-issued trusted-publishing identity token.
 *
 * Prefers `CARGO_ID_TOKEN` and falls back to `CRATES_IO_ID_TOKEN`,
 * both trimmed of surrounding whitespace. `CARGO_ID_TOKEN` is
 * ReelOut's own name and `CRATES_IO_ID_TOKEN` the claim name of
 * crates.io's own GitLab trusted-publishing example; neither cargo
 * nor crates.io reads an identity token from the environment, and
 * the crates.io exchange accepts any valid, audience-matching,
 * platform-issued JWT, so these variables only ever feed ReelOut's
 * own exchange, while the GitHub Actions token pair beside them is
 * the platform's own convention.
 *
 * @param env Environment variables to inspect
 * @returns The pre-issued identity token, or undefined when neither
 * variable carries one
 */
function readPreIssuedIdentityToken(
  env: Readonly<NodeJS.ProcessEnv>
): string | undefined {
  return (
    env.CARGO_ID_TOKEN?.trim() || env.CRATES_IO_ID_TOKEN?.trim() || undefined
  )
}

/**
 * Renew the crates.io trusted-publishing publish token.
 *
 * Mints a fresh identity token from the GitHub Actions endpoint — the
 * pre-issued identity token was consumed by the first exchange, and
 * crates.io accepts each identity token only once — and exchanges it
 * for a new publish token.
 *
 * @param context Release context containing environment, logger, and abort
 * signal
 * @returns The renewed short-lived crates.io publish token
 * @throws If the GitHub Actions token pair is not configured to renew the expired publish token
 */
async function renewTrustedPublishingToken(
  context: ReleaseContext
): Promise<string> {
  const requestUrl = context.env.ACTIONS_ID_TOKEN_REQUEST_URL?.trim()

  const requestToken = context.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN?.trim()

  if (!requestUrl || !requestToken) {
    throw new Error(
      'The trusted-publishing publish token has expired and the pre-issued identity token cannot be exchanged again, because crates.io accepts each identity token only once. Restart the release with a fresh identity token, or publish with CARGO_REGISTRY_TOKEN.'
    )
  }

  const identityToken = await requestIdentityTokenFromGitHubActions(context)

  return exchangeTrustedPublishingToken(context, identityToken)
}

/**
 * Request a fresh OIDC identity token from the GitHub Actions endpoint,
 * scoped to the crates.io trusted-publishing audience.
 *
 * The request address must use HTTPS, so the request token is never
 * sent unencrypted, and the request aborts after the
 * trusted-publishing request timeout.
 *
 * @param context Release context containing environment and abort signal
 * @returns The OIDC identity token
 * @throws If the GitHub Actions token pair is not configured, its request
 * address is not HTTPS, or GitHub Actions returned no usable identity
 * token
 */
async function requestIdentityTokenFromGitHubActions(
  context: ReleaseContext
): Promise<string> {
  const requestUrl = context.env.ACTIONS_ID_TOKEN_REQUEST_URL?.trim()

  const requestToken = context.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN?.trim()

  if (!requestUrl || !requestToken) {
    throw new Error('OIDC identity token is not available.')
  }

  let url: URL

  try {
    url = new URL(requestUrl)
  } catch (error) {
    throw new Error(
      `OIDC identity token could not be retrieved from GitHub Actions: ${formatError(error)}`,
      { cause: error }
    )
  }

  if (url.protocol !== 'https:') {
    throw new Error(
      'The "ACTIONS_ID_TOKEN_REQUEST_URL" address must use HTTPS: the request token would otherwise be sent unencrypted.'
    )
  }

  url.searchParams.set('audience', TRUSTED_PUBLISHING_AUDIENCE)

  let response: Response

  try {
    response = await fetch(url, {
      headers: { authorization: `Bearer ${requestToken}` },
      signal: requestSignal(context.signal, REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    throw new Error(
      `OIDC identity token could not be retrieved from GitHub Actions: ${formatError(error)}`,
      { cause: error }
    )
  }

  if (!response.ok) {
    throw new Error(
      `OIDC identity token could not be retrieved from GitHub Actions: HTTP ${response.status}.`
    )
  }

  const body: unknown = await response.json().catch(() => undefined)

  const resolvedIdentityToken =
    isJsonObject(body) && typeof body.value === 'string'
      ? body.value.trim()
      : undefined

  if (!resolvedIdentityToken) {
    throw new Error(
      'OIDC identity token could not be retrieved from GitHub Actions: the response carries no identity token.'
    )
  }

  return resolvedIdentityToken
}

/**
 * Exchange the OIDC identity token for a short-lived crates.io publish
 * token.
 *
 * Posts to the crates.io trusted-publishing token exchange endpoint
 * and returns the issued token, which the caller injects into `cargo
 * publish` as `CARGO_REGISTRY_TOKEN`, because cargo cannot perform the
 * exchange itself. The request aborts after the trusted-publishing
 * request timeout, and every failure is thrown as a fully descriptive
 * `Trusted publishing could not be verified` error, mirroring how
 * identity-token failures carry their own description instead of
 * being wrapped by the caller.
 *
 * @param context Release context containing environment and abort signal
 * @param identityToken The OIDC identity token to exchange
 * @returns The short-lived crates.io publish token
 * @throws If the exchange request failed, the registry rejected the exchange, or the response carries no publish token
 */
async function exchangeTrustedPublishingToken(
  context: ReleaseContext,
  identityToken: string
): Promise<string> {
  let response: Response

  try {
    response = await fetch(`${CARGO_REGISTRY_API}/trusted_publishing/tokens`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT,
      },
      body: JSON.stringify({ jwt: identityToken }),
      signal: requestSignal(context.signal, REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    throw new Error(
      `Trusted publishing could not be verified: ${formatError(error)}`,
      { cause: error }
    )
  }

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined)

    throw new Error(
      `Trusted publishing could not be verified: HTTP ${response.status}${readErrorDetail(body)}.`
    )
  }

  const body: unknown = await response.json().catch(() => undefined)

  const token =
    isJsonObject(body) && typeof body.token === 'string'
      ? body.token.trim()
      : undefined

  if (!token) {
    throw new Error(
      'Trusted publishing could not be verified: the response carries no publish token.'
    )
  }

  return token
}

/**
 * Read the detail of the first error crates.io reported in a rejection.
 *
 * @param body The parsed rejection response body
 * @returns The prefixed error detail, or an empty string when the body
 * reports no usable detail
 */
function readErrorDetail(body: unknown): string {
  if (!isJsonObject(body) || !Array.isArray(body.errors)) {
    return ''
  }

  for (const error of body.errors) {
    if (
      isJsonObject(error) &&
      typeof error.detail === 'string' &&
      error.detail
    ) {
      return `: ${error.detail.replace(/[.!?]+$/, '')}`
    }
  }

  return ''
}
