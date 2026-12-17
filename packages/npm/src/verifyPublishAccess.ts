// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext, ReleasePlan } from '@reelout/core'
import { execCommand, formatError, isJsonObject } from '@reelout/core'
import { colors } from 'consola/utils'
import { credentialRejectionError } from './credentialRejectionError'
import { extractPackageScope } from './extractPackageScope'
import { getAuthTokenKey } from './getAuthTokenKey'
import {
  hasAuth,
  prefersConfiguredYarnAuth,
  resolveConfiguredAuth,
  usesOidcTrustedPublishing,
} from './hasAuth'
import type { PackageManagerInfo } from './inspectPackageManager'
import {
  isCompleteReleasePlan,
  type CompleteReleasePlan,
} from './isCompleteReleasePlan'
import {
  isCredentialRejection,
  isAuthenticatedRequestRejected,
} from './isCredentialRejection'
import { packageDirectory } from './packageDirectory'
import {
  NOT_FOUND_PATTERN,
  resolvesThroughDifferentScopeRegistry,
} from './probePublishedVersion'
import { PLUGIN_NAME } from './PLUGIN_NAME'
import {
  isCredentialFallback,
  markTestedCredentialSource,
  prepareAuth,
  prepareYarnClassicEnv,
  type PrepareAuthEnv,
} from './prepareAuth'
import { readPackageJson } from './readPackageJson'
import {
  resolveProjectNpmrcDirectory,
  resolvePublishRegistry,
} from './resolvePublishRegistry'
import {
  hasVerifiedRegistryCredentials,
  markVerifiedRegistryCredentials,
  warnValidatedRegistryAuthError,
} from './verifiedRegistryCredentials'

/**
 * The outcome of verifying publish permission for a release plan.
 *
 * - `allowed`: the registry credentials can publish the package.
 * - `denied`: the registry credentials cannot publish the package.
 * - `unknown`: publish permission could not be determined.
 * - `unauthenticated`: no registry credentials are configured for the
 *   plan's registry and OIDC trusted publishing does not authenticate
 *   it, so the publish cannot authenticate at all.
 */
export type PublishAccessVerdict =
  'allowed' | 'denied' | 'unknown' | 'unauthenticated'

/**
 * Fail the release when a registry lookup rejects the configured
 * credentials.
 *
 * Reports the recorded reason the `NPM_TOKEN` could not be injected for
 * the registry instead of the generic invalid-credentials message, so a
 * skipped injection surfaces its own diagnosis, appending the pnpm
 * configuration-reading hint for pnpm 11 or newer releases whose
 * lookup the pnpm CLI ran.
 *
 * @param context Release context carrying the injection state
 * @param registry Registry URL the lookup ran against
 * @param error The error from the failed lookup
 * @param packageManager Information about the active package manager,
 * whose pnpm releases receive the configuration-reading hint; omit it
 * for lookups the pnpm CLI did not run
 * @throws If the error reports rejected registry credentials
 */
async function assertCredentialsAccepted(
  context: ReleaseContext,
  registry: string,
  error: unknown,
  packageManager?: PackageManagerInfo
): Promise<void> {
  if (isCredentialRejection(error)) {
    throw await credentialRejectionError(
      context,
      registry,
      error,
      packageManager
    )
  }
}

/**
 * State shared across the per-plan publish permission checks.
 */
interface AccessCheckState {
  context: ReleaseContext
  packageManager: PackageManagerInfo
  identities: Map<string, string | undefined>

  /**
   * Whether the spawned npm CLI commands authenticate with the credentials
   * the current plan publishes with, refreshed per plan.
   *
   * Ambient Yarn Berry credentials live in `.yarnrc.yml`, which the npm CLI
   * cannot read, and a token that ambient credentials shadow is never
   * injected, so the npm CLI's rejections stay inconclusive in both cases.
   */
  npmCliSharesCredentials: boolean
}

/**
 * The registry lookup result for a plan's package.
 *
 * - `missing`: the registry reports the package as absent.
 * - `existing`: the registry holds the package, along with its maintainers
 *   when the metadata exposes them.
 */
type PackumentResult =
  | { status: 'missing' }
  | { status: 'existing'; maintainers: string[] | undefined }

