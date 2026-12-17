// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Package, ReleaseContext } from '@reelout/core'
import { getAuthTokenKey } from './getAuthTokenKey'
import { getOrCreateWeakMapValue } from './getOrCreateWeakMapValue'
import type { PackageManagerInfo } from './inspectPackageManager'
import { normalizeRegistry } from './normalizeRegistry'

/**
 * A trusted-publishing token the release exchanged for a package.
 */
interface TrustedPublishingToken {
  /** The short-lived registry token. */
  token: string

  /**
   * Epoch milliseconds after which the token must not be used, or
   * undefined when the registry did not report an expiry.
   */
  expiresAt: number | undefined
}

/**
 * Trusted-publishing tokens exchanged for the release's packages, keyed
 * by release context and package name so the secrets stay scoped to one
 * release and disappear with its context.
 */
const trustedPublishingTokens = new WeakMap<
  ReleaseContext,
  Map<string, TrustedPublishingToken>
>()

/**
 * Record the trusted-publishing token exchanged for a package.
 *
 * `verifyTrustedPublishing` stores the short-lived token the registry
 * issues for each package whose trusted publishing it verified, so the
 * release's supplementary registry operations — metadata probes,
 * published-tarball downloads, and dist-tag synchronization — can
 * authenticate with the same package-scoped credential the publish
 * uses. The token never reaches a log or a file.
 *
 * @param context Release context the token is recorded for
 * @param packageName Name of the package the token authenticates
 * @param token The short-lived registry token
 * @param expiresAt Epoch milliseconds after which the token must not be
 * used, or undefined when the registry did not report an expiry
 */
export function storeTrustedPublishingToken(
  context: ReleaseContext,
  packageName: string,
  token: string,
  expiresAt: number | undefined
): void {
  getOrCreateWeakMapValue(
    trustedPublishingTokens,
    context,
    () => new Map<string, TrustedPublishingToken>()
  ).set(packageName, { token, expiresAt })
}

/**
 * Resolve the trusted-publishing token exchanged for a package.
 *
 * Returns the token only while it is still valid; an expired token is
 * dropped so supplementary operations fall back to their anonymous or
 * static-credential paths instead of sending a token the registry would
 * reject.
 *
 * @param context Release context the token is recorded for
 * @param packageName Name of the package the token authenticates
 * @returns The short-lived registry token, or undefined when none is
 * recorded or the recorded token expired
 */
export function getTrustedPublishingToken(
  context: ReleaseContext,
  packageName: string | undefined
): string | undefined {
  if (packageName === undefined) {
    return undefined
  }

  const tokens = trustedPublishingTokens.get(context)

  const recorded = tokens?.get(packageName)

  if (recorded === undefined) {
    return undefined
  }

  if (recorded.expiresAt !== undefined && recorded.expiresAt <= Date.now()) {
    tokens?.delete(packageName)

    return undefined
  }

  return recorded.token
}

/**
 * Build the environment overrides authenticating a package manager's
 * registry command with the package's exchanged trusted-publishing token.
 *
 * npm and pnpm read URL-scoped `npm_config_`/`pnpm_config_` credential
 * keys, Yarn Berry reads the top-level `YARN_NPM_AUTH_TOKEN`, and Yarn
 * Classic never publishes through trusted publishing. The token is also
 * placed under `NPM_TOKEN`, which no package manager reads as a publish
 * credential, so the shared output redaction masks it wherever a command
 * echoes its environment.
 *
 * @param context Release context carrying the exchanged token
 * @param pkg Target package metadata object
 * @param packageManager Information about the active package manager
 * @param registry The package's resolved publish registry
 * @returns The environment overrides, or undefined when no valid token is
 * recorded or the package manager cannot authenticate with one
 */
export function trustedPublishingTokenEnv(
  context: ReleaseContext,
  pkg: Pick<Package, 'name'>,
  packageManager: Partial<PackageManagerInfo>,
  registry: string
): Record<string, string> | undefined {
  const token = getTrustedPublishingToken(context, pkg.name)

  if (token === undefined || packageManager.isYarnClassic === true) {
    return undefined
  }

  if (packageManager.isYarnBerry === true) {
    return { YARN_NPM_AUTH_TOKEN: token, NPM_TOKEN: token }
  }

  const normalized = normalizeRegistry(registry) ?? registry

  const tokenKey = getAuthTokenKey(normalized)

  const env: Record<string, string> = {
    [`npm_config_${tokenKey}`]: token,
    NPM_TOKEN: token,
  }

  if (packageManager.isPnpm === true) {
    env[`pnpm_config_${tokenKey}`] = token
  }

  return env
}
