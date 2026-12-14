// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { isJsonObject, requestSignal } from '@reelout/core'
import { colors } from 'consola/utils'
import { CARGO_REGISTRY_API, USER_AGENT } from './cratesIoApi'

/** Timeout for the registry token verification request, in milliseconds. */
const REQUEST_TIMEOUT_MS = 30_000

/**
 * Verify the resolved crates.io registry token against the registry.
 *
 * Requests the registry's `me` endpoint with the token, because cargo
 * never validates a static registry token before publishing — the
 * first `cargo publish` reports a rejected token only after the whole
 * release reached the registry. The endpoint demands the website's
 * browser session, so a valid token still answers HTTP 403 with
 * "this action can only be performed on the crates.io website" —
 * authentication succeeded, only the session cookie is missing —
 * which counts as verification. A token crates.io rejects as
 * malformed (HTTP 401) or unknown (HTTP 403 with "authentication
 * failed") fails the release naming the source the token was resolved
 * from, so the failure names the place to replace the token. Any
 * other answer — a request that cannot reach the registry fails the
 * release, and everything else only warns, because it does not prove
 * the token wrong, leaving `cargo publish` to decide.
 *
 * Unlike the sparse-index reads, which honor cargo's `net.retry`
 * configuration, the verification request is attempted once, without
 * retries: the endpoint is ReelOut's own pre-flight, not a cargo
 * behavior to mirror, and a failed verification has written nothing,
 * so re-running the release once the network recovers is safe.
 *
 * @param context Release context containing logger and abort signal
 * @param token The resolved registry token
 * @param source The source the token was resolved from
 * @returns A promise that resolves when the registry accepted the
 * token, or answered something that does not disprove it
 * @throws If the registry rejected the token as malformed or unknown,
 * or could not be reached to verify it
 */
export async function verifyCratesIoToken(
  context: Pick<ReleaseContext, 'logger' | 'signal'>,
  token: string,
  source: string
): Promise<void> {
  let response: Response

  try {
    response = await fetch(`${CARGO_REGISTRY_API}/me`, {
      headers: {
        // crates.io expects the raw token, without a Bearer prefix —
        // the same authorization header cargo sends.
        Authorization: token,
        'User-Agent': USER_AGENT,
      },
      signal: requestSignal(context.signal, REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    // An aborted release must not surface as an unreachable registry.
    if (context.signal?.aborted === true) {
      throw error
    }

    throw new Error(
      `crates.io could not be reached to verify the registry token resolved from the ${source}.`,
      { cause: error }
    )
  }

  const detail = readErrorDetail(await response.json().catch(() => undefined))

  // The endpoint answers a valid token with HTTP 403, because it
  // demands the website's browser session — the token authenticated,
  // only the session cookie is missing — so the cookie-required
  // rejection is the success signal alongside a plain success.
  if (
    response.ok ||
    (response.status === 403 &&
      detail === 'this action can only be performed on the crates.io website')
  ) {
    context.logger.info(
      'The crates.io registry token was verified against the registry.'
    )

    return
  }

  if (response.status === 401) {
    throw new Error(
      `The crates.io registry token resolved from the ${source} does not match the format used by crates.io${renderRejectionSuffix(detail)} Create an API token at https://crates.io/settings/tokens, update the ${source}, then retry the release.`
    )
  }

  if (response.status === 403 && detail === 'authentication failed') {
    throw new Error(
      `The crates.io registry token resolved from the ${source} is invalid or was revoked: crates.io rejected it with "authentication failed". Create a new API token at https://crates.io/settings/tokens, update the ${source}, then retry the release.`
    )
  }

  // Anything else — an answer the verification cannot classify, or an
  // authorization header the registry reported as missing — does not
  // prove the token wrong, so the release continues with a warning
  // and `cargo publish` decides.
  context.logger.warn(
    colors.yellow(
      `The crates.io registry token resolved from the ${source} could not be verified: crates.io answered HTTP ${response.status}${renderRejectionSuffix(detail)} The release continues with the resolved token.`
    )
  )
}

/**
 * Read the detail of the first error crates.io reported in a response.
 *
 * Strips the detail's trailing punctuation — crates.io ends some
 * details with a period, which a quoted detail would otherwise double
 * against the message's own sentence punctuation.
 *
 * @param body The parsed response body
 * @returns The error detail, or undefined when the body reports no
 * usable detail
 */
function readErrorDetail(body: unknown): string | undefined {
  if (!isJsonObject(body) || !Array.isArray(body.errors)) {
    return undefined
  }

  for (const error of body.errors) {
    if (
      isJsonObject(error) &&
      typeof error.detail === 'string' &&
      error.detail
    ) {
      return error.detail.replace(/[.!?]+$/, '')
    }
  }

  return undefined
}

/**
 * Render the registry's rejection detail as a message suffix.
 *
 * @param detail The error detail crates.io reported, if any
 * @returns The quoted detail, or a bare period when the registry
 * reported no detail
 */
function renderRejectionSuffix(detail: string | undefined): string {
  return detail ? `: "${detail}".` : '.'
}