/**
 * Verify that each release plan's credentials grant publish permission on its
 * resolved registry, before anything is published.
 *
 * Queries the registry identity and package metadata with the package
 * manager's read commands, then consults npm CLI access endpoints for scoped
 * packages the identity does not maintain. New unscoped packages validate
 * their registry's credentials with the `whoami` identity lookup, so an
 * invalid token fails the release before anything is published instead of
 * surfacing mid-run, after earlier packages were already published. Returns
 * `allowed` when the registry grants the identity publish access, `denied`
 * when the registry shows no publish access, `unauthenticated` when the
 * plan's registry has no configured credentials and OIDC trusted
 * publishing does not authenticate it, and `unknown` when permission
 * cannot be determined (OIDC trusted publishing on the public npm registry,
 * network failures, or unsupported registries). Plans whose trusted
 * publishing fell back to `NPM_TOKEN` or ambient registry credentials are
 * checked against those credentials, because that is what their publish
 * authenticates with.
 * Denied plans are aggregated into one error that fails the release before
 * any publish, while `unknown` verdicts only warn because the registry
 * rejects unauthorized publishes on its own — except for plans whose trusted
 * publishing `verifyTrustedPublishing` already verified, which stay silent.
 * `unauthenticated` verdicts are returned for the caller to fail or skip
 * the release before any publish. Incomplete plans and plans from other
 * plugins are skipped.
 *
 * @param context Release context containing environment and working directory
 * @param plans Release plans to verify
 * @param packageManager Information about the active package manager
 * @param pluginName Name of the plugin whose plans are verified, defaulting to the npm plugin
 * @param verifiedTrustedPublishing Plans whose trusted publishing was already
 * verified, whose `unknown` verdicts do not warn
 * @returns A map of each complete plan to its publish access verdict
 * @throws If any plan is denied publish permission
 */
export async function verifyPublishAccess(
  context: ReleaseContext,
  plans: readonly ReleasePlan[],
  packageManager: PackageManagerInfo,
  pluginName: string = PLUGIN_NAME,
  verifiedTrustedPublishing?: ReadonlySet<ReleasePlan>
): Promise<Map<ReleasePlan, PublishAccessVerdict>> {
  const verdicts = new Map<ReleasePlan, PublishAccessVerdict>()

  const publishable = plans.filter((plan) =>
    isCompleteReleasePlan(plan, pluginName)
  )

  const injectToken = Boolean(context.env.NPM_TOKEN?.trim())

  const check: AccessCheckState = {
    context,
    packageManager,
    identities: new Map<string, string | undefined>(),
    npmCliSharesCredentials: false,
  }

  const denied: string[] = []

  for (const plan of publishable) {
    const registry = await resolvePublishRegistry(
      context,
      plan.package,
      packageManager
    )

    // OIDC authentication takes precedence over an injected `NPM_TOKEN`, so
    // the spawned CLI commands would not share the credentials the publish
    // uses and the verdict stays inconclusive. Only the public npm registry
    // supports OIDC trusted publishing; Yarn Berry publishes with it on
    // supported CI platforms, while Yarn Classic does not. Yarn Berry plans
    // with configured
    // registry credentials publish with those instead, and plans whose
    // trusted publishing fell back to static credentials publish with the
    // injected `NPM_TOKEN`, so both verdicts stay conclusive.
    const usesOidcAuth =
      usesOidcTrustedPublishing(packageManager, context.env, registry) &&
      !isCredentialFallback(context, plan.package.name) &&
      !(await prefersConfiguredYarnAuth(context, plan.package, packageManager))

    const verdict = usesOidcAuth
      ? 'unknown'
      : await checkPlan(check, plan, registry, injectToken)

    verdicts.set(plan, verdict)

    const target = `${plan.package.name}@${plan.release.version}`

    if (verdict === 'denied') {
      denied.push(`"${target}" (${registry})`)
    } else if (verdict === 'unknown' && !verifiedTrustedPublishing?.has(plan)) {
      context.logger.warn(
        colors.yellow(
          `Could not verify publish permission for "${target}": the registry will reject the publish if access is missing.`
        )
      )
    }
  }

  if (denied.length > 0) {
    throw new Error(`Missing publish permission for ${denied.join(', ')}.`)
  }

  return verdicts
}

