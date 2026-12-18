// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import semver from 'semver'

/**
 * The first pnpm release whose publish reads no URL-scoped environment
 * credential keys.
 *
 * pnpm 11.0.0 stopped delegating its publish to the npm CLI and stopped
 * reading `npm_config_*` environment variables, so no layer reads an
 * injected URL-scoped credential anymore.
 */
const PNPM_ENV_CREDENTIAL_DEAD_ZONE_START = '11.0.0'

/**
 * The first pnpm release that reads URL-scoped environment credential
 * keys again.
 *
 * pnpm 11.0.0 through 11.5.x read none, and pnpm 11.6.0 added support for
 * configuring URL-scoped registry settings through `npm_config_//...` and
 * `pnpm_config_//...` environment variables.
 */
const PNPM_ENV_CREDENTIAL_DEAD_ZONE_END = '11.6.0'

/**
 * Determine whether a pnpm release falls into the URL-scoped
 * environment credential dead zone.
 *
 * Checks the release's major version against the dead zone's starting
 * major version instead of a plain `semver.gte` lower bound, so the
 * starting release's prereleases — which sort before it — stay inside the
 * dead zone too, and compares against the first release that reads the
 * keys again, because earlier pnpm releases were not verified to read
 * them.
 *
 * @param version The resolved full pnpm version
 * @returns True when the pnpm release reads no URL-scoped environment
 * credential keys
 */
export function isPnpmEnvCredentialDeadZone(version: string): boolean {
  return (
    semver.major(version) ===
      semver.major(PNPM_ENV_CREDENTIAL_DEAD_ZONE_START) &&
    semver.lt(version, PNPM_ENV_CREDENTIAL_DEAD_ZONE_END)
  )
}
