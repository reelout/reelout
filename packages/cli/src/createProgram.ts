// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { resolveConfig } from '@reelout/config'
import { createContext } from '@reelout/context'
import {
  compact,
  createPlugin,
  executeReleaseWorkflow,
  isTruthyString,
  type ReleaseTypeHint,
} from '@reelout/core'
import { Command, Option } from 'commander'
import type { ConsolaInstance } from 'consola/core'

export interface CreateProgramOptions {
  name: string
  version?: string | undefined
  description?: string | undefined
  cwd: string
  env: Readonly<NodeJS.ProcessEnv>
  signal?: AbortSignal | undefined
  stdout: NodeJS.WritableStream
  stderr: NodeJS.WritableStream
  logger?: ConsolaInstance | undefined
}

interface Flags {
  filter?: string[] | undefined
  type?: ReleaseTypeHint | undefined
  qualifier?: boolean | string | undefined
  channel?: boolean | string | undefined
  allowEmpty?: boolean | undefined
  dryRun?: boolean | undefined
  strict?: boolean | undefined
  debug?: boolean | undefined
}

/**
 * Create the Commander program that runs a release workflow.
 *
 * Resolves the project configuration, registers the release options and their
 * action handler, and wires up the version and help flags.
 *
 * @param options Options for the command-line execution context
 * @returns A promise that resolves to the configured `Command` instance
 */
export async function createProgram(
  options: CreateProgramOptions
): Promise<Command> {
  const { name, version, description } = options

  const { cwd, env } = options

  const { plugins, ...config } = await resolveConfig(cwd, name)

  const program = new Command(name)

  if (description) {
    program.description(description)
  }

  program
    .option(
      '--filter <pattern>',
      'Release only the packages matching the glob patterns (for example, `@scope/pkg-*`). Repeat the flag to combine patterns; prefix one with `!` to exclude matches.',
      (value: string, previous: string[] = []) => previous.concat(value)
    )
    .addOption(
      new Option(
        '--type <string>',
        'Force a release type instead of deriving it from commits; `auto` analyzes commits.'
      ).choices(['auto', 'major', 'minor', 'patch'] satisfies ReleaseTypeHint[])
    )
    .option(
      '--qualifier <boolean or string>',
      'Set the SemVer prerelease identifier (for example, `beta`); `false` disables it and `true` follows branch rules.',
      (value) => (value === 'true' ? true : value === 'false' ? false : value)
    )
    .option(
      '--channel <boolean or string>',
      'Set the release channel, applied as the npm dist-tag (for example, `beta`); `false` disables it and `true` follows branch rules.',
      (value) => (value === 'true' ? true : value === 'false' ? false : value)
    )
    .option(
      '--allow-empty',
      'Release even when no releasable changes are detected.'
    )
    .option(
      '--dry-run',
      'Preview the release without writing files, creating commits or tags, or publishing anything.'
    )
    .option(
      '--strict',
      'Fail on missing credentials instead of skipping the step, for pipelines that must publish everything.'
    )
    .option(
      '--debug',
      'Enable verbose logging and stream publish command output. Defaults to true when `RUNNER_DEBUG` or `ACTIONS_STEP_DEBUG` is truthy.',
      isTruthyString(env.RUNNER_DEBUG) || isTruthyString(env.ACTIONS_STEP_DEBUG)
    )
    .action(async (flags: Flags) => {
      await executeReleaseWorkflow(
        await createContext({ ...options, ...config, ...flags }),
        compact(await Promise.all(plugins.map(createPlugin)))
      )
    })

  if (version) {
    program.version(version, '-v, --version', 'Print the version number.')
  }

  program.helpOption('-h, --help', 'Print command usage and options.')

  return program
}