/**
 * Determine a single plan's publish access verdict on its resolved registry.
 *
 * Reports the plan unauthenticated when no credentials exist for its
 * registry, otherwise fetches the registry's package metadata, and applies
 * the layered
 * permission checks: maintainer membership, scoped collaborator and team
 * access, organization or personal-scope membership for new packages, and
 * a `whoami` credential validation for new unscoped packages, which
 * fail-closes the release on rejected credentials before any publish.
 * Refreshes whether the spawned npm CLI shares the credentials the plan
 * publishes with, since ambient credentials can shadow an injected token.
 * Yarn Classic's file or environment registry credential is mapped onto
 * the npm CLI's registry token key whenever no token was injected, so the
 * spawned commands authenticate with the credentials Yarn Classic
 * publishes with.
 *
 * @param check Shared verification state for the release
 * @param plan The release plan to verify
 * @param registry The plan's resolved publish registry
 * @param injectToken Whether `NPM_TOKEN` credentials are injected
 * @returns The plan's publish access verdict
 */
async function checkPlan(
  check: AccessCheckState,
  plan: CompleteReleasePlan,
  registry: string,
  injectToken: boolean
): Promise<PublishAccessVerdict> {
  const { context, packageManager } = check

  if (!injectToken && !(await hasAuth(context, plan.package, packageManager))) {
    return 'unauthenticated'
  }

  const preparedEnv = injectToken
    ? await prepareAuth(context, plan.package, packageManager)
    : undefined

  // Yarn Classic's credential can come from its `.npmrc` files or from
  // its environment token. Resolve the source separately so a rejected
  // lookup reports the credential that actually failed instead of
  // blaming the environment token for a rejected file credential.
  const yarnClassicSource = packageManager.isYarnClassic
    ? await resolveConfiguredAuth(context, plan.package, packageManager)
    : undefined

  // Yarn Classic resolves its registry credential from its `.npmrc` files
  // and ancestors, or its environment token, while the npm CLI these checks
  // spawn resolves registry credentials only from npm configuration, so the
  // credential is mapped onto the npm CLI's registry token key whenever no
  // token was injected — because none was configured, or ambient credentials
  // kept `prepareAuth` from injecting one.
  await using env =
    preparedEnv !== undefined
      ? preparedEnv
      : packageManager.isYarnClassic
        ? await prepareYarnClassicEnv(context, plan.package, registry)
        : undefined

  // The spawned lookups test the injected `NPM_TOKEN`, Yarn Classic's
  // file or environment registry credential, or the ambient registry
  // credentials, in that order, so a rejected lookup reports the
  // credentials that actually failed.
  markTestedCredentialSource(
    context,
    registry,
    preparedEnv !== undefined
      ? 'injected'
      : (yarnClassicSource ??
          (env !== undefined ? 'yarn-classic-env' : 'ambient'))
  )

  check.npmCliSharesCredentials =
    env !== undefined || !packageManager.isYarnBerry

  const packageDir = packageDirectory(context, plan.package)

  // npm CLI queries resolve their project configuration from their
  // working directory. pnpm 11 and newer read the project `.npmrc` from
  // the pnpm workspace directory, so the spawned npm queries run there
  // too; pnpm releases before 11 resolve the same directory `pnpm
  // publish` reads.
  const npmCliCwd = packageManager.isPnpm
    ? await resolveProjectNpmrcDirectory(context, packageDir, packageManager)
    : packageDir

  const packument = await fetchPackument(check, plan, registry, packageDir, env)

  if (packument === undefined) {
    return 'unknown'
  }

  const scope = extractPackageScope(plan.package.name)

  const identity = await resolveIdentity(check, plan, registry, env)

  if (identity === undefined) {
    return 'unknown'
  }

  if (packument.status === 'missing') {
    if (scope === null) {
      return 'allowed'
    }

    if (identity.toLowerCase() === scope.toLowerCase()) {
      return 'allowed'
    }

    return await checkOrgRoster(
      check,
      scope,
      identity,
      registry,
      npmCliCwd,
      env
    )
  }

  const maintainers = packument.maintainers

  if (maintainers === undefined) {
    return 'unknown'
  }

  if (
    maintainers.some((name) => name.toLowerCase() === identity.toLowerCase())
  ) {
    return 'allowed'
  }

  if (scope === null) {
    return 'denied'
  }

  return await checkCollaborators(
    check,
    plan,
    identity,
    registry,
    npmCliCwd,
    env
  )
}

