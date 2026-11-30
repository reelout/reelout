// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { collectSecretValues } from './collectSecretValues'

/** Marker replacing redacted credential values in command output and errors. */
const REDACTED = '[REDACTED]'

/**
 * Credential-bearing URL userinfo: the username is kept so failures stay
 * attributable, and only the password segment is redacted.
 */
const URL_CREDENTIAL_PATTERN = /(:\/\/[^:/@?#]*:)([^@/?#]+)(@)/g

/**
 * Known credential token prefixes followed by at least twenty contiguous
 * token characters.
 *
 * The match anchors after a non-alphanumeric character, so a token with
 * an underscore prefix — `x_github_pat_…` — is redacted while tokens
 * glued into a longer alphanumeric run are left alone. The tail gate
 * keeps ordinary strings such as `npm_publish.js` intact.
 */
const TOKEN_PREFIX_PATTERN =
  /(?<![A-Za-z0-9])(?:github_pat_[A-Za-z0-9_]{20,}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{20,})/g

/**
 * Redact credential values from command output and failure errors.
 *
 * Masks three layers of secrets: the values of known credential
 * environment entries in `env`, password segments of credential-bearing
 * URLs, and recognized token prefixes with long tails. Environment keys
 * are matched case-insensitively, and only the given environment is
 * scanned — no ambient `process.env` fallback. Values shorter than eight
 * characters are left alone, so placeholder values such as `token` never
 * collide with ordinary words.
 *
 * @param text Text potentially carrying credential values
 * @param env Environment whose credential entries are redacted by value
 * @returns Text with every recognized credential replaced by `[REDACTED]`
 */
export function redactSecrets(
  text: string,
  env: Readonly<NodeJS.ProcessEnv>
): string {
  let redacted = text.replaceAll(URL_CREDENTIAL_PATTERN, `$1${REDACTED}$3`)

  redacted = redacted.replaceAll(TOKEN_PREFIX_PATTERN, REDACTED)

  for (const value of collectSecretValues(env)) {
    redacted = redacted.replaceAll(value, REDACTED)
  }

  return redacted
}
