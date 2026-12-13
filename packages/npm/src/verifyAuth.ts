// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Package, ReleaseContext } from '@reelout/core'
import { execCommand } from '@reelout/core'
import { credentialRejectionError } from './credentialRejectionError'
import {
  hasAuth,
  prefersConfiguredYarnAuth,
  usesCliOidcExchange,
  usesYarnOidcTrustedPublishing,
} from './hasAuth'
import type { PackageManagerInfo } from './inspectPackageManager'
import { inspectVersionedPackageManager } from './inspectVersionedPackageManager'
import { isAuthenticatedRequestRejected } from './isCredentialRejection'
import {
  markTestedCredentialSource,
  prepareAuth,
  prepareYarnClassicEnv,
  type PrepareAuthEnv,
} from './prepareAuth'
import { resolvePublishRegistry } from './resolvePublishRegistry'
import { markVerifiedRegistryCredentials } from './verifiedRegistryCredentials'

/**
 * The kind of registry authentication detected for a release.
 *
 * - `none`: no registry credentials are configured.
 * - `oidc`: OIDC environment tokens are present.
 * - `token`: `NPM_TOKEN` or ambient registry credentials are present.
 */
export type AuthKind = 'none' | 'oidc' | 'token'

/**
 * Verify that registry authentication is available for a release.
 *
 * Classifies the configured authentication as `oidc` when the release
 * publishes with OIDC environment tokens — npm and pnpm releases
 * wherever their CLI attempts the trusted-publishing exchange: npm
 * from 11.5.1 on GitHub Actions and GitLab CI and from 11.11.0 on
 * CircleCI, and pnpm from 11.0.7 on GitHub Actions and GitLab CI and
 * with a pre-issued `NPM_ID_TOKEN` anywhere — and Yarn Berry releases
 * only when a supported CI platform issued them, the resolved Yarn
 * release is 4.10.3 or newer on GitHub Actions, 4.11.0 or newer on
 * GitLab CI, or 4.15.0 or newer on CircleCI, whose OIDC publish
 * support Yarn added later — and no
 * ambient registry credentials take precedence — `token` when
 * `NPM_TOKEN` or ambient registry credentials exist, and `none` when no
 * credentials are configured. Yarn Classic releases never classify as
 * `oidc`: the registry offers no OIDC exchange for Yarn Classic, so their
 * OIDC environment tokens are ignored and token-shaped credentials decide.
 * Token-shaped credentials are validated with a `whoami` pre-flight
 * against the publish registry so expired tokens fail before packages
 * are published, reporting rejected credentials as invalid, missing
 * package manager executables as a command failure, and other failures
 * as an unreachable registry; OIDC tokens are trusted without
 * verification. Yarn Classic's `whoami` pre-flight — which the npm CLI
 * runs — maps the `YARN_AUTH_TOKEN`, or `NPM_AUTH_TOKEN`, environment
 * token onto the npm CLI's registry token key when npm configuration
 * carries no credentials for the registry, so the pre-flight sees the
 * credentials Yarn Classic publishes with.
 *
 * The `oidc` classification is deliberately registry-agnostic.
 * Verification runs before packages are discovered, and a release may
 * publish to several registries, so no single registry could gate the
 * classification; whether OIDC trusted publishing applies to a package
 * is decided later, once its plans and publish registries are known.
 *
 * The `whoami` pre-flight shares that ordering: it runs before packages
 * are discovered, so no real package exists to resolve a registry from,
 * and it verifies only the root pseudo-package's publish registry. A
 * release publishing to several registries has its remaining registries
 * validated by the publish access checks, which run before anything is
 * published.
 *
 * @param context Release context containing environment and working directory
 * @param packageManager Information about the active package manager, inspected from the working directory when omitted
 * @returns The detected authentication kind
 */
export async function verifyAuth(
  context: ReleaseContext,
  packageManager?: PackageManagerInfo
): Promise<AuthKind> {
  // The pre-flight runs in the configure phase, before the discover
  // phase lists the workspace's packages, so no real package exists to
  // resolve a registry from. The root pseudo-package stands in: its
  // registry resolves from the root manifest and the package manager's
  // configuration, and packages publishing to other registries are
  // validated by the publish access checks before anything is published.
  const rootPackage: Pick<Package, 'location' | 'name'> = {
    location: '.',
    name: '',
  }

  const manager =
    packageManager ?? (await inspectVersionedPackageManager(context))

  if (manager.isYarnBerry) {
    if (
      usesYarnOidcTrustedPublishing(manager, context.env) &&
      !(await prefersConfiguredYarnAuth(context, rootPackage, manager))
    ) {
      return 'oidc'
    }
  } else if (usesCliOidcExchange(manager, context.env)) {
    return 'oidc'
  }

  if (context.env.NPM_TOKEN?.trim()) {
    await using env = await prepareAuth(context, rootPackage, manager)

    await assertRegistryAuth(context, rootPackage, manager, env)

    return 'token'
  }

  if (await hasAuth(context, rootPackage, manager)) {
    await assertRegistryAuth(context, rootPackage, manager)

    return 'token'
  }

  return 'none'
}