/**
 * Fetch the registry's metadata for a plan's package.
 *
 * Runs the package manager's metadata command against the bare package
 * name, reporting the package as missing on a not-found response and
 * propagating credential rejections as hard failures. A registry that
 * answers with an authentication error the release has not validated
 * yet is validated first through the identity lookup, so a rejected
 * validation still fails the release. A registry whose credentials the
 * release already validated through a `whoami` and that still answers
 * with an authentication error reports the package as missing with a
 * warning, because registries such as GitHub Packages and GitLab's npm
 * registry answer a missing package that way. Yarn Berry packages whose
 * scope resolves through a different registry than the publish registry
 * report no metadata, because the metadata command would consult the
 * scope registry instead.
 *
 * @param check Shared verification state for the release
 * @param plan The release plan whose package is looked up
 * @param registry The plan's resolved publish registry
 * @param packageDir The plan's package directory
 * @param env Prepared authentication environment, if credentials are injected
 * @returns The package's missing status or maintainers, or undefined when a
 * Yarn Berry scope registry diverges from the publish registry or the
 * metadata could not be retrieved or parsed
 */
async function fetchPackument(
  check: AccessCheckState,
  plan: CompleteReleasePlan,
  registry: string,
  packageDir: string,
  env: PrepareAuthEnv | undefined
): Promise<PackumentResult | undefined> {
  const { context, packageManager } = check

  const name = plan.package.name

  let stdout: string

  try {
    if (packageManager.isYarnBerry) {
      if (
        await resolvesThroughDifferentScopeRegistry(
          context,
          plan.package,
          registry
        )
      ) {
        return undefined
      }

      stdout = await execCommand('yarn', ['npm', 'info', name, '--json'], {
        cwd: packageDir,
        env: {
          ...context.env,
          ...env,
          YARN_NPM_REGISTRY_SERVER: registry,
        },
        signal: context.signal,
      })
    } else {
      stdout = await execCommand(
        packageManager.isPnpm ? 'pnpm' : 'npm',
        ['view', name, '--json', '--registry', registry],
        {
          cwd: packageDir,
          env: { ...context.env, ...env },
          signal: context.signal,
        }
      )
    }
  } catch (error) {
    const message = String(formatError(error))

    if (NOT_FOUND_PATTERN.test(message)) {
      return { status: 'missing' }
    }

    if (isAuthenticatedRequestRejected(error)) {
      if (!hasVerifiedRegistryCredentials(context, registry)) {
        await resolveIdentity(check, plan, registry, env)
      }

      if (
        warnValidatedRegistryAuthError(
          context,
          registry,
          `The publish registry answered the metadata request for "${name}" with an authentication error, but the credentials were already validated in this release, so the package is treated as missing.`
        )
      ) {
        return { status: 'missing' }
      }
    }

    await assertCredentialsAccepted(context, registry, error, packageManager)

    context.logger.debug(
      `Package metadata could not be fetched for "${name}": ${message}`
    )

    return undefined
  }

  let metadata: unknown

  try {
    const parsed: unknown = JSON.parse(stdout)

    metadata = Array.isArray(parsed) ? parsed[0] : parsed
  } catch {
    return undefined
  }

  if (!isJsonObject(metadata)) {
    return undefined
  }

  return {
    status: 'existing',
    maintainers: readMaintainers(metadata.maintainers),
  }
}

/**
 * Determine whether the plan's manifest pins the publish registry.
 *
 * `yarn npm whoami --scope` resolves the scope registry and skips the
 * manifest's `publishConfig.registry`, so the flag is only passed while
 * the manifest leaves the publish registry to the scope settings.
 *
 * @param context Release context containing environment and working directory
 * @param plan The release plan whose manifest is inspected
 * @returns True if the manifest sets `publishConfig.registry`, otherwise false
 */
async function manifestPinsPublishRegistry(
  context: ReleaseContext,
  plan: CompleteReleasePlan
): Promise<boolean> {
  try {
    const packageJson = await readPackageJson(
      packageDirectory(context, plan.package)
    )

    return Boolean(packageJson.publishConfig?.registry)
  } catch {
    return false
  }
}

