// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import semver from 'semver'

/**
 * The first cargo version that stops reading registry configuration
 * from the credentials file, keeping only its token.
 */
const CREDENTIALS_REGISTRY_CONFIG_FLOOR = '1.101.0'

/**
 * Decide whether a cargo version ignores the credentials file's
 * registry configuration.
 *
 * Cargo 1.101 stops reading registry configuration from the
 * credentials file — its `[registry]` provider entries and the
 * configuration it contributes through cargo's per-key merge — keeping
 * only its token, so the major and minor version alone decide; a
 * nightly from before the change landed still reads it, and the
 * version probe cannot tell that nightly apart.
 *
 * @param version The resolved cargo version
 * @returns True when the version ignores the credentials file's
 * registry configuration
 */
export function ignoresCredentialsRegistryConfig(version: string): boolean {
  return semver.gte(
    `${semver.major(version)}.${semver.minor(version)}.0`,
    CREDENTIALS_REGISTRY_CONFIG_FLOOR
  )
}

/**
 * Decide whether the installed cargo reads the credentials file's
 * registry configuration — its `include` entries included.
 *
 * An unresolved version keeps the credentials file contributing,
 * erring toward the configuration a pre-1.101 cargo reads.
 *
 * @param version The resolved cargo version, or undefined when the
 * probe could not resolve one
 * @returns True when the version reads the credentials file's
 * registry configuration
 */
export function readsCredentialsRegistryConfig(
  version: string | undefined
): boolean {
  return version === undefined || !ignoresCredentialsRegistryConfig(version)
}