/**
 * Report that the publish registry could not be reached to verify
 * credentials.
 *
 * @param registry The publish registry that could not be reached
 * @returns The unreachable-registry error message
 */
function registryUnreachableMessage(registry: string): string {
  return `The publish registry "${registry}" could not be reached to verify credentials.`
}

/**
 * Confirm registry credentials by querying the authenticated registry user.
 *
 * Runs the package manager's `whoami` command against the publish registry
 * and classifies failures: rejections that report invalid or expired
 * credentials are rethrown naming the invalid credentials — or naming the
 * recorded reason the token injection was skipped, when the release
 * configuration kept the token from being injected — a missing
 * package manager executable is rethrown naming the command, and any
 * other failure is rethrown naming the unreachable registry, so a network
 * outage is not misreported as a credentials problem. Yarn Classic's
 * environment registry token is mapped onto the npm CLI's registry token
 * key when no token was injected, so the `whoami` command authenticates
 * with the credentials Yarn Classic publishes with. A successful
 * validation is recorded for the release, so later registry lookups can
 * tell that registry's authentication errors for missing packages apart
 * from rejected credentials.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param packageManager Information about the active package manager
 * @param env Prepared authentication environment, if credentials were injected
 * @returns A promise that resolves when the registry accepts the credentials
 * @throws If the `whoami` command fails, carrying the original error as the cause
 */
async function assertRegistryAuth(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  packageManager: Partial<PackageManagerInfo>,
  env?: PrepareAuthEnv
): Promise<void> {
  const registry = await resolvePublishRegistry(context, pkg, packageManager)

  // Yarn Classic reads its registry token straight from the environment,
  // while the npm CLI spawned for the pre-flight resolves registry
  // credentials only from npm configuration, so the environment token is
  // mapped onto the npm CLI's registry token key unless npm configuration
  // already carries credentials for the registry.
  await using yarnClassicEnv =
    packageManager.isYarnClassic && env === undefined
      ? await prepareYarnClassicEnv(context, pkg, registry)
      : undefined

  // The `whoami` pre-flight tests the injected `NPM_TOKEN`, Yarn
  // Classic's environment registry token, or the ambient registry
  // credentials, in that order, so a rejected pre-flight reports the
  // credentials that actually failed.
  markTestedCredentialSource(
    context,
    registry,
    env !== undefined
      ? 'injected'
      : yarnClassicEnv !== undefined
        ? 'yarn-classic-env'
        : 'ambient'
  )

  const whoamiEnv = { ...context.env, ...env, ...yarnClassicEnv }

  const command = packageManager.isYarnBerry
    ? 'yarn'
    : packageManager.isPnpm
      ? 'pnpm'
      : 'npm'

  try {
    if (packageManager.isYarnBerry) {
      await execCommand(command, ['npm', 'whoami', '--publish'], {
        cwd: context.cwd,
        env: whoamiEnv,
        signal: context.signal,
      })

      markVerifiedRegistryCredentials(context, registry)

      return
    }

    await execCommand(command, ['whoami', '--registry', registry], {
      cwd: context.cwd,
      env: whoamiEnv,
      signal: context.signal,
    })
  } catch (error) {
    if (isAuthenticatedRequestRejected(error)) {
      throw await credentialRejectionError(
        context,
        registry,
        error,
        packageManager
      )
    }

    if (isCommandNotFound(error)) {
      throw new Error(
        `The "${command}" command could not be run to verify credentials.`,
        { cause: error }
      )
    }

    throw new Error(registryUnreachableMessage(registry), { cause: error })
  }

  markVerifiedRegistryCredentials(context, registry)
}

/**
 * Determine whether a `whoami` failure reports a missing package manager
 * executable.
 *
 * Detects the `ENOENT` error code Node reports when the spawned executable
 * does not exist, which is a local installation problem rather than a
 * registry or credentials problem.
 *
 * @param error The `whoami` failure to classify
 * @returns True when the package manager executable is missing
 */
function isCommandNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}