/**
 * Resolve the registry identity of the configured credentials, cached per
 * registry and package directory and, for Yarn Berry, package scope.
 *
 * Runs the package manager's `whoami` command against the publish registry
 * from the plan's package directory, the working directory the publish
 * itself resolves configuration from. Yarn Berry resolves the publish
 * registry the same way `yarn npm publish` does, running with the
 * `--publish` flag; scoped packages also pass `--scope` to prefer scope
 * credentials, unless the manifest pins `publishConfig.registry`, which
 * `--scope` would skip. npm and pnpm also read per-package `.npmrc` and
 * `publishConfig` settings from the working directory. A `whoami` that
 * names the registry user records the registry's credentials as validated
 * for the release, so later registry lookups treat that registry's
 * authentication errors as reports about the requested package instead
 * of rejected credentials. Credential rejections fail the release,
 * while other failures and unusable output resolve to undefined so
 * callers can fall back to an unknown verdict.
 *
 * @param check Shared verification state for the release
 * @param plan The release plan whose credentials are resolved
 * @param registry The plan's resolved publish registry
 * @param env Prepared authentication environment, if credentials are injected
 * @returns The registry username, or undefined when it cannot be determined
 */
async function resolveIdentity(
  check: AccessCheckState,
  plan: CompleteReleasePlan,
  registry: string,
  env: PrepareAuthEnv | undefined
): Promise<string | undefined> {
  const { context, packageManager, identities } = check

  const scope = extractPackageScope(plan.package.name)

  const identityKey = packageManager.isYarnBerry
    ? `${registry}\0${scope ?? ''}\0${plan.package.location}`
    : `${registry}\0${plan.package.location}`

  if (identities.has(identityKey)) {
    return identities.get(identityKey)
  }

  let identity: string | undefined

  const packageDir = packageDirectory(context, plan.package)

  try {
    let stdout: string

    if (packageManager.isYarnBerry) {
      const args = ['npm', 'whoami']

      if (
        scope !== null &&
        !(await manifestPinsPublishRegistry(context, plan))
      ) {
        args.push('--scope', scope)
      }

      args.push('--publish')

      stdout = await execCommand('yarn', args, {
        cwd: packageDir,
        env: { ...context.env, ...env },
        signal: context.signal,
      })
    } else {
      stdout = await execCommand(
        packageManager.isPnpm ? 'pnpm' : 'npm',
        ['whoami', '--registry', registry],
        {
          cwd: packageDir,
          env: { ...context.env, ...env },
          signal: context.signal,
        }
      )
    }

    const candidate = stdout.trim().split('\n')[0]?.trim() ?? ''

    identity =
      candidate.length > 0 && !/\s/.test(candidate) ? candidate : undefined

    // A `whoami` that exits successfully without naming a user does not
    // validate the registry's credentials: a registry that answers a
    // missing package with an authentication error would otherwise be
    // treated as reporting a missing package.
    if (identity !== undefined) {
      markVerifiedRegistryCredentials(context, registry)
    }
  } catch (error) {
    if (isAuthenticatedRequestRejected(error)) {
      throw await credentialRejectionError(
        context,
        registry,
        error,
        packageManager
      )
    }

    context.logger.debug(
      `Registry identity could not be resolved: ${formatError(error)}`
    )

    identity = undefined
  }

  identities.set(identityKey, identity)

  return identity
}

/**
 * Run an npm CLI registry query and parse its JSON response.
 *
 * Appends the registry to the arguments as the `--registry` flag.
 * Credential rejections fail the release only when the npm CLI shares the
 * release's registry credentials (an injected token or non-Yarn-Berry
 * ambient credentials); Yarn Berry ambient credential rejections, command
 * failures, and unparseable output resolve to undefined.
 *
 * @param check Shared verification state for the release
 * @param args The npm CLI arguments, including the subcommand
 * @param registry Registry URL the query runs against
 * @param cwd The directory the command runs in
 * @param npmEnv Environment for the spawned npm CLI
 * @returns The parsed JSON response, or undefined when the query failed
 */
