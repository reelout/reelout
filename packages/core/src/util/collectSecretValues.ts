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
  'YARN_AUTH_TOKEN',
  'CARGO_REGISTRY_TOKEN',
  'CARGO_ID_TOKEN',
  'CRATES_IO_ID_TOKEN',
  'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
])

/** Shortest environment value that counts as a redactable secret. */
const MIN_SECRET_LENGTH = 8

/**
 * Collect the values of known credential environment entries, skipping
 * values too short or blank to redact safely.
 *
 * Duplicate values are collected once, and longer values come first, so
 * a value containing another value is redacted before its substring.
 *
 * Only environment values are collected, by design. Nothing records
 * credential values in module state: a global variable holding
 * environment entries or tokens is off-limits, so the environment is
 * read fresh at each redaction. Credentials resolved from
 * configuration files (`.npmrc`, `.yarnrc.yml`, Cargo
 * `credentials.toml`) are deliberately not registered for redaction:
 * the package managers that read them mask the values in their own
 * diagnostics, ReelOut never injects a file-resolved credential into
 * a child process environment, and the residual exposure through a
 * registry error echoing one chiefly arises in a local run, whose
 * output stays on the operator's machine and does not strictly
 * require redaction, so it is accepted as-is. Environment tokens
 * remain the CI exposure and stay redacted at the single egress in
 * `execCommand`.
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
