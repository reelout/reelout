// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

/**
 * Environment keys whose values are treated as secrets wherever they
 * surface in command output or failure errors.
 *
 * Keys are matched case-insensitively.
 */
const SECRET_ENV_KEYS = new Set([
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'GH_ENTERPRISE_TOKEN',
  'GITLAB_TOKEN',
  'NPM_TOKEN',
  'NPM_ID_TOKEN',
  'NPM_AUTH_TOKEN',
  'NODE_AUTH_TOKEN',
  'YARN_NPM_AUTH_TOKEN',
  'CARGO_REGISTRY_TOKEN',
  'CARGO_ID_TOKEN',
  'CRATES_IO_ID_TOKEN',
  'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
])

/** Shortest environment value that counts as a redactable secret. */
const MIN_SECRET_LENGTH = 8

/**
 * Credential values parsed from configuration files, registered for
 * redaction wherever they surface in command output or failure errors.
 *
 * The registry lives in process memory only — registered values are
 * never persisted — and holds each value once.
 */
const registeredSecretValues = new Set<string>()

/**
 * Collect the values of known credential environment entries and
 * registered configuration-file credentials, skipping values too
 * short or blank to redact safely.
 *
 * Duplicate values are collected once, and longer values come first, so
 * a value containing another value is redacted before its substring.
 *
 * @param env Environment to collect credential values from
 * @returns Redactable credential values, longest first
 */
export function collectSecretValues(
  env: Readonly<NodeJS.ProcessEnv>
): string[] {
  const values = new Set<string>(registeredSecretValues)

  for (const key of Object.keys(env)) {
    if (!SECRET_ENV_KEYS.has(key.toUpperCase())) continue

    const value = env[key]?.trim()

    if (!value || value.length < MIN_SECRET_LENGTH) continue

    values.add(value)
  }

  return [...values].sort((left, right) => right.length - left.length)
}

/**
 * Register a credential value parsed from a configuration file for
 * redaction.
 *
 * The value is held in process memory only — never persisted — and
 * values shorter than the redactable minimum are ignored, so
 * placeholder values never collide with ordinary words.
 *
 * @param value Credential value to register for redaction
 */
export function registerSecretValue(value: string | undefined): void {
  const trimmed = value?.trim()

  if (!trimmed || trimmed.length < MIN_SECRET_LENGTH) return

  registeredSecretValues.add(trimmed)
}