async function queryNpmCli(
  check: AccessCheckState,
  args: readonly string[],
  registry: string,
  cwd: string,
  npmEnv: NodeJS.ProcessEnv
): Promise<unknown> {
  const fullArgs = [...args, '--registry', registry]

  let stdout: string

  try {
    stdout = await execCommand('npm', fullArgs, {
      cwd,
      env: npmEnv,
      signal: check.context.signal,
    })
  } catch (error) {
    if (check.npmCliSharesCredentials) {
      await assertCredentialsAccepted(check.context, registry, error)
    }

    check.context.logger.debug(
      `The npm CLI query "${fullArgs.join(' ')}" could not be run: ${formatError(error)}`
    )

    return undefined
  }

  try {
    return JSON.parse(stdout)
  } catch {
    return undefined
  }
}

/**
 * Determine publish access for a scoped package through its collaborator
 * list.
 *
 * Queries the npm CLI's collaborator endpoint for the plan's package,
 * granting access on a direct write entry, denying on a read entry, and
 * resolving write-permission teams through their member lists. Credential
 * rejections fail the release only when the npm CLI shares the release's
 * credentials (an injected token or non-Yarn-Berry ambient credentials);
 * Yarn Berry ambient credential rejections degrade to an unknown verdict,
 * as does any other query failure.
 *
 * @param check Shared verification state for the release
 * @param plan The release plan whose package is checked
 * @param identity The registry username of the configured credentials
 * @param registry The plan's resolved publish registry
 * @param packageDir Directory the npm CLI queries run from
 * @param env Prepared authentication environment, if credentials are injected
 * @returns The plan's publish access verdict
 */
async function checkCollaborators(
  check: AccessCheckState,
  plan: CompleteReleasePlan,
  identity: string,
  registry: string,
  packageDir: string,
  env: PrepareAuthEnv | undefined
): Promise<PublishAccessVerdict> {
  const npmEnv = buildNpmEnv(check, registry, env)

  const collaborators = await queryNpmCli(
    check,
    ['access', 'ls-collaborators', plan.package.name, '--json'],
    registry,
    packageDir,
    npmEnv
  )

  if (!isJsonObject(collaborators)) {
    return 'unknown'
  }

  let directAccess: string | undefined

  const writeTeams: string[] = []

  for (const [collaborator, access] of Object.entries(collaborators)) {
    if (typeof access !== 'string') {
      continue
    }

    if (collaborator.toLowerCase() === identity.toLowerCase()) {
      directAccess = access
    } else if (access === 'write' && collaborator.includes(':')) {
      writeTeams.push(collaborator)
    }
  }

  if (directAccess !== undefined) {
    return directAccess === 'write' ? 'allowed' : 'denied'
  }

  let unverified = false

  for (const team of writeTeams) {
    const member = await checkTeamMembership(
      check,
      team,
      identity,
      registry,
      packageDir,
      npmEnv
    )

    if (member === true) {
      return 'allowed'
    }

    if (member === undefined) {
      unverified = true
    }
  }

  return unverified ? 'unknown' : 'denied'
}

/**
 * Determine whether the registry identity is a member of an npm team.
 *
 * Queries the npm CLI's team member list, comparing entries
 * case-insensitively with the resolved identity. Credential rejections fail
 * the release only when the npm CLI shares the release's credentials (an
 * injected token or non-Yarn-Berry ambient credentials); Yarn Berry ambient
 * credential rejections resolve to undefined.
 *
 * @param check Shared verification state for the release
 * @param team The team identifier, in `<scope>:<team>` format
 * @param identity The registry username of the configured credentials
 * @param registry The plan's resolved publish registry
 * @param packageDir Directory the npm CLI queries run from
 * @param npmEnv Environment for the spawned npm CLI
 * @returns True for members, false for non-members, or undefined when the
 * member list could not be retrieved or parsed
 */
async function checkTeamMembership(
  check: AccessCheckState,
  team: string,
  identity: string,
  registry: string,
  packageDir: string,
  npmEnv: NodeJS.ProcessEnv
): Promise<boolean | undefined> {
  const members = await queryNpmCli(
    check,
    ['team', 'ls', team, '--json'],
    registry,
    packageDir,
    npmEnv
  )

  if (!Array.isArray(members)) {
    return undefined
  }

  return members.some(
    (member) =>
      typeof member === 'string' &&
      member.toLowerCase() === identity.toLowerCase()
  )
}

