// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext, ReleasePlan } from '@reelout/core'
import {
  appendCapturedDiagnostics,
  captureCommandOutput,
  execCommand,
  isQuietEnvironment,
} from '@reelout/core'

/** Flags controlling a `cargo publish` invocation. */
export interface PublishCrateOptions {
  dryRun?: boolean | undefined
  allowDirty?: boolean | undefined
  noVerify?: boolean | undefined
  registryToken?: string | undefined
}

/**
 * Publish a crate to crates.io with `cargo publish`.
 *
 * Runs `cargo publish -p <name>` from the repository root, forwarding the
 * dry-run, allow-dirty, and no-verify flags when they are enabled. Dry
 * runs still invoke a real `cargo publish --dry-run --allow-dirty`: the
 * crate is packaged and verified locally, but nothing is uploaded. Skips
 * execution with a debug log if the crate is private, unversioned, or
 * missing a name. The environment is passed through untouched, so `cargo`
 * reads `CARGO_REGISTRY_TOKEN` itself, unless a trusted-publishing
 * `registryToken` is provided — never in a dry run — and injected as
 * `CARGO_REGISTRY_TOKEN`.
 *
 * @param context Release context containing environment, streams, and
 * working directory
 * @param plan Release plan describing the target crate and release version
 * @param options Publishing flags including dry-run status
 * @returns The captured publish output, or undefined when skipped
 */
export async function publishCrate(
  context: ReleaseContext,
  plan: ReleasePlan,
  options: PublishCrateOptions = {}
): Promise<string | undefined> {
  if (plan.package.private || !plan.package.name || !plan.release?.version) {
    context.logger.debug(
      'Crate publish was skipped: the crate is private, unnamed, or unversioned.'
    )

    return
  }

  const commandArgs: string[] = ['publish', '-p', plan.package.name]

  if (options.dryRun) {
    context.logger.debug(
      '[DRY RUN] Running "cargo publish --dry-run": the crate will be packaged and verified locally but not uploaded.'
    )

    commandArgs.push('--dry-run', '--allow-dirty')
  } else if (options.allowDirty) {
    commandArgs.push('--allow-dirty')
  }

  if (options.noVerify) {
    commandArgs.push('--no-verify')
  }

  // Capture the publish output at the call site through tail-bounded
  // wrappers in every mode: failures attach the captured output to the
  // error (stderr first), keeping the publish-rejection classifier
  // working, and the resolved value carries the publish output, which
  // cargo reports on stderr. Quiet runs (CI, pipes, and other
  // non-interactive shells without --debug) keep the capture to
  // themselves, so a successful publish prints nothing; loud runs pipe
  // the captured output live into the terminal or the CI job log.
  const quiet = isQuietEnvironment(context)

  const capture = captureCommandOutput(context, { pipe: !quiet })

  // A dry run uploads nothing, so the trusted-publishing publish token
  // stays out of its environment even when a caller passes one.
  const registryToken = options.dryRun ? undefined : options.registryToken

  try {
    await execCommand('cargo', commandArgs, {
      cwd: context.cwd,
      env: registryToken
        ? { ...context.env, CARGO_REGISTRY_TOKEN: registryToken }
        : { ...context.env },
      signal: context.signal,
      stdout: capture.stdout,
      stderr: capture.stderr,
    })
  } catch (cause) {
    throw appendCapturedDiagnostics(cause, capture)
  }

  return capture.readDiagnostics()
}
