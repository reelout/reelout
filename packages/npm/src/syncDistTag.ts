// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext, ReleasePlan } from '@reelout/core'
import { execCommand } from '@reelout/core'
import type { PackageManagerInfo } from './inspectPackageManager'
import { packageDirectory } from './packageDirectory'
import { prepareAuth, prepareYarnClassicEnv } from './prepareAuth'
import { resolvePublishRegistry } from './resolvePublishRegistry'

/**
 * Sync the release channel dist-tag to a published package version.
 *
 * Points the context's release channel dist-tag — or `latest` when no channel
 * is configured — at the released version when the registry's current tag does
 * not already reference it. npm and pnpm receive the registry through
 * `--registry`. Yarn Berry resolves the tag destination on its own, but the
 * command fetches the current dist-tags from the registry it resolves for
 * fetches first and fails when the package only exists on the publish
 * registry, so the resolved registry is passed through the
 * `YARN_NPM_REGISTRY_SERVER` environment to keep that request on the publish
 * registry — a scope's `npmRegistryServer` still takes precedence over the
 * environment. Yarn Classic's environment registry token is mapped onto
 * the npm CLI's registry token key, which the spawned npm CLI would
 * otherwise not read. Previews the command without running it in dry-run
 * mode.
 *
 * @param context Release context containing environment and working directory
 * @param plan Release plan describing the published package
 * @param packageManager Information about the active package manager
 * @param distTags The registry's current dist-tags for the package
 * @returns A promise that resolves once the dist-tag references the released
 * version
 */
export async function syncDistTag(
  context: ReleaseContext,
  plan: ReleasePlan,
  packageManager: PackageManagerInfo,
  distTags: Record<string, string>
): Promise<void> {
  const name = plan.package.name
  const version = plan.release?.version

  /* istanbul ignore if -- callers guarantee a named, versioned plan */
  // The name check guards against third-party plans that bypass the
  // complete-plan filter at runtime.
  if (name == null || version == null) {
    return
  }

  const tag = context.releaseChannel ?? 'latest'

  if (distTags[tag] === version) {
    context.logger.debug(
      `Dist-tag "${tag}" already points at "${name}@${version}".`
    )

    return
  }

  const target = `${name}@${version}`

  if (context.dryRun) {
    context.logger.debug(
      `[DRY RUN] Would sync dist-tag "${tag}" to "${target}".`
    )

    return
  }

  const packageDir = packageDirectory(context, plan.package)

  await using env = await prepareAuth(context, plan.package, packageManager)

  const registry = await resolvePublishRegistry(
    context,
    plan.package,
    packageManager
  )

  // Yarn Classic reads its registry token straight from the environment,
  // while the spawned npm CLI resolves registry credentials only from
  // npm configuration, so the environment token is mapped onto the
  // npm CLI's registry token key for the spawned command.
  await using yarnClassicEnv =
    packageManager.isYarnClassic && env === undefined
      ? await prepareYarnClassicEnv(context, plan.package, registry)
      : undefined

  if (packageManager.isYarnBerry) {
    await execCommand('yarn', ['npm', 'tag', 'add', target, tag], {
      cwd: packageDir,
      env: {
        ...context.env,
        ...env,
        YARN_NPM_REGISTRY_SERVER: registry,
      },
      signal: context.signal,
    })
  } else {
    await execCommand(
      packageManager.isPnpm ? 'pnpm' : 'npm',
      ['dist-tag', 'add', target, tag, '--registry', registry],
      {
        cwd: packageDir,
        env: { ...context.env, ...env, ...yarnClassicEnv },
        signal: context.signal,
      }
    )
  }

  context.logger.debug(`Synced dist-tag "${tag}" to "${target}".`)
}
