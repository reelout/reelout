// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

/** Marker replacing redacted credential values in command output and errors. */
const REDACTED = '[REDACTED]'

/**
 * Environment keys whose values are treated as secrets wherever they
 * surface in command output or failure errors. Keys are matched
 * case-insensitively.
 */
const SECRET_ENV_KEYS = new Set([
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'GH_ENTERPRISE_TOKEN',
  'GITLAB_TOKEN',
  'NPM_TOKEN',
  'NODE_AUTH_TOKEN',
  'CARGO_REGISTRY_TOKEN',
  'CARGO_ID_TOKEN',
  'CRATES_IO_ID_TOKEN',
  'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
])

/** Shortest environment value that counts as a redactable secret. */
const MIN_SECRET_LENGTH = 8

/**
 * Credential-bearing URL userinfo: the username is kept so failures stay
 * attributable, and only the password segment is redacted.
 */
const URL_CREDENTIAL_PATTERN = /(:\/\/[^:/@?#]*:)([^@/?#]+)(@)/g

/**
 * Known credential token prefixes followed by at least twenty contiguous
 * token characters. The tail gate keeps ordinary strings such as
 * `npm_publish.js` intact.
 */
const TOKEN_PREFIX_PATTERN =
  /\b(?:github_pat_[A-Za-z0-9_]{20,}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{20,})/g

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

/**
 * Collect the values of known credential environment entries, skipping
 * values too short or blank to redact safely. Duplicate values are
 * collected once, and longer values come first, so a value containing
 * another value is redacted before its substring.
 *
 * @param env Environment to collect credential values from
 * @returns Redactable credential values, longest first
 */
export function collectSecretValues(
  env: Readonly<NodeJS.ProcessEnv>
): string[] {
  const values = new Set<string>()

  for (const key of Object.keys(env)) {
    if (!SECRET_ENV_KEYS.has(key.toUpperCase())) continue

    const value = env[key]?.trim()

    if (!value || value.length < MIN_SECRET_LENGTH) continue

    values.add(value)
  }

  return [...values].sort((left, right) => right.length - left.length)
}