/**
 * Determine publish access for a new scoped package through its organization
 * roster.
 *
 * Queries the npm CLI's organization roster, granting access when the
 * identity appears as a member and denying when the roster is readable but
 * does not include the identity. Credential rejections fail the release
 * only when the npm CLI shares the release's credentials (an injected token
 * or non-Yarn-Berry ambient credentials); Yarn Berry ambient credential
 * rejections degrade to an unknown verdict, as does an unreadable or
 * malformed roster.
 *
 * @param check Shared verification state for the release
 * @param scope The package's scope name, without the `@` prefix
 * @param identity The registry username of the configured credentials
 * @param registry The plan's resolved publish registry
 * @param packageDir Directory the npm CLI queries run from
 * @param env Prepared authentication environment, if credentials are injected
 * @returns The plan's publish access verdict
 */
async function checkOrgRoster(
  check: AccessCheckState,
  scope: string,
  identity: string,
  registry: string,
  packageDir: string,
  env: PrepareAuthEnv | undefined
): Promise<PublishAccessVerdict> {
  const npmEnv = buildNpmEnv(check, registry, env)

  const roster = await queryNpmCli(
    check,
    ['org', 'ls', scope, '--json'],
    registry,
    packageDir,
    npmEnv
  )

  if (
    roster === undefined ||
    (!Array.isArray(roster) && !isJsonObject(roster))
  ) {
    return 'unknown'
  }

  return hasRosterEntry(roster, identity) ? 'allowed' : 'denied'
}

/**
 * Build the environment for npm CLI commands spawned by the access checks.
 *
 * Combines the release environment with the prepared credentials and, when a
 * token was injected for the package manager, maps it onto the npm CLI's
 * registry token key so the spawned commands authenticate identically. The
 * mapping never overwrites a token key the prepared environment already
 * carries: it holds the injected token itself for npm, pnpm, and Yarn
 * Classic, and for Yarn Classic it can hold the file or environment
 * registry credential that outranks the configured `NPM_TOKEN`, which must
 * keep authenticating
 * the queries so they match the `whoami` lookup spawned with the same
 * environment.
 *
 * @param check Shared verification state for the release
 * @param registry The publish registry the commands run against
 * @param env Prepared authentication environment, if credentials are injected
 * @returns The environment for the spawned npm CLI
 */
function buildNpmEnv(
  check: AccessCheckState,
  registry: string,
  env: PrepareAuthEnv | undefined
): NodeJS.ProcessEnv {
  const token = check.context.env.NPM_TOKEN?.trim()
  const tokenKey = `npm_config_${getAuthTokenKey(registry)}`

  return {
    ...check.context.env,
    ...env,
    ...(env !== undefined && token && env[tokenKey] === undefined
      ? { [tokenKey]: token }
      : {}),
  }
}

/**
 * Read maintainer names from registry package metadata.
 *
 * Accepts the entry shapes registries print for the `maintainers` field:
 * objects carrying a `name`, or `"name <email>"` strings.
 *
 * @param value The metadata's `maintainers` value
 * @returns The maintainer names, or undefined when none can be read
 */
function readMaintainers(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return undefined
  }

  const names: string[] = []

  for (const entry of value) {
    if (typeof entry === 'string') {
      const name = entry.split('<')[0]?.trim() ?? ''

      if (name.length > 0) {
        names.push(name)
      }
    } else if (isJsonObject(entry) && typeof entry.name === 'string') {
      names.push(entry.name)
    }
  }

  return names.length > 0 ? names : undefined
}

/**
 * Determine whether an organization roster lists the registry identity.
 *
 * Matches the identity against roster member names, accepting the object and
 * array shapes the npm CLI prints for its organization commands.
 *
 * @param roster The parsed roster value
 * @param identity The registry username of the configured credentials
 * @returns True when the roster lists the identity as a member
 */
function hasRosterEntry(roster: unknown, identity: string): boolean {
  if (Array.isArray(roster)) {
    return roster.some(
      (entry) =>
        (typeof entry === 'string' &&
          entry.toLowerCase() === identity.toLowerCase()) ||
        hasRosterEntry(entry, identity)
    )
  }

  if (isJsonObject(roster)) {
    return (
      Object.keys(roster).some(
        (member) => member.toLowerCase() === identity.toLowerCase()
      ) ||
      Object.values(roster).some((entry) => hasRosterEntry(entry, identity))
    )
  }

  return false
}
