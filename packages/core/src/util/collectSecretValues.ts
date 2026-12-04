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
 * Credential values registered from outside the environment, kept for
 * the life of the process.
 */
const registeredSecretValues = new Set<string>()

/**
 * Register credential values resolved outside the environment for
 * redaction wherever they surface in command output or failure
 * errors.
 *
 * Credentials resolved from configuration files (`.npmrc`,
 * `.yarnrc.yml`, Cargo `credentials.toml`) reach process output only
 * when a registry echoes them back in an error, and registering them
 * closes that residual exposure at the single egress in
 * `execCommand`. Values too short or blank to redact safely are
 * ignored, and duplicate values are registered once.
 *
 * Registration exists only for credentials sourced outside the
 * environment: environment entries reach redaction through the
 * environment given to `collectSecretValues`, never through a
 * recorded copy.
 *
 * @param values The credential values to register, undefined entries
 * skipped
 */
export function registerSecretValues(
  ...values: Array<string | undefined>
): void {
  for (const value of values) {
    const trimmed = value?.trim()

    if (!trimmed || trimmed.length < MIN_SECRET_LENGTH) continue

    registeredSecretValues.add(trimmed)
  }
}

/**
 * Forget every registered secret value.
 *
 * Test helper: the registry survives for the life of the process, so
 * tests reset it to keep registrations from leaking between cases.
 */
export function resetRegisteredSecretValues(): void {
  registeredSecretValues.clear()
}

/**
 * Collect the values of known credential environment entries and
 * registered file-resolved credentials, skipping values too short or
 * blank to redact safely.
 *
 * Duplicate values are collected once, and longer values come first, so
 * a value containing another value is redacted before its substring.
 *
 * Environment entries are read from the given environment rather than
 * recorded when they are discovered: only registered file-resolved
 * credentials live in recorded state, never the environment's values.
 * Environment tokens are the CI exposure and stay redacted.
 * Credentials resolved from configuration files (`.npmrc`,
 * `.yarnrc.yml`, Cargo `credentials.toml`) are redacted too once the
 * reader registers them through `registerSecretValues`: ReelOut never
 * injects a file-resolved credential into a child process
 * environment, and the residual exposure of a registry error echoing
 * one is closed at the single egress in `execCommand`.
 *
 * Redaction protects output that reaches an audience beyond the
 * operator, chiefly the logs a CI run leaves behind. A local run
 * prints to the operator's own terminal on a machine that already
 * holds the credentials, so redaction there stays best-effort rather
 * than a strict requirement.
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
